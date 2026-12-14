# msgscreen slice 1 ("Onto the real screen") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A child taps pictures on a phone, hears the sentence, sends it, and it appears on the owner's TRMNL, with
the six unknowns in the spec's section 11 settled on real devices.

**Architecture:** One Hono server with two SQLite files (settings and tokens; messages and other short-lived
content). A send page (Vue) talks to a small JSON API with a bearer token read from the address. TRMNL polls one
endpoint that returns exactly what the screen shows. A screen and a sender are created from the command line; the
hub comes in slice 2.

**Tech Stack:** Node 24, TypeScript (strict, ESM, NodeNext), Hono, better-sqlite3, zod, Vue 3 + Vite + Tailwind 4 +
daisyUI 5, vitest, Playwright, Docker behind Caddy. Use the exact dependency versions in `../prm-app/package.json`
and `../prm-app/web/package.json`; add nothing that those files do not have, except where a task names it.

**Spec:** `docs/superpowers/specs/2026-12-14-msgscreen-design.md` (read it; section numbers below refer to it).

## Global Constraints

- Node `>=24 <25`. Tests run with `TZ=UTC`.
- Branch `slice-1` off `main`. One commit per task. Nothing is pushed.
- Fixtures, sample data and docs use placeholder names ("child", "adult", "office"), never real family names.
- Logs never contain message text, pictures, tokens or pins.
- A token is 32 random bytes, base64url. The API takes it only as `Authorization: Bearer <token>`.
- Every response carries `Referrer-Policy: no-referrer`. Every response carries `Cache-Control: no-store`, except
  files under the hashed assets path `/assets/`, which get `public, max-age=31536000, immutable`.
- Screen text: at most 140 visible characters (grapheme clusters). A message has at most 6 pictures.
- Languages: `nl` and `en`. Lifetimes: `day`, `next_day`, `day_after`; the default is `next_day`.
- The screen answer must be byte-identical while nothing changed: fixed key order, no timestamps, no counters.
- Model output that is empty, too long or contains emoji is rejected and asked for once more, never cut to fit.
- Not in this slice: the hub, words page, pins, sends per day, per-sender and per-hub limits, recorded voice, half
  and quadrant layouts, rate limits per client address. Leave no stubs for them beyond what a task names.

## Review Focus

1. **Emoji that are several code points** (heart with a variation selector, joined families, skin tones): a board
   key is an id, so the combination key and the picture row must not depend on string order or length. → Task 3.
2. **Day boundaries across a clock change** (Europe/Amsterdam, 28 March 2027): expiry and "vandaag"/"gisteren" must
   follow the local day, not UTC and not 24 hours. → Task 3.
3. **A model that misbehaves** (empty, 300 characters, adds an emoji, wraps the answer in quotes or several
   lines, or never answers): the child gets a sentence or the "cannot speak" picture, never garbage and never a
   hang. → Task 4.
4. **The same send arriving twice** (double tap, retry after a lost response): one message, one replaced
   predecessor. → Task 5.
5. **Polling an unchanged screen:** two polls give the same bytes even though the first one marked messages as
   collected; the answer changes exactly once at local midnight. → Task 6.

## File structure

```
package.json  tsconfig.json  tsconfig.build.json  vitest.config.ts  playwright.config.ts
src/
  index.ts          entry: load config, create app, listen, sweeper, shutdown
  config.ts         environment -> Config
  app.ts            createApp(config, deps): Hono app; security headers; static web
  db.ts             open both SQLite files, create tables
  tokens.ts         issue / resolve / reveal tokens
  screentext.ts     cleanScreenText
  boards.ts         the board, key ids, combination key
  time.ts           local day, expiry, "when" label
  i18n.ts           screen labels for nl and en
  llm.ts            OpenAI-compatible chat client behind an interface
  sentences.ts      saved sentences, pending proposal, daily budget
  publish.ts        the one way onto a screen
  send-api.ts       /api/send/*
  screen-api.ts     /api/screen, buildAnswer, sweeper
  cli.ts            screen:create, sender:create, screen:set, screen:list
  shutdown.ts webapp.ts   copied from ../prm-app/src and trimmed
web/
  index.html  vite.config.ts  package.json
  src/main.ts  src/token.ts  src/api.ts  src/speak.ts  src/identity.ts
  src/pages/EmojiSend.vue  src/pages/Landing.vue  src/pages/Probe.vue
integrations/trmnl-msgscreen/      renamed trmnl-<id>-msgscreen once the plugin exists
  settings.yml  shared.liquid  full.liquid  half_horizontal.liquid  half_vertical.liquid  quadrant.liquid
deploy/  Dockerfile  compose.yml  Caddyfile.snippet  env.example  README.md
docs/checks.md                     results of the spec's section 11 checks
test/  *.test.ts  e2e/
```

---

### Task 0: What only the owner can supply (start now, in parallel)

No code. The owner provides, and the builder records in `docs/checks.md` under "Inputs":

- [ ] A DNS record for `msgscreen.xadi.eu` pointing at the server that runs prm, and agreement to add a Caddy block.
- [ ] The Scaleway endpoint URL, API key and model name for the `.env` on the server (never in the repo).
- [ ] A go-ahead to create one private plugin in his TRMNL account through the TRMNL connection (Task 9).
- [ ] Both phones (one iPhone, one Android) for Tasks 2 and 10.

### Task 1: Skeleton that deploys

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `src/index.ts`, `src/config.ts`,
  `src/app.ts`, `src/shutdown.ts`, `src/webapp.ts`, `web/` (Vite + Vue shell with `Landing.vue`), `deploy/*`
- Test: `test/config.test.ts`, `test/app.test.ts`

