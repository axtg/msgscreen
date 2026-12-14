/**
 * Operator CLI, run on the server and never exposed over HTTP. From a checkout: `npm run cli -- <command> …`;
 * compiled: `node dist/src/cli.js <command> …`.
 *
 *   screen:create --name <text> --lang nl|en --tz <IANA zone> [--lifetime …] [--when-empty quiet|skip]
 *   sender:create --screen <id> --name <text> --icon <one emoji> --input emoji
 *   screen:set    --screen <id> [--lifetime …] [--when-empty quiet|skip]
 *   screen:list
 *   sender:remove --sender <id>     a leaked link: the sender, its tokens, its message and pending proposal go
 *   screen:clear  --screen <id>     deletes every message of the screen
 */
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BOARDS } from './boards.js';
import { loadConfig } from './config.js';
import { getScreen, getSender, openDatabases, type Lang, type Lifetime } from './db.js';
import { cleanScreenText } from './screentext.js';
import { Tokens } from './tokens.js';

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

const LANGS: readonly Lang[] = ['nl', 'en'];
const LIFETIMES: readonly Lifetime[] = ['day', 'next_day', 'day_after'];
const WHEN_EMPTY = ['quiet', 'skip'] as const;
const BOARD_ID = BOARDS['messages-v1']!.id;
// No value means "as many as fit", the default for a screen.
const MAX_MESSAGES = null;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** A mistake by the operator: reported as one line, no stack. */
class UsageError extends Error {}

function oneOf<T extends string>(option: string, value: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(value)) throw new UsageError(`--${option} must be one of ${allowed.join(', ')}`);
  return value as T;
}

function required(values: Record<string, string | undefined>, option: string): string {
  const v = values[option];
  if (v === undefined || v === '') throw new UsageError(`--${option} is required`);
  return v;
}

function name(raw: string): string {
  const cleaned = cleanScreenText(raw, 40);
  if (cleaned === null) throw new UsageError('--name must be 1 to 40 visible characters');
  return cleaned;
}

function timeZone(tz: string): string {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    throw new UsageError(`--tz is not a known time zone: ${tz}`);
  }
  return tz;
}

function icon(raw: string): string {
  const parts = [...graphemes.segment(raw)];
  if (parts.length !== 1 || !/\p{Extended_Pictographic}/u.test(raw)) throw new UsageError('--icon must be exactly one emoji');
  return raw;
}

const OPTIONS = {
  name: { type: 'string' },
  lang: { type: 'string' },
  tz: { type: 'string' },
  lifetime: { type: 'string' },
  'when-empty': { type: 'string' },
  screen: { type: 'string' },
  sender: { type: 'string' },
  icon: { type: 'string' },
  input: { type: 'string' },
} as const;

