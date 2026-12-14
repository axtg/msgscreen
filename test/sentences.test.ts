import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOARDS, comboKey, resolveKeys } from '../src/boards.js';
import { openDatabases, type Database, type Screen, type Sender } from '../src/db.js';
import type { Llm } from '../src/llm.js';
import { fakeLlm } from './helpers.js';
import { Sentences } from '../src/sentences.js';

const keys = (ids: string[]) => resolveKeys(BOARDS['messages-v1']!, ids)!;

const screen: Screen = { id: 'screen-1', hubId: 'hub-1', name: 'office', lang: 'nl', tz: 'UTC', lifetime: 'next_day', whenEmpty: '', maxMessages: 3, createdAt: '2026-01-01T00:00:00.000Z' };
const sender: Sender = { id: 'sender-1', screenId: 'screen-1', name: 'child', icon: 'x', input: 'tap', board: 'messages-v1', defaultTone: 'warm', createdAt: '2026-01-01T00:00:00.000Z' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const text = async (p: Promise<{ text: string } | null>) => (await p)?.text ?? null;

/** A model whose answers are given by the test, in any order, so overlapping calls can finish out of order. */
function heldLlm() {
  const calls: ((answer: string) => void)[] = [];
  return {
    waiting: () => calls.length,
    answer: (i: number, a: string) => calls[i]!(a),
    llm: { complete: () => new Promise<string>((resolve) => void calls.push(resolve)) } satisfies Llm,
  };
}

describe('Sentences', () => {
  let dir: string;
  let dbs: ReturnType<typeof openDatabases>;
  let content: Database;
  let fake: ReturnType<typeof fakeLlm>;
  let t: number;
  const clock = { advanceDays: (n: number) => void (t += n * 86_400_000), now: () => new Date(t) };
  const make = (o: { model?: string; modelCallsPerDay?: number; llm?: Llm | null } = {}) =>
    new Sentences({ content, llm: fake.llm, model: 'm1', modelCallsPerDay: 100, now: clock.now, ...o });
  let s: Sentences;
  let withoutModel: Sentences;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'msgscreen-'));
    dbs = openDatabases(dir);
    content = dbs.content;
    fake = fakeLlm();
    t = Date.UTC(2026, 0, 5, 12);
    s = make();
    withoutModel = make({ llm: null });
  });
  afterEach(() => { dbs.close(); rmSync(dir, { recursive: true, force: true }); });

  it('asks the model once and then serves the saved sentence', async () => {
    fake.queue('Ik denk aan je.');
    expect(await text(s.propose(screen, sender, keys(['heart', 'kiss'])))).toBe('Ik denk aan je.');
    expect(await text(s.propose(screen, sender, keys(['kiss', 'heart'])))).toBe('Ik denk aan je.');
    expect(fake.calls).toBe(1);
  });
  it('gives a proposal id, and the same id while the pending proposal is unchanged', async () => {
    fake.queue('Ik denk aan je.');
    const a = await s.propose(screen, sender, keys(['heart', 'kiss']));
    expect(a).toEqual({ text: 'Ik denk aan je.', proposalId: expect.stringMatching(UUID) });
    expect(await s.propose(screen, sender, keys(['kiss', 'heart']))).toEqual(a);
  });
  it('refreshes the pending proposal time when it keeps the id, so the hourly sweep does not drop it', async () => {
    fake.queue('Ik denk aan je.');
    await s.propose(screen, sender, keys(['heart']));
    t += 3_000_000;
    await s.propose(screen, sender, keys(['heart']));
    expect(content.prepare('select created_at from proposals').get()).toEqual({ created_at: clock.now().toISOString() });
  });
  it('agrees on one sentence and one id when two requests for the same pictures overlap', async () => {
    const held = heldLlm();
    const h = make({ llm: held.llm });
    const first = h.propose(screen, sender, keys(['heart', 'kiss']));
    const second = h.propose(screen, sender, keys(['kiss', 'heart']));
    expect(held.waiting()).toBe(2);
    held.answer(1, 'B.'); // the second call finishes first
    const b = await second;
    held.answer(0, 'A.');
    const a = await first;
    expect(a).toEqual(b);
    expect(a?.text).toBe('B.');
    expect(content.prepare('select text from sentences').all()).toEqual([{ text: 'B.' }]);
    expect(h.heardText(sender, a!.proposalId, comboKey(['heart', 'kiss']))).toBe('B.');
  });
  it('gives the heard text only for this sender\'s pending proposal with that id and combination', async () => {
    fake.queue('Ik denk aan je.');
    const p = (await s.propose(screen, sender, keys(['heart'])))!;
    expect(s.heardText(sender, p.proposalId, comboKey(['heart']))).toBe('Ik denk aan je.');
    expect(s.heardText(sender, p.proposalId, comboKey(['kiss']))).toBeNull();
    expect(s.heardText({ ...sender, id: 'sender-2' }, p.proposalId, comboKey(['heart']))).toBeNull();
    expect(s.heardText(sender, '00000000-0000-4000-8000-000000000000', comboKey(['heart']))).toBeNull();
  });
  it('keeps the newer row\'s proposal when a slow answer for an abandoned row arrives later', async () => {
    const held = heldLlm();
    const h = make({ llm: held.llm });
    const abandoned = h.propose(screen, sender, keys(['heart', 'kiss']));
    const newer = h.propose(screen, sender, keys(['heart']));
    held.answer(1, 'Y.');
    const y = (await newer)!;
    held.answer(0, 'X.');
    const x = (await abandoned)!;
    expect(h.heardText(sender, y.proposalId, comboKey(['heart']))).toBe('Y.');
    expect(h.heardText(sender, x.proposalId, comboKey(['heart', 'kiss']))).toBe('X.');
  });
  it('keeps at most 6 pending proposals per sender, dropping the oldest', async () => {
    const ids: string[] = [];
    const combos = [['heart'], ['kiss'], ['happy'], ['sad'], ['laugh'], ['hug'], ['love']];
    for (const [i, c] of combos.entries()) {
      fake.queue(`Zin ${i}.`);
      ids.push((await s.propose(screen, sender, keys(c)))!.proposalId);
      t += 1000;
    }
    await s.propose(screen, { ...sender, id: 'sender-2' }, keys(['heart']));
    expect(content.prepare('select count(*) n from proposals where sender_id = ?').get(sender.id)).toEqual({ n: 6 });
    expect(s.heardText(sender, ids[0]!, comboKey(['heart']))).toBeNull();
    expect(s.heardText(sender, ids[1]!, comboKey(['kiss']))).toBe('Zin 1.');
    expect(s.heardText(sender, ids[6]!, comboKey(['love']))).toBe('Zin 6.');
    s.clearPending(sender.id);
    expect(content.prepare('select sender_id from proposals').all()).toEqual([{ sender_id: 'sender-2' }]);
  });
  it('never calls the model when the daily budget is 0', async () => {
    fake.queue('Hoi.');
    expect(await make({ modelCallsPerDay: 0 }).propose(screen, sender, keys(['heart']))).toBeNull();
    expect(fake.calls).toBe(0);
  });
  it.each([
    ['', 'empty'], ['a'.repeat(141), 'too long'], ['Ik hou van je ❤️', 'has an emoji'],
  ])('rejects an answer that is %s (%s) and asks once more', async (bad) => {
    fake.queue(bad, 'Ik hou van je.');
    expect(await text(s.propose(screen, sender, keys(['heart'])))).toBe('Ik hou van je.');
    expect(fake.calls).toBe(2);
  });
  it.each([
    ['a flag (regional indicators)', 'Hoi \u{1F1F3}\u{1F1F1}'],
    ['a single regional indicator', 'Hoi \u{1F1E6}'],
    ['a keycap', 'Ik ben 1\u{FE0F}\u{20E3}'],
    ['a bare combining keycap', 'Ik ben 1\u{20E3}'],
    ['a skin-tone modifier (light)', 'Hoi \u{1F3FB}'],
    ['a skin-tone modifier (dark)', 'Hoi \u{1F3FF}'],
  ])('rejects an answer with %s and asks once more', async (_label, bad) => {
    fake.queue(bad, 'Hoi.');
    expect(await text(s.propose(screen, sender, keys(['heart'])))).toBe('Hoi.');
    expect(fake.calls).toBe(2);
  });
  it('joins a multi-line answer and strips surrounding quotation marks', async () => {
    fake.queue('"Ik hou\nvan je."');
    expect(await text(s.propose(screen, sender, keys(['heart'])))).toBe('Ik hou van je.');
  });
  it.each(['„Hoi.”', '„Hoi.“', '“Hoi.”', '‘Hoi.’', "'Hoi.'", '«Hoi.»'])('strips the marks of %s', async (q) => {
    fake.queue(q);
    expect(await text(s.propose(screen, sender, keys(['heart'])))).toBe('Hoi.');
  });
  it('gives null after two rejected answers, when the model throws, and when there is no model', async () => {
    fake.queue('', '');
    expect(await s.propose(screen, sender, keys(['heart']))).toBeNull();
    fake.fail();
    expect(await s.propose(screen, sender, keys(['kiss']))).toBeNull();
    expect(fake.calls).toBe(3);
    expect(await withoutModel.propose(screen, sender, keys(['moon']))).toBeNull();
  });
  it('gives null for a tone that does not exist, without calling the model', async () => {
    expect(await s.propose(screen, { ...sender, defaultTone: 'grumpy' }, keys(['heart']))).toBeNull();
    expect(fake.calls).toBe(0);
  });
  it('stops calling the model when the daily budget is spent, and starts again the next day', async () => {
    const s1 = make({ modelCallsPerDay: 1 });
    fake.queue('Een.', 'Twee.');
    expect(await text(s1.propose(screen, sender, keys(['heart'])))).toBe('Een.');
    expect(await s1.propose(screen, sender, keys(['kiss']))).toBeNull();
    clock.advanceDays(1);
    expect(await text(s1.propose(screen, sender, keys(['kiss'])))).toBe('Twee.');
  });
  it('counts the retry against the budget', async () => {
    const s2 = make({ modelCallsPerDay: 1 });
    fake.queue('', 'Tweede.');
    expect(await s2.propose(screen, sender, keys(['heart']))).toBeNull();
    expect(fake.calls).toBe(1);
  });
  it('keeps what she heard as pending even if the saved sentence is gone', async () => {
    fake.queue('Ik denk aan je.');
    const p = (await s.propose(screen, sender, keys(['heart'])))!;
    content.prepare('delete from sentences').run();
    expect(s.heardText(sender, p.proposalId, comboKey(['heart']))).toBe('Ik denk aan je.');
  });
  it('gives no heard text without a pending proposal, even when a saved sentence exists', async () => {
    fake.queue('Ik denk aan je.');
    const p = (await s.propose(screen, sender, keys(['heart'])))!;
    s.clearPending(sender.id);
    expect(s.heardText(sender, p.proposalId, comboKey(['heart']))).toBeNull();
    expect(content.prepare('select count(*) n from sentences').get()).toEqual({ n: 1 });
    expect(fake.calls).toBe(1);
  });
  it('makes a new sentence when the model name changes', async () => {
    fake.queue('Een.', 'Twee.');
    await s.propose(screen, sender, keys(['heart']));
    expect(await text(make({ model: 'other' }).propose(screen, sender, keys(['heart'])))).toBe('Twee.');
  });
  it('never puts a name in the prompt', async () => {
    fake.queue('Hoi.');
    await s.propose(screen, { ...sender, name: 'Zebedee' }, keys(['heart']));
    expect(fake.lastPrompt).not.toContain('Zebedee');
    expect(fake.lastPrompt).toContain('Dutch');
  });
  it('touches last_used_at when serving, and keeps at most 500 per screen, dropping the least recently used', async () => {
    const ins = content.prepare(
      "insert into sentences values ('screen-1', ?, 'nl', 'warm', 1, 'm1', 'x', ?)",
    );
    for (let i = 0; i < 500; i++) ins.run(`c${i}`, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString());
    fake.queue('Nieuw.');
    await s.propose(screen, sender, keys(['heart']));
    const count = () => (content.prepare('select count(*) n from sentences').get() as { n: number }).n;
    expect(count()).toBe(500);
    expect(content.prepare("select 1 from sentences where combo = 'c0'").get()).toBeUndefined();
    expect(content.prepare("select 1 from sentences where combo = 'c1'").get()).toBeDefined();
    // Serving c1 makes it recent, so the next new sentence drops c2 instead.
    content.prepare("update sentences set text = 'seen' where combo = 'c1'").run();
    fake.queue('Nog een.');
    const row = content.prepare("select last_used_at from sentences where combo = 'c1'").get() as { last_used_at: string };
    expect(row.last_used_at < clock.now().toISOString()).toBe(true);
    // Serving a saved sentence through propose touches it: make c1 the saved row for heart + kiss.
    content.prepare("update sentences set combo = ? where combo = 'c1'").run(comboKey(['heart', 'kiss']));
    expect(await text(s.propose(screen, { ...sender, id: 'other' }, keys(['heart', 'kiss'])))).toBe('seen');
    content.prepare("update sentences set combo = 'c1' where combo = ?").run(comboKey(['heart', 'kiss']));
    const after = content.prepare("select last_used_at from sentences where combo = 'c1'").get() as { last_used_at: string };
    expect(after.last_used_at).toBe(clock.now().toISOString());
    await s.propose(screen, sender, keys(['kiss']));
    expect(content.prepare("select 1 from sentences where combo = 'c1'").get()).toBeDefined();
    expect(content.prepare("select 1 from sentences where combo = 'c2'").get()).toBeUndefined();
    expect(count()).toBe(500);
  });
});