**Interfaces:**
- Produces:
  - `interface Config { dataDir: string; baseUrl: string; host: string; port: number; webDir: string; appSecret: string; llm: { baseUrl: string; apiKey: string; model: string } | null; modelCallsPerDay: number }`
  - `loadConfig(env?: NodeJS.ProcessEnv): Config`. Variables: `DATA_DIR` (default `./data`), `BASE_URL` (default
    `http://localhost:3000`, required when `NODE_ENV=production`), `HOST` (`127.0.0.1`), `PORT` (`3000`), `WEB_DIR`,
    `APP_SECRET` (required, at least 32 characters), `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (all three or none;
    none gives `llm: null`), `MODEL_CALLS_PER_DAY` (default `1000`).
  - `createApp(config: Config, deps?: Partial<AppDeps>): AppBundle` where `AppBundle` has `app: Hono` and a
    `close(): void`. Later tasks add their routes and dependencies to `AppDeps`.
  - Routes: `GET /healthz` → `200 ok`. Any path without a file extension outside `/api/` → `index.html`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/config.test.ts
it('needs APP_SECRET of 32+ characters', () => {
  expect(() => loadConfig({ APP_SECRET: 'short' })).toThrow(/APP_SECRET/);
});
it('gives llm null when no LLM variables are set', () => {
  expect(loadConfig({ APP_SECRET: 'x'.repeat(32) }).llm).toBeNull();
});
it('rejects a partial LLM configuration', () => {
  expect(() => loadConfig({ APP_SECRET: 'x'.repeat(32), LLM_BASE_URL: 'https://e.test/v1' })).toThrow(/LLM_/);
});
it('requires BASE_URL in production', () => {
  expect(() => loadConfig({ APP_SECRET: 'x'.repeat(32), NODE_ENV: 'production' })).toThrow(/BASE_URL/);
});

// test/app.test.ts
it('answers /healthz and sets the two headers on every response', async () => {
  const res = await bundle.app.request('/healthz');
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
});
it('serves the page shell for /s and 404s unknown /api paths as JSON', async () => {
  expect((await bundle.app.request('/s')).headers.get('content-type')).toMatch(/text\/html/);
  expect(await (await bundle.app.request('/api/nope')).json()).toEqual({ error: 'not_found' });
});
```

- [ ] **Step 2: Run them and see them fail.** Run: `npm test`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement.** Copy `shutdown.ts` and `webapp.ts` from `../prm-app/src` and remove what refers to
  people, auth or the PWA worker. `package.json` scripts as in prm-app (`test`, `build`, `start`, `dev`, `cli`,
  `build:web`, `test:e2e`); name `msgscreen`.
- [ ] **Step 4: Deploy files.** `deploy/Dockerfile`, `compose.yml`, `Caddyfile.snippet`, `env.example` and
  `README.md` modelled on `../prm-app/deploy/`: stack directory `/opt/docker-data/stacks/msgscreen/`, container
  `msgscreen`, `./data:/data`, network `caddy_net`, no published ports, read-only root, no access log for the site.
  `env.example` lists `APP_SECRET`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`. The runbook says which of the two
  database files to back up (Task 3) and that `.env` is not kept with the backup.
- [ ] **Step 5: Verify.** Run: `npm test && npm run build && npm run build:web && docker build -f deploy/Dockerfile -t msgscreen:local .`
  Expected: tests pass, image builds. Then `docker run --rm -e APP_SECRET=$(openssl rand -base64 48) -e BASE_URL=http://localhost:3000 -p 3000:3000 msgscreen:local`
  and `curl -s localhost:3000/healthz` prints `ok`.
- [ ] **Step 6: Commit.** `git commit -m "Add server skeleton, web shell and deploy files"`

### Task 2: Phone probe (settles spec section 11, checks 2 and 3)

A throwaway page, deployed with Task 1, so the owner can test both phones while the rest is built. It is deleted
in slice 4.

**Files:**
- Create: `web/src/pages/Probe.vue`, `web/src/speak.ts`, `web/src/identity.ts`, `web/src/token.ts`
- Modify: `src/app.ts` (two routes), `web/src/main.ts` (route `/probe`)
- Test: `test/probe.test.ts`, `docs/checks.md`

**Interfaces:**
- Produces:
  - `readToken(loc?: Location): string | null`: the text after `#` when present, otherwise the path segment after
    `/s/` or `/probe/p/`, otherwise `null`.
  - `speak(text: string, lang: 'nl' | 'en'): Promise<void>`: resolves when speech ends, rejects when the browser
    has no speech or no voice for the language. `primeSpeech(): void` is called directly inside a tap handler.
  - `applyIdentity(id: { name: string; icon: string; startUrl: string }): void`: sets the title, the
    `apple-mobile-web-app-title` meta, an `apple-touch-icon` drawn from the emoji on a canvas, and a web manifest
    (`display: standalone`, `start_url` and `id` both `startUrl`).
  - Server: `GET /probe/p/:name` serves the shell; `GET /probe/p/:name/manifest.webmanifest` serves a manifest with
    that name and `start_url`. These exist only to compare the path variant.

- [ ] **Step 1: Write the failing test**

```ts
// test/probe.test.ts
it('reads the token from the fragment first, then from the path', () => {
  expect(readToken({ hash: '#abc', pathname: '/s' } as Location)).toBe('abc');
  expect(readToken({ hash: '', pathname: '/s/def' } as Location)).toBe('def');
  expect(readToken({ hash: '', pathname: '/s' } as Location)).toBeNull();
});
it('serves a per-name manifest for the path variant', async () => {
  const m = await (await bundle.app.request('/probe/p/unicorn/manifest.webmanifest')).json();
  expect(m).toMatchObject({ name: 'unicorn', start_url: '/probe/p/unicorn', display: 'standalone' });
});
```

- [ ] **Step 2: Run to see it fail.** `npm test -- test/probe.test.ts`
- [ ] **Step 3: Implement the probe page.** It shows, with large buttons and plain labels for a grown-up:
  1. the token it read and where from; a value it wrote to local storage on first load, with the time;
  2. "Speak now" (speech inside the tap), "Speak after 2 s" (speech after a timer, as after a server round-trip),
     "Speak in two taps" (fetch on the first, speak on the second), "Play a sound after 2 s" (an `Audio` element);
  3. the list of voices for `nl`;
  4. two links to add to the home screen: `/probe#unicorn` and `/probe#rainbow` (fragment variant, identity set by
     `applyIdentity`), and `/probe/p/unicorn` and `/probe/p/rainbow` (path variant, server manifest).
- [ ] **Step 4: Write `docs/checks.md`.** A table with one row per question and one column per phone and context
  (iPhone browser, iPhone home-screen icon, Android browser, Android home-screen icon). Questions: does each of the
  four speak buttons speak; is there a Dutch voice and is it good enough for a child; is anything audible with
  the silent switch on or volume at zero; does the icon keep the text after `#`; do two fragment icons stay apart
  with their own picture and name; do two path icons; does the icon see the stored value from the browser.
- [ ] **Step 5: Verify locally.** `npm test`, then open `http://localhost:3000/probe#unicorn` and confirm the four
  buttons and the token line render.
- [ ] **Step 6: Commit.** `git commit -m "Add phone probe for speech and home-screen checks"`
- [ ] **Step 7: Owner checkpoint.** The owner deploys per `deploy/README.md`, tests both phones and fills in
  `docs/checks.md`. **Decision recorded there:** send links stay `/s#<token>` if the fragment icons keep the token
  and stay apart; otherwise they become `/s/<token>` (Task 8, step 6). Speech: note which button works everywhere.

### Task 3: Storage, tokens and the pure helpers