/** Runs one command and returns the exit code. Opens and closes the databases itself. */
export function runCli(argv: string[], env: NodeJS.ProcessEnv, io: Io): number {
  try {
    const [command, ...rest] = argv;
    const known = ['screen:create', 'sender:create', 'screen:set', 'screen:list', 'sender:remove', 'screen:clear'];
    if (command === undefined) throw new UsageError(`usage: ${known.join(' | ')}`);
    if (!known.includes(command)) throw new UsageError(`unknown command: ${command}`);
    let values: Record<string, string | undefined>;
    try {
      values = parseArgs({ args: rest, options: OPTIONS, allowPositionals: false }).values;
    } catch (e) {
      throw new UsageError(e instanceof Error ? e.message : 'bad arguments');
    }
    // Inserts run in transactions, so a failure never leaves half a screen or sender behind.
    const config = loadConfig(env);
    const dbs = openDatabases(config.dataDir);
    try {
      const tokens = new Tokens(dbs.settings, config.appSecret);
      const now = new Date().toISOString();
      if (command === 'screen:create') {
        const row = {
          name: name(required(values, 'name')),
          lang: oneOf('lang', required(values, 'lang'), LANGS),
          tz: timeZone(required(values, 'tz')),
          lifetime: oneOf('lifetime', values.lifetime ?? 'next_day', LIFETIMES),
          whenEmpty: oneOf('when-empty', values['when-empty'] ?? 'quiet', WHEN_EMPTY),
        };
        const hubId = randomUUID();
        const screenId = randomUUID();
        const key = dbs.settings.transaction(() => {
          dbs.settings.prepare('insert into hubs (id, created_at) values (?, ?)').run(hubId, now);
          dbs.settings
            .prepare('insert into screens (id, hub_id, name, lang, tz, lifetime, when_empty, max_messages, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(screenId, hubId, row.name, row.lang, row.tz, row.lifetime, row.whenEmpty, MAX_MESSAGES, now);
          return tokens.issue('read', screenId);
        })();
        io.out(`screen ${screenId}\nkey ${key}\n`);
      } else if (command === 'sender:create') {
        const input = required(values, 'input');
        if (input !== 'emoji') throw new UsageError('--input must be emoji in this version');
        const row = { name: name(required(values, 'name')), icon: icon(required(values, 'icon')) };
        const screen = getScreen(dbs.settings, required(values, 'screen'));
        if (!screen) throw new UsageError('no such screen');
        const senderId = randomUUID();
        const token = dbs.settings.transaction(() => {
          dbs.settings
            .prepare('insert into senders (id, screen_id, name, icon, input, board, default_tone, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(senderId, screen.id, row.name, row.icon, input, BOARD_ID, 'warm', now);
          return tokens.issue('send', senderId);
        })();
        io.out(`${config.baseUrl}/s#${token}\n`);
      } else if (command === 'screen:set') {
        const lifetime = values.lifetime === undefined ? undefined : oneOf('lifetime', values.lifetime, LIFETIMES);
        const whenEmpty = values['when-empty'] === undefined ? undefined : oneOf('when-empty', values['when-empty'], WHEN_EMPTY);
        if (lifetime === undefined && whenEmpty === undefined) throw new UsageError('give --lifetime or --when-empty');
        const screen = getScreen(dbs.settings, required(values, 'screen'));
        if (!screen) throw new UsageError('no such screen');
        dbs.settings
          .prepare('update screens set lifetime = ?, when_empty = ? where id = ?')
          .run(lifetime ?? screen.lifetime, whenEmpty ?? screen.whenEmpty, screen.id);
      } else if (command === 'sender:remove') {
        const sender = getSender(dbs.settings, required(values, 'sender'));
        if (!sender) throw new UsageError('no such sender');
        // Settings first: once the tokens are gone the link is dead, even if the content step were to fail.
        dbs.settings.transaction(() => {
          dbs.settings.prepare("delete from tokens where kind = 'send' and target_id = ?").run(sender.id);
          dbs.settings.prepare('delete from senders where id = ?').run(sender.id);
        })();
        dbs.content.transaction(() => {
          dbs.content.prepare('delete from messages where sender_id = ?').run(sender.id);
          dbs.content.prepare('delete from proposals where sender_id = ?').run(sender.id);
        })();
      } else if (command === 'screen:clear') {
        const screen = getScreen(dbs.settings, required(values, 'screen'));
        if (!screen) throw new UsageError('no such screen');
        dbs.content.prepare('delete from messages where screen_id = ?').run(screen.id);
      } else {
        // Only ids, names, input styles, counts and the poll time: never the content tables other than screen_state.
        const screens = dbs.settings
          .prepare('select s.id, s.name, (select count(*) from senders x where x.screen_id = s.id) as senders from screens s order by s.created_at, s.rowid')
          .all() as { id: string; name: string; senders: number }[];
        const senders = dbs.settings.prepare('select id, name, input from senders where screen_id = ? order by created_at, rowid');
        const poll = dbs.content.prepare('select last_polled_at from screen_state where screen_id = ?');
        for (const s of screens) {
          const last = (poll.get(s.id) as { last_polled_at: string | null } | undefined)?.last_polled_at ?? 'never';
          io.out(`${s.id}\t${s.name}\t${s.senders}\t${last}\n`);
          for (const x of senders.all(s.id) as { id: string; name: string; input: string }[]) {
            io.out(`  ${x.id}\t${x.name}\t${x.input}\n`);
          }
        }
      }
    } finally {
      dbs.close();
    }
    return 0;
  } catch (e) {
    // One line, never a stack trace. Unexpected errors are shortened so a config dump cannot flood the terminal.
    const text = e instanceof Error ? e.message : String(e);
    io.err(`${text.replace(/\s+/g, ' ').trim().slice(0, 300)}\n`);
    return 1;
  }
}

// Only when started as the program, not when imported by the tests.
const invokedDirectly = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  process.exitCode = runCli(process.argv.slice(2), process.env, {
    out: (s) => void process.stdout.write(s),
    err: (s) => void process.stderr.write(s),
  });
}