describe('Sentences: what the log says when the model gives nothing', () => {
  let dir: string;
  let dbs: ReturnType<typeof openDatabases>;
  let lines: string[];
  const make = (llm: Llm, modelCallsPerDay = 100) =>
    new Sentences({
      content: dbs.content, llm, model: 'm1', modelCallsPerDay,
      now: () => new Date('2026-01-01T12:00:00.000Z'), log: (line) => void lines.push(line),
    });
  const failing = (e: unknown): Llm => ({ complete: () => Promise.reject(e) });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'msgscreen-'));
    dbs = openDatabases(dir);
    lines = [];
  });
  afterEach(() => {
    dbs.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('names the status of a refused request', async () => {
    expect(await make(failing(new Error('model request failed: 404'))).propose(screen, sender, keys(['heart']))).toBeNull();
    expect(lines).toEqual(['model call failed: model request failed: 404']);
  });

  it('reduces any other error to its name and code, never its message', async () => {
    const e = new TypeError('fetch failed for https://secret.example/v1?key=abc', { cause: { code: 'ENOTFOUND' } });
    await make(failing(e)).propose(screen, sender, keys(['heart']));
    expect(lines).toEqual(['model call failed: TypeError ENOTFOUND']);
  });

  it('names a timeout', async () => {
    await make(failing(new DOMException('The operation timed out', 'TimeoutError'))).propose(screen, sender, keys(['heart']));
    expect(lines).toEqual(['model call failed: TimeoutError']);
  });

  it('says an answer was not usable, without the answer', async () => {
    await make({ complete: () => Promise.resolve('🦄🦄') }).propose(screen, sender, keys(['heart']));
    expect(lines).toEqual(['model answer not usable', 'model answer not usable']);
    expect(lines.join(' ')).not.toContain('🦄');
  });

  it('says the daily limit is reached', async () => {
    await make({ complete: () => Promise.resolve('Hallo') }, 0).propose(screen, sender, keys(['heart']));
    expect(lines).toEqual(['model call skipped: daily limit reached']);
  });

  it('logs nothing when a sentence comes back', async () => {
    expect(await text(make({ complete: () => Promise.resolve('Ik hou van je') }).propose(screen, sender, keys(['heart'])))).toBe('Ik hou van je');
    expect(lines).toEqual([]);
  });
});