**Files:**
- Create: `src/db.ts`, `src/tokens.ts`, `src/screentext.ts`, `src/boards.ts`, `src/time.ts`, `src/i18n.ts`
- Test: `test/tokens.test.ts`, `test/screentext.test.ts`, `test/boards.test.ts`, `test/time.test.ts`

**Interfaces:**
- Produces:
  - `openDatabases(dataDir: string): { settings: Database; content: Database; close(): void }`. Files
    `settings.sqlite` (backed up) and `content.sqlite` (never backed up), both mode 0600, WAL.
  - `settings` tables: `hubs(id, created_at)`, `screens(id, hub_id, name, lang, tz, lifetime, when_empty,
    max_messages, created_at)`, `senders(id, screen_id, name, icon, input, board, default_tone, created_at)`,
    `tokens(id, kind, target_id, hash UNIQUE, enc, created_at)`.
  - `content` tables: `messages(id, screen_id, sender_id, client_id UNIQUE, state, keys, emoji, text, tone,
    created_at, show_from, expires_at, collected_at)`, `proposals(sender_id PRIMARY KEY, combo, tone, text,
    created_at)`, `sentences(screen_id, combo, lang, tone, tone_version, model, text, last_used_at, PRIMARY KEY
    (screen_id, combo, lang, tone, tone_version, model))`, `counters(scope, id, day, kind, n, PRIMARY KEY (scope, id,
    day, kind))`, `screen_state(screen_id PRIMARY KEY, last_polled_at)`. Times are ISO strings in UTC.
  - Row types `Screen`, `Sender`, `Message` exported from `db.ts` with camelCase fields matching the columns.
    `type Lang = 'nl' | 'en'`, `type Lifetime = 'day' | 'next_day' | 'day_after'`, `type TokenKind = 'hub' | 'read' | 'send'`.
  - `class Tokens { constructor(settings: Database, appSecret: string); issue(kind: TokenKind, targetId: string): string; resolve(raw: string): { kind: TokenKind; targetId: string } | null; reveal(kind: 'read' | 'send', targetId: string): string | null }`.
    Lookup by SHA-256 of the raw token. `read` and `send` tokens are also stored encrypted (AES-256-GCM, key derived
    from `appSecret` with HKDF) so `reveal` can return them; `hub` tokens are stored as a hash only.
  - `cleanScreenText(raw: string, max?: number): string | null` (default 140): NFC, control and text-direction
    characters removed, whitespace runs to one space, trimmed; `null` when empty or longer than `max` graphemes.
  - `interface BoardKey { id: string; emoji: string }`, `interface BoardGroup { id: string; icon: string; keys: BoardKey[] }`,
    `interface Board { id: string; groups: BoardGroup[] }`, `BOARDS: Record<string, Board>` with one board
    `messages-v1` (four groups: `feelings`, `food`, `animals`, `play`; 8 to 12 keys each; must include ids `heart`,
    `kiss`, `pancakes`, `moon`, with the emoji ❤️, 😘, 🥞 and 🌙).
  - `resolveKeys(board: Board, ids: string[]): BoardKey[] | null` (`null` when empty, more than 6, or any id unknown),
    `comboKey(ids: string[]): string` (ids sorted, joined with `+`, repeats kept), `emojiRow(keys: BoardKey[]): string`
    (tapped order).
  - `localDay(at: Date, tz: string): string` (`YYYY-MM-DD`), `expiresAt(sentAt: Date, tz: string, lifetime: Lifetime): Date`
    (the instant the local day ends, plus 0, 1 or 2 local days), `whenLabel(sentAt: Date, now: Date, tz: string, lang: Lang): string`.
    Use `Intl.DateTimeFormat`; no date library.
  - `labels(lang: Lang): { today: string; yesterday: string; weekdays: string[]; empty: string; alsoFrom: string }`.
    Dutch: `vandaag`, `gisteren`, `zondag` … `zaterdag`, `Geen nieuwe berichten`, `ook van`. English: `today`,
    `yesterday`, `Sunday` … `Saturday`, `No new messages`, `also from`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tokens.test.ts
it('issues a 43-character token and resolves it', () => {
  const raw = tokens.issue('send', 'sender-1');
  expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(tokens.resolve(raw)).toEqual({ kind: 'send', targetId: 'sender-1' });
});
it('does not resolve unknown, empty or over-long input', () => {
  for (const bad of ['', 'nope', 'x'.repeat(5000)]) expect(tokens.resolve(bad)).toBeNull();
});
it('reveals read and send tokens but never stores a hub token readably', () => {
  const read = tokens.issue('read', 'screen-1');
  expect(tokens.reveal('read', 'screen-1')).toBe(read);
  const hub = tokens.issue('hub', 'hub-1');
  const rows = settings.prepare('select hash, enc from tokens where kind = ?').all('hub');
  expect(rows).toEqual([{ hash: expect.not.stringContaining(hub), enc: null }]);
});
it('cannot reveal with a different secret', () => {
  tokens.issue('read', 'screen-1');
  expect(new Tokens(settings, 'y'.repeat(32)).reveal('read', 'screen-1')).toBeNull();
});

// test/screentext.test.ts
it('collapses whitespace and new lines', () => expect(cleanScreenText(' a \n\n b\t c ')).toBe('a b c'));
it('removes control and direction characters', () => expect(cleanScreenText('a‮b\u0007c‏')).toBe('abc'));
it('keeps markup as plain characters', () => expect(cleanScreenText('<b>hi</b>')).toBe('<b>hi</b>'));
it('counts a joined family emoji as one', () => expect(cleanScreenText('👨‍👩‍👧'.repeat(140))).not.toBeNull());
it('accepts 140 and refuses 141', () => {
  expect(cleanScreenText('a'.repeat(140))).toHaveLength(140);
  expect(cleanScreenText('a'.repeat(141))).toBeNull();
});
it('refuses empty', () => expect(cleanScreenText(' \n ')).toBeNull());

// test/boards.test.ts
const board = BOARDS['messages-v1']!;
it('ignores order but keeps repeats', () => {
  expect(comboKey(['kiss', 'heart'])).toBe(comboKey(['heart', 'kiss']));
  expect(comboKey(['heart', 'heart'])).not.toBe(comboKey(['heart']));
});
it('refuses unknown ids, none and more than six', () => {
  expect(resolveKeys(board, ['heart', 'nope'])).toBeNull();
  expect(resolveKeys(board, [])).toBeNull();
  expect(resolveKeys(board, Array(7).fill('heart'))).toBeNull();
});
it('keeps the tapped order in the picture row', () => {
  const [a, b] = resolveKeys(board, ['kiss', 'heart'])!;
  expect(emojiRow([a!, b!])).toBe(a!.emoji + b!.emoji);
});
it('has unique ids and every emoji is one grapheme', () => {
  const keys = board.groups.flatMap((g) => g.keys);
  expect(new Set(keys.map((k) => k.id)).size).toBe(keys.length);
  const seg = new Intl.Segmenter();
  for (const k of keys) expect([...seg.segment(k.emoji)]).toHaveLength(1);
});

// test/time.test.ts   (Europe/Amsterdam switches to summer time on 28 March 2027)
const tz = 'Europe/Amsterdam';
it('ends the day at local midnight in winter time', () =>
  expect(expiresAt(new Date('2027-03-27T12:00:00Z'), tz, 'day').toISOString()).toBe('2027-03-27T23:00:00.000Z'));
it('ends the next day at local midnight across the clock change', () =>
  expect(expiresAt(new Date('2027-03-27T12:00:00Z'), tz, 'next_day').toISOString()).toBe('2027-03-28T22:00:00.000Z'));
it('treats 23:30 local as still that day', () =>
  expect(expiresAt(new Date('2027-03-27T22:30:00Z'), tz, 'day').toISOString()).toBe('2027-03-27T23:00:00.000Z'));
it('labels by local day', () => {
  const sent = new Date('2027-03-27T22:30:00Z'); // Saturday 23:30 local
  expect(whenLabel(sent, new Date('2027-03-27T22:59:00Z'), tz, 'nl')).toBe('vandaag');
  expect(whenLabel(sent, new Date('2027-03-27T23:01:00Z'), tz, 'nl')).toBe('gisteren');
  expect(whenLabel(sent, new Date('2027-03-29T10:00:00Z'), tz, 'nl')).toBe('zaterdag');
  expect(whenLabel(sent, new Date('2027-03-27T23:01:00Z'), tz, 'en')).toBe('yesterday');
});
```

- [ ] **Step 2: Run to see them fail.** `npm test`
- [ ] **Step 3: Implement the six modules.**
- [ ] **Step 4: Run.** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add storage, tokens, screen text, board and time helpers"`

### Task 4: Sentences (model, saved sentences, pending proposal, budget)

**Files:**
- Create: `src/llm.ts`, `src/sentences.ts`
- Test: `test/llm.test.ts`, `test/sentences.test.ts`

**Interfaces:**
- Consumes: `cleanScreenText`, `comboKey`, `emojiRow`, `BoardKey`, `Screen`, `Sender`, `localDay` (Task 3).
- Produces:
  - `interface Llm { complete(system: string, user: string): Promise<string> }`
  - `openAiCompatible(cfg: { baseUrl: string; apiKey: string; model: string; timeoutMs?: number }): Llm`. `POST
    {baseUrl}/chat/completions`, `Authorization: Bearer`, body `{ model, messages, max_tokens: 80, temperature: 0.7 }`,
    timeout 10 000 ms by default, returns `choices[0].message.content`.
  - `const TONES = { warm: { version: 1 } } as const`
  - `class Sentences { constructor(deps: { content: Database; llm: Llm | null; model: string; modelCallsPerDay: number; now: () => Date }); propose(screen: Screen, sender: Sender, keys: BoardKey[]): Promise<string | null>; sentenceFor(screen: Screen, sender: Sender, combo: string): string | null; clearPending(senderId: string): void }`
    - `propose` order: the saved sentence for (screen, combo, lang, tone, tone version, model); else one model call
      (a second only when the first answer is rejected), whose result is saved. Either way the sentence becomes the
      sender's pending proposal and is returned.
    - An answer is accepted after: surrounding quotation marks removed, then `cleanScreenText`, then no emoji left. `null` when there is no model, the daily budget is spent, or both answers were rejected.
    - A model call counts against `counters('instance', '-', localDay(now, 'UTC'), 'model')` before it starts.
    - `sentenceFor` returns the sender's pending proposal when its combo matches, else the saved sentence, else `null`.
      It never calls the model.
    - A screen keeps at most 500 saved sentences; the least recently used is dropped.
  - The prompt is the implementer's to write. It must state the language and tone, ask for one or two short
    sentences in the first person, plain text, no emoji, and pass the pictures as the user message. It must not
    contain any name.

- [ ] **Step 1: Write the failing tests**

```ts
// test/llm.test.ts  (a local http server stands in for the provider)
it('posts to /chat/completions with the key and model', async () => {
  const text = await openAiCompatible({ baseUrl: stub.url + '/v1', apiKey: 'k', model: 'm' }).complete('sys', 'usr');
  expect(text).toBe('Hallo.');
  expect(stub.last).toMatchObject({ path: '/v1/chat/completions', auth: 'Bearer k', body: { model: 'm', max_tokens: 80 } });
});
it('rejects when the provider is silent past the timeout', async () => {
  await expect(openAiCompatible({ baseUrl: slow.url, apiKey: 'k', model: 'm', timeoutMs: 50 }).complete('s', 'u')).rejects.toThrow();
});

// test/sentences.test.ts  (fakeLlm returns queued answers and counts calls)
it('asks the model once and then serves the saved sentence', async () => {
  fake.queue('Ik denk aan je.');
  expect(await s.propose(screen, sender, keys(['heart', 'kiss']))).toBe('Ik denk aan je.');
  expect(await s.propose(screen, sender, keys(['kiss', 'heart']))).toBe('Ik denk aan je.');
  expect(fake.calls).toBe(1);
});
it.each([
  ['', 'empty'], ['a'.repeat(141), 'too long'], ['Ik hou van je ❤️', 'has an emoji'],
])('rejects an answer that is %s (%s) and asks once more', async (bad) => {
  fake.queue(bad, 'Ik hou van je.');
  expect(await s.propose(screen, sender, keys(['heart']))).toBe('Ik hou van je.');
  expect(fake.calls).toBe(2);
});
it('joins a multi-line answer and strips surrounding quotation marks', async () => {
  fake.queue('"Ik hou\nvan je."');
  expect(await s.propose(screen, sender, keys(['heart']))).toBe('Ik hou van je.');
});
it('gives null after two rejected answers, when the model throws, and when there is no model', async () => {
  fake.queue('', '');
  expect(await s.propose(screen, sender, keys(['heart']))).toBeNull();
  fake.fail();
  expect(await s.propose(screen, sender, keys(['kiss']))).toBeNull();
  expect(await withoutModel.propose(screen, sender, keys(['moon']))).toBeNull();
});
it('stops calling the model when the daily budget is spent, and starts again the next day', async () => {
  const s1 = make({ modelCallsPerDay: 1 });
  fake.queue('Een.', 'Twee.');
  expect(await s1.propose(screen, sender, keys(['heart']))).toBe('Een.');
  expect(await s1.propose(screen, sender, keys(['kiss']))).toBeNull();
  clock.advanceDays(1);
  expect(await s1.propose(screen, sender, keys(['kiss']))).toBe('Twee.');
});
it('keeps what she heard as pending even if the saved sentence is gone', async () => {
  fake.queue('Ik denk aan je.');
  await s.propose(screen, sender, keys(['heart']));
  content.prepare('delete from sentences').run();
  expect(s.sentenceFor(screen, sender, comboKey(['heart']))).toBe('Ik denk aan je.');
});
it('makes a new sentence when the model name changes', async () => {
  fake.queue('Een.', 'Twee.');
  await s.propose(screen, sender, keys(['heart']));
  expect(await make({ model: 'other' }).propose(screen, sender, keys(['heart']))).toBe('Twee.');
});
it('never puts a name in the prompt', async () => {
  fake.queue('Hoi.');
  await s.propose(screen, { ...sender, name: 'Zebedee' }, keys(['heart']));
  expect(fake.lastPrompt).not.toContain('Zebedee');
});
```

- [ ] **Step 2: Run to see them fail.** `npm test -- test/llm.test.ts test/sentences.test.ts`
- [ ] **Step 3: Implement `src/llm.ts` and `src/sentences.ts`.**
- [ ] **Step 4: Run.** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add sentence proposals with saved sentences and a daily budget"`

### Task 5: Publish step and the send API

**Files:**
- Create: `src/publish.ts`, `src/send-api.ts`
- Modify: `src/app.ts` (mount, add `tokens`, `sentences`, `publisher` to `AppDeps`)
- Test: `test/publish.test.ts`, `test/send-api.test.ts`

**Interfaces:**
- Consumes: `Tokens`, `Sentences`, `resolveKeys`, `comboKey`, `emojiRow`, `cleanScreenText`, `expiresAt`, `BOARDS`.
- Produces:
  - `type DeliveryState = 'on_its_way' | 'picked_up'`
  - `class Publisher { constructor(deps: { settings: Database; content: Database; sentences: Sentences; now: () => Date }); publishEmoji(sender: Sender, screen: Screen, clientId: string, ids: string[]): { emoji: string; text: string; state: DeliveryState } | { error: 'invalid_keys' }; current(senderId: string): { emoji: string; text: string; state: DeliveryState } | null }`
    - In one transaction: a message with this `clientId` already exists → return it unchanged. Otherwise delete the
      sender's previous message, insert the new one (`state` `'live'`, `show_from` now, `expires_at` from the
      screen's lifetime and time zone, `text` from `sentenceFor` or `''`), and clear the pending proposal.
    - `picked_up` when `collected_at` is set.
  - Routes, all with `Authorization: Bearer <send token>`; a missing, unknown or non-send token gives `401 {"error":"unauthorized"}`:
    - `GET /api/send/state` → `{ sender: { name, icon, input }, screen: { name, lang }, board: Board, sendsLeft: null, current: {emoji, text, state} | null }`
    - `POST /api/send/propose` body `{ keys: string[] }` → `{ text: string }` or `{ text: null }`; bad keys → `400 {"error":"invalid_keys"}`
    - `POST /api/send/publish` body `{ clientId: string, keys: string[] }` (`clientId` 8 to 64 characters of
      `[A-Za-z0-9_-]`) → `{ emoji, text, state }`; bad input → `400`.
  - Bodies are validated with zod; anything else in the body is ignored. The request body limit is 2 kB.

- [ ] **Step 1: Write the failing tests**

```ts
// test/publish.test.ts
it('publishes the sentence she heard, without a model call', async () => {
  fake.queue('Ik denk aan je.');
  await sentences.propose(screen, sender, keys(['heart']));
  const r = publisher.publishEmoji(sender, screen, 'client-0001', ['heart']);
  expect(r).toEqual({ emoji: '❤️', text: 'Ik denk aan je.', state: 'on_its_way' });
  expect(fake.calls).toBe(1);
});
it('publishes the pictures alone when there is no sentence', () => {
  expect(publisher.publishEmoji(sender, screen, 'client-0002', ['moon'])).toMatchObject({ text: '' });
});
it('counts the same clientId once', () => {
  publisher.publishEmoji(sender, screen, 'client-0003', ['heart']);
  publisher.publishEmoji(sender, screen, 'client-0003', ['heart']);
  expect(content.prepare('select count(*) n from messages').get()).toEqual({ n: 1 });
});
it('replaces only this sender\'s previous message', () => {
  publisher.publishEmoji(sender, screen, 'client-0004', ['heart']);
  publisher.publishEmoji(other, screen, 'client-0005', ['kiss']);
  publisher.publishEmoji(sender, screen, 'client-0006', ['moon']);
  const rows = content.prepare('select sender_id, keys from messages order by created_at').all();
  expect(rows).toEqual([{ sender_id: other.id, keys: '["kiss"]' }, { sender_id: sender.id, keys: '["moon"]' }]);
});
it('sets the expiry from the screen\'s lifetime and time zone', () => {
  clock.set('2027-03-27T12:00:00Z');
  publisher.publishEmoji(sender, { ...screen, tz: 'Europe/Amsterdam', lifetime: 'next_day' }, 'client-0007', ['heart']);
  expect(content.prepare('select expires_at from messages').get()).toEqual({ expires_at: '2027-03-28T22:00:00.000Z' });
});
it('refuses ids that are not on the board', () => {
  expect(publisher.publishEmoji(sender, screen, 'client-0008', ['<script>'])).toEqual({ error: 'invalid_keys' });
});

// test/send-api.test.ts
it('refuses a missing, unknown or read token', async () => {
  for (const h of [{}, bearer('nope'), bearer(readKey)]) {
    const res = await app.request('/api/send/state', { headers: h });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  }
});
it('gives the board and no current message at first', async () => {
  const body = await (await app.request('/api/send/state', { headers: bearer(sendToken) })).json();
  expect(body).toMatchObject({ sender: { name: 'child', input: 'emoji' }, screen: { lang: 'nl' }, sendsLeft: null, current: null });
  expect(body.board.groups).toHaveLength(4);
});
it('proposes, publishes and reports the current message', async () => {
  fake.queue('Ik denk aan je.');
  expect(await post('/api/send/propose', { keys: ['heart'] })).toEqual({ text: 'Ik denk aan je.' });
  expect(await post('/api/send/publish', { clientId: 'client-0001', keys: ['heart'] })).toEqual({ emoji: '❤️', text: 'Ik denk aan je.', state: 'on_its_way' });
  expect((await get('/api/send/state')).current).toMatchObject({ state: 'on_its_way' });
});
it('never accepts text from the page', async () => {
  await post('/api/send/publish', { clientId: 'client-0002', keys: ['heart'], text: 'anything' });
  expect(content.prepare('select text from messages').get()).toEqual({ text: '' });
});
it('answers 400 for seven keys, an unknown key, a bad clientId and a body that is not JSON', async () => {
  for (const b of [{ clientId: 'client-0003', keys: Array(7).fill('heart') }, { clientId: 'client-0003', keys: ['x'] }, { clientId: '!', keys: ['heart'] }]) {
    expect((await raw('/api/send/publish', JSON.stringify(b))).status).toBe(400);
  }
  expect((await raw('/api/send/publish', 'not json')).status).toBe(400);
});
```

- [ ] **Step 2: Run to see them fail.** `npm test -- test/publish.test.ts test/send-api.test.ts`
- [ ] **Step 3: Implement `src/publish.ts` and `src/send-api.ts`; wire them in `src/app.ts`.**
- [ ] **Step 4: Run.** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the publish step and the send API"`

### Task 6: Screen API

**Files:**
- Create: `src/screen-api.ts`
- Modify: `src/app.ts` (mount), `src/index.ts` (start the sweeper)
- Test: `test/screen-api.test.ts`

**Interfaces:**
- Consumes: `Tokens`, `whenLabel`, `labels`, row types, `Publisher` (in tests).
- Produces:
  - `buildAnswer(deps: { settings: Database; content: Database }, screenId: string, now: Date): string`: the JSON
    text. Key order: `v`, `lang`, `header`, `messages`, `labels`, then `TRMNL_SKIP_DISPLAY` only when the screen is
    empty and its `when_empty` is `skip`. Each message: `emoji`, `text`, `from`, `when`. Newest first. Messages with
    `expires_at <= now` or `show_from > now` are left out. `labels` is `{ empty, also_from }`.
  - Side effects of a poll, outside the answer: `collected_at = now` on returned messages where it is null, and
    `screen_state.last_polled_at = now`.
  - `GET /api/screen` with `Authorization: Bearer <read key>` → `200` with that text and `content-type:
    application/json`; anything else → `401 {"error":"unauthorized"}`.
  - `sweepOnce(content: Database, now: () => Date): void` deletes expired messages and proposals older than one
    hour. `startSweeper(content: Database, now: () => Date, everyMs?: number): { stop(): void }` runs it every 5
    minutes by default.

- [ ] **Step 1: Write the failing tests**

```ts
it('returns exactly the documented shape', async () => {
  clock.set('2027-03-27T12:00:00Z');
  fake.queue('Ik denk aan je.');
  await sentences.propose(screen, child, keys(['heart', 'kiss']));
  publisher.publishEmoji(child, screen, 'client-0001', ['heart', 'kiss']);
  expect(await (await poll()).text()).toBe(
    '{"v":1,"lang":"nl","header":null,"messages":[{"emoji":"❤️😘","text":"Ik denk aan je.","from":"child","when":"vandaag"}],"labels":{"empty":"Geen nieuwe berichten","also_from":"ook van"}}');
});
it('gives identical bytes on a second poll, although the first one marked the message collected', async () => {
  const a = await (await poll()).text();
  expect(content.prepare('select collected_at from messages').get()).not.toEqual({ collected_at: null });
  expect(await (await poll()).text()).toBe(a);
});
it('changes once at local midnight and drops the message when it expires', async () => {
  clock.set('2027-03-27T23:01:00Z');
  expect(await (await poll()).text()).toContain('"when":"gisteren"');
  clock.set('2027-03-28T22:00:00Z');
  expect(JSON.parse(await (await poll()).text()).messages).toEqual([]);
});
it('puts the newest sender first', async () => {
  clock.set('2027-03-27T12:05:00Z');
  publisher.publishEmoji(adult, screen, 'client-0002', ['moon']);
  expect(JSON.parse(await (await poll()).text()).messages.map((m: { from: string }) => m.from)).toEqual(['adult', 'child']);
});
it('adds TRMNL_SKIP_DISPLAY only when empty and set to skip', async () => {
  expect(await (await poll()).text()).not.toContain('TRMNL_SKIP_DISPLAY');
  setWhenEmpty('skip');
  expect(await (await poll()).text()).toMatch(/,"TRMNL_SKIP_DISPLAY":true}$/);
});
it('records the poll time', async () => {
  await poll();
  expect(content.prepare('select last_polled_at from screen_state').get()).toEqual({ last_polled_at: clock.iso() });
});
it('refuses a send token, a missing key and a key in the query string', async () => {
  for (const req of [new Request(url, { headers: bearer(sendToken) }), new Request(url), new Request(url + '?key=' + readKey)]) {
    expect((await app.request(req)).status).toBe(401);
  }
});
it('sweeps expired messages and hour-old proposals', async () => {
  fake.queue('Hoi.');
  await sentences.propose(screen, child, keys(['moon']));
  clock.set('2027-03-29T00:00:00Z');
  sweepOnce(content, clock.now); // the function startSweeper runs on its timer; export it
  expect(content.prepare('select (select count(*) from messages) m, (select count(*) from proposals) p').get()).toEqual({ m: 0, p: 0 });
});
```

- [ ] **Step 2: Run to see them fail.** `npm test -- test/screen-api.test.ts`
- [ ] **Step 3: Implement `src/screen-api.ts`; mount it and start the sweeper.**
- [ ] **Step 4: Run.** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the screen API with collected state and sweeper"`

### Task 7: Command line

**Files:**
- Create: `src/cli.ts`
- Test: `test/cli.test.ts`

**Interfaces:**
- Consumes: `openDatabases`, `Tokens`, `loadConfig`.
- Produces (run as `npm run cli -- <command>` or `node dist/src/cli.js <command>`):
  - `screen:create --name <text> --lang nl|en --tz <IANA zone> [--lifetime day|next_day|day_after] [--when-empty quiet|skip]`
    creates a hub and a screen, prints two lines: `screen <id>` and `key <read key>`.
  - `sender:create --screen <id> --name <text> --icon <one emoji> --input emoji` prints the send link
    `<BASE_URL>/s#<token>`.
  - `screen:set --screen <id> [--when-empty quiet|skip] [--lifetime …]`
  - `screen:list` prints ids, names, sender counts and last poll time. Never message content.
  - Names pass through `cleanScreenText(name, 40)`; an unknown time zone, language or lifetime exits with code 1
    and one line on stderr.

- [ ] **Step 1: Write the failing test**

```ts
it('creates a screen and a sender whose tokens work', async () => {
  const s = run(['screen:create', '--name', 'office', '--lang', 'nl', '--tz', 'Europe/Amsterdam']);
  const screenId = /screen (\S+)/.exec(s.stdout)![1]!;
  const key = /key (\S+)/.exec(s.stdout)![1]!;
  const link = run(['sender:create', '--screen', screenId, '--name', 'child', '--icon', '🦄', '--input', 'emoji']).stdout;
  expect(link).toMatch(/^http:\/\/localhost:3000\/s#[A-Za-z0-9_-]{43}\n$/);
  expect(tokens.resolve(key)).toEqual({ kind: 'read', targetId: screenId });
});
it('defaults to next_day and quiet', () => {
  run(['screen:create', '--name', 'office', '--lang', 'nl', '--tz', 'Europe/Amsterdam']);
  expect(settings.prepare('select lifetime, when_empty from screens').get()).toEqual({ lifetime: 'next_day', when_empty: 'quiet' });
});
it('exits 1 on an unknown time zone', () => expect(run(['screen:create', '--name', 'x', '--lang', 'nl', '--tz', 'Mars/Phobos']).status).toBe(1));
it('lists without content', () => expect(run(['screen:list']).stdout).not.toMatch(/Ik denk/));
```

- [ ] **Step 2: Run to see it fail.** `npm test -- test/cli.test.ts`
- [ ] **Step 3: Implement `src/cli.ts`.**
- [ ] **Step 4: Run.** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add command line for screens and senders"`

### Task 8: The emoji send page

Before starting, load the `frontend-design:frontend-design` skill. The spec's section 6.4 fixes what is on the page
and how it behaves; the look is the implementer's.

**Files:**
- Create: `web/src/pages/EmojiSend.vue`, `web/src/api.ts`, `playwright.config.ts`, `test/e2e/server.ts`, `test/e2e/send.spec.ts`
- Modify: `web/src/main.ts` (route `/s`), `web/src/speak.ts` (the variant Task 2 showed to work on both phones)

**Interfaces:**
- Consumes: `readToken`, `speak`, `primeSpeech`, `applyIdentity` (Task 2); the three `/api/send/*` routes (Task 5).
- Produces:
  - `web/src/api.ts`: `getState(token)`, `propose(token, keys)`, `publish(token, clientId, keys)`, each returning the
    route's JSON or throwing `ApiError` with `status`.
  - Elements carry `data-testid`: `row`, `preview`, `group-<id>`, `key-<id>`, `backspace`, `listen`, `send`,
    `state-on-its-way`, `state-picked-up`, `again`, `cannot-speak`, `dead-link`.
  - `send` has the class `is-ready` only after the current row's sentence has been spoken to the end.

Behaviour to build (spec 6.4), each line covered by a test below:
- Group tabs and keys with no words. At most 6 pictures; a seventh tap is ignored. Backspace removes the last.
- Listen: busy at once; shows the sentence in the preview; speaks; preview and speaker animate while speaking.
- Changing the row empties the preview and removes `is-ready`. A late answer for an older row is discarded.
- Send on an unheard row speaks first; only after speech ends does `send` get `is-ready`; the next tap publishes.
- When `propose` gives `{ text: null }`: `cannot-speak` shows, the next tap on listen tries again, and send becomes
  ready so the pictures can go alone.
- A new `clientId` per composed row; a double tap publishes once.
- After sending: `state-on-its-way`, then `state-picked-up` once `getState` says so (asked again when the page
  regains focus and every 60 s while visible). `again` returns to composing.
- A 401 from any call shows `dead-link`: a picture and one line for a grown-up.
- On load, `applyIdentity` with the sender's name and icon.

- [ ] **Step 1: Write the failing e2e test.** `test/e2e/server.ts` starts the app on port 3200 with a temp data
  directory, a stub model that answers `Ik denk aan je.`, one screen and one emoji sender, and writes the send link
  and read key where the spec can read them. The spec stubs `speechSynthesis` with `page.addInitScript` so that
  `speak` records the text and ends when the test calls `window.__endSpeech()`.

```ts
test('compose, hear, send, picked up', async ({ page, request }) => {
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('key-kiss').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
  await page.evaluate(() => (window as any).__endSpeech());
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
  await page.getByTestId('send').dblclick();
  await expect(page.getByTestId('state-on-its-way')).toBeVisible();
  const answer = await (await request.get('/api/screen', { headers: { authorization: `Bearer ${readKey}` } })).json();
  expect(answer.messages).toHaveLength(1);
  await page.reload();
  await expect(page.getByTestId('state-picked-up')).toBeVisible();
});
test('send on an unheard row speaks first and publishes nothing yet', async ({ page }) => {
  const published: string[] = [];
  page.on('request', (r) => r.url().endsWith('/api/send/publish') && published.push(r.url()));
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('send').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await page.getByTestId('send').click(); // speech has not ended
  expect(published).toHaveLength(0);
});
test('a seventh picture is ignored and changing the row clears the preview', async ({ page }) => {
  await page.goto(sendLink);
  for (let i = 0; i < 7; i++) await page.getByTestId('key-heart').click();
  await expect(page.getByTestId('row').locator('[data-key]')).toHaveCount(6);
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).not.toBeEmpty();
  await page.getByTestId('backspace').click();
  await expect(page.getByTestId('preview')).toBeEmpty();
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
});
test('shows cannot-speak when no sentence can be had, and still sends the pictures', async ({ page, request }) => {
  await request.post(stubModelUrl + '/next', { data: { answers: ['', ''] } }); // the stub model answers empty twice
  await page.goto(sendLink);
  await page.getByTestId('key-moon').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('cannot-speak')).toBeVisible();
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
  await page.getByTestId('send').click();
  await expect(page.getByTestId('state-on-its-way')).toBeVisible();
});
test('a replaced link shows the dead-link page', async ({ page }) => {
  await page.goto('/s#' + 'x'.repeat(43));
  await expect(page.getByTestId('dead-link')).toBeVisible();
});
```

- [ ] **Step 2: Run to see it fail.** `npm run test:e2e`
- [ ] **Step 3: Implement the page.**
- [ ] **Step 4: Run.** `npm test && npm run test:e2e`. Expected: PASS.
- [ ] **Step 5: Look at it.** Start the dev server, open the send link at a phone-sized viewport, and take a
  screenshot of each state for the owner.
- [ ] **Step 6: Only if Task 2 chose path tokens:** serve the shell at `/s/:token`, a manifest at
  `/s/:token/manifest.webmanifest` with the sender's name and icon, make `sender:create` print `/s/<token>`, and add
  a test for the manifest route. Otherwise skip this step.
- [ ] **Step 7: Commit.** `git commit -m "Add the emoji send page"`

### Task 9: The TRMNL recipe, full layout

Needs the owner's go-ahead from Task 0. Read `../prm-app/integrations/trmnl-49106-prm_birthdays/` first; it is the
pattern.

**Files:**
- Create: `integrations/trmnl-msgscreen/settings.yml`, `shared.liquid`, `full.liquid`, and `half_horizontal.liquid`,
  `half_vertical.liquid`, `quadrant.liquid` (these three only say that msgscreen needs the full layout for now)
- Modify: `docs/checks.md`

**Interfaces:**
- Consumes: the answer of `GET /api/screen` (Task 6).
- Produces: a private plugin in the owner's TRMNL account, polling `{{ server_url }}/api/screen` every 15 minutes
  with the header `Authorization: Bearer {{ screen_key }}`.

- [ ] **Step 1: Write `settings.yml`.** `strategy: polling`, `polling_verb: get`, `framework_version: 3.4.3`,
  `no_screen_padding: 'yes'`, `refresh_interval: 15`, `refresh_interval_floor: '15'`. Fields: the `author_bio` block
  as in the owner's other plugins (repository `https://github.com/axtg/msgscreen`), `server_url` (string, default
  `https://msgscreen.xadi.eu`, trailing slash ignored as in the prm recipe) and `screen_key` (password).
- [ ] **Step 2: Write `shared.liquid` and `full.liquid`.**
  - Every printed value goes through `| escape`.
  - With messages: one block per message, newest first, at most 2 on the OG and 3 on the X; picture row large on
    the left when present, sentence bold, then `from · when`. When more messages exist than are shown, one small
    line: `labels.also_from`, then each hidden sender's name and picture row.
  - With `messages` empty: `labels.empty`, small and centred.
  - With `error` equal to `unauthorized`: "msgscreen does not accept this key. Copy it again from msgscreen."
  - With neither `messages` nor `error`: "No answer from msgscreen. Check the server address in the plugin settings."
  - Pictures use the Noto Emoji outline font, loaded in `shared.liquid`. Black, white and framework greys only.
  - A header region above the messages that renders only when `header` is not null.
- [ ] **Step 3: Create the plugin.** Through the TRMNL connection: create a private plugin setting named
  `msgscreen`, import the six files, set `server_url` and `screen_key` (a screen created on the deployed server with
  `screen:create`), and start a preview for `og_plus` and for the TRMNL X model. If the connection refuses, the
  owner imports a zip of the folder as the prm readme describes. Rename the folder to `trmnl-<id>-msgscreen`.
- [ ] **Step 4: Check the previews.** Send one message with pictures and a sentence and one without a sentence.
  Record in `docs/checks.md`, with the preview images: do the outline emoji render (check 1); does text fit and
  clamp on both models. If the font does not render, the fallback is a server route `GET /emoji/:id.svg` serving
  outline images for board keys and `<img>` tags in the markup; add it here with a test that an unknown id is 404.
- [ ] **Step 5: Commit.** `git commit -m "Add the TRMNL recipe with the full layout"`

### Task 10: On the real devices (settles the remaining checks)

No new code unless a check fails. The owner adds the plugin to the office device's playlist.

- [ ] **Step 1: End to end.** From a phone's home-screen icon: compose, listen, send. Note the time sent, the time
  "picked up" appeared, and the time the e-ink showed it. Record all three.
- [ ] **Step 2: Check 4, stepping out.** `screen:set --when-empty skip`, wait for the message to expire or remove
  the row with the sweeper's rule, and watch two rotations: is the plugin skipped, and does it return after a new
  message? Also try it on a playlist with msgscreen as the only item. Record. Set it back to `quiet` if it misbehaves.
- [ ] **Step 3: Check 5, a plugin that stops working.** Stop the container for 20 minutes; then start it and poll
  with a wrong key. Record what the screen showed each time.
- [ ] **Step 4: Check 6, Dutch quality.** The owner reads the saved sentences for 15 combinations his child
  actually tapped. Tune the `warm` prompt and raise `TONES.warm.version` for each change (which makes new sentences).
  If the model stays poor, try another model name; record what was chosen.
- [ ] **Step 5: Write the results into `docs/checks.md`** and list every decision they forced for slices 2 to 4.
- [ ] **Step 6: Commit.** `git commit -m "Record device checks for slice 1"`

---

## Slices 2 to 4 (outline; each gets its own plan after Task 10)

These depend on the results in `docs/checks.md`, above all on how send links are built.

**Slice 2, the hub** (spec 6.1 to 6.3, 7.6)
- Create a hub with the invite code and the save step; closed when no code is configured.
- Hub API and page: screens and their settings (including time zone and lifetime), senders, QR, open, replace link
  and key, replace hub link, remove a message, "last checked", "collected", saved sentences with forget.
- Remember and forget a hub per device; QR to open it elsewhere.
- Handover strip on a send page's first open; the dead-link page already exists.
- Operator commands: list hubs, new hub link, delete hub.
- The "where your words go" table.

**Slice 3, words and limits** (spec 6.5, 6.6, 7.7, 7.8, 7.9)
- The words page: tones, proposal and "new proposal", editable preview, own current message with remove.
- Pins, growing lock, remembered phones as server records.
- Sends per day with tokens on the emoji page and the "tomorrow" picture.
- Per-sender and per-hub model budgets; rate limits per link, then per client address with `TRUSTED_PROXIES`;
  the screen API limited per key only.
- The recorded voice: speech interface, ElevenLabs adapter, audio stored with saved sentences (after check 7).

**Slice 4, finish**
- Half layouts and the informational quadrant; the `also from` note in every layout.
- The empty-screen setting in the hub.
- Remove the probe page. Readme for self-hosters.

---

## Amendments made while building

The task text above is as planned. These decisions changed it; the design document has the current behaviour.

- **Caching:** files under `/assets/` are cached immutable; everything else is `no-store` (Task 1).
- **Page components** live in `web/src/views/`, not `web/src/pages/`.
- **Probe icons:** the generated manifest has 192 and 512 px icons; the path variant serves an SVG icon (Task 2).
- **`screens.max_messages`** is nullable; null means "as many as fit" (Task 7).
- **Heard before sent** (whole-branch review): `propose` returns `{ text, proposalId }`; `publish` takes
  `{ clientId, keys, heard? }` and attaches text only for a pending proposal with that id, this sender and these
  pictures. `Sentences.sentenceFor` became `heardText`. A sender keeps up to six pending proposals, each with its
  own id. Saved sentences keep the first answer and are never read when publishing.
- **A phone that cannot speak** sends pictures alone and shows the "cannot speak" picture; a failed request does
  not arm send; requests time out (propose 25 s, others 15 s); a speech guard ends speech that never reports its
  end (Task 8 and the whole-branch review).
- **Command line:** `sender:remove` and `screen:clear` were added, and `screen:list` shows senders.
- **Recipe:** at most two messages on both devices until a preview confirms a way to show a third on the TRMNL X.
