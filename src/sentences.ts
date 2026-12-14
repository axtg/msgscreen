import { randomUUID } from 'node:crypto';
import type { BoardKey } from './boards.js';
import { comboKey, emojiRow } from './boards.js';
import type { Database, Lang, Screen, Sender } from './db.js';
import type { Llm } from './llm.js';
import { cleanScreenText } from './screentext.js';
import { localDay } from './time.js';

// Bump a tone's version whenever its prompt changes, so old saved sentences are not served for the new wording.
export const TONES = { warm: { version: 1 } } as const;
type Tone = keyof typeof TONES;

const MAX_SAVED_PER_SCREEN = 500;
// A few pending proposals per sender, so a slow answer for a row she left cannot replace the one she hears now.
const MAX_PENDING_PER_SENDER = 6;
const LANGUAGE_NAMES: Record<Lang, string> = { nl: 'Dutch', en: 'English' };

function isTone(tone: string): tone is Tone {
  return Object.hasOwn(TONES, tone);
}

/** The instructions for the model. Tune the wording here and bump TONES.warm.version. */
export function buildSystemPrompt(lang: Lang, tone: Tone): string {
  void tone; // Only one tone exists today.
  return [
    'A young child taps a few pictures to send a message to a parent. The pictures arrive as emoji characters.',
    `Write what the child means, in ${LANGUAGE_NAMES[lang]}, in a warm tone.`,
    'Use the first person, as the child speaking. Write one or two short sentences, the kind a young child would say.',
    'Stay with what the pictures show: do not invent facts, names, places or times.',
    'Answer with the sentence only, as plain text: no emoji, no quotation marks, no explanation.',
  ].join(' ');
}

const QUOTE_PAIRS: [string, string][] = [
  ['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’'], ['„', '“'], ['„', '”'], ['«', '»'], ['»', '«'],
];

function stripQuotes(text: string): string {
  const t = text.trim();
  for (const [open, close] of QUOTE_PAIRS) {
    if (t.length >= 2 && t.startsWith(open) && t.endsWith(close)) return t.slice(open.length, -close.length);
  }
  return t;
}

// Emoji, plus the emoji parts that are not pictographic on their own: regional indicators (flags), the combining
// keycap and skin-tone modifiers.
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{20E3}\u{1F3FB}-\u{1F3FF}]/u;

function accept(raw: string): string | null {
  const text = cleanScreenText(stripQuotes(raw), 140);
  if (text === null || EMOJI.test(text)) return null;
  return text;
}

interface Deps {
  content: Database;
  llm: Llm | null;
  model: string;
  modelCallsPerDay: number;
  now: () => Date;
  /** Where the reason goes when the model gives no sentence. Defaults to the error log. */
  log?: (line: string) => void;
}

/**
 * Why a model call failed, in a form that is safe to log: the client's own errors carry only a status, and any
 * other error is reduced to its name and code, because its message could hold an address or part of a request.
 */
export function modelFailure(e: unknown): string {
  if (!(e instanceof Error)) return 'unknown error';
  if (/^model request failed: \d{3}$/.test(e.message) || e.message === 'model answer has no content') return e.message;
  const code = (e.cause as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? `${e.name} ${code}` : e.name;
}

export class Sentences {
  constructor(private readonly deps: Deps) {}

  /**
   * The sentence for these pictures, held as the sender's pending proposal under an id that publish must name.
   * Null when no sentence can be had.
   */
  async propose(screen: Screen, sender: Sender, keys: BoardKey[]): Promise<{ text: string; proposalId: string } | null> {
    const tone = sender.defaultTone;
    if (!isTone(tone)) return null;
    const combo = comboKey(keys.map((k) => k.id));
    let text = this.saved(screen, combo, tone);
    if (text === null) {
      const made = await this.generate(screen.lang, tone, emojiRow(keys));
      if (made === null) return null;
      // The first answer for a key wins: a slower, overlapping request gets what was stored before it.
      text = this.save(screen, combo, tone, made);
    }
    const { content, now } = this.deps;
    const at = now().toISOString();
    return content.transaction(() => {
      const pending = content
        .prepare('select id from proposals where sender_id = ? and combo = ? and tone = ? and text = ?')
        .get(sender.id, combo, tone, text) as { id: string } | undefined;
      // The same proposal keeps its id, so two overlapping requests for the same pictures agree. Its time is
      // refreshed, so the hourly sweep does not drop a proposal she is still replaying.
      if (pending) {
        content.prepare('update proposals set created_at = ? where id = ?').run(at, pending.id);
        return { text, proposalId: pending.id };
      }
      const proposalId = randomUUID();
      content
        .prepare('insert into proposals (id, sender_id, combo, tone, text, created_at) values (?, ?, ?, ?, ?, ?)')
        .run(proposalId, sender.id, combo, tone, text, at);
      // The rowid breaks ties between proposals made in the same instant.
      content
        .prepare(
          `delete from proposals where rowid in (
             select rowid from proposals where sender_id = ?
             order by created_at desc, rowid desc limit -1 offset ?)`,
        )
        .run(sender.id, MAX_PENDING_PER_SENDER);
      return { text, proposalId };
    })();
  }

  /** The text of the pending proposal with this id, when it is this sender's and for these pictures. Never calls the model. */
  heardText(sender: Sender, proposalId: string, combo: string): string | null {
    const row = this.deps.content
      .prepare('select text from proposals where id = ? and sender_id = ? and combo = ?')
      .get(proposalId, sender.id, combo) as { text: string } | undefined;
    return row?.text ?? null;
  }

  clearPending(senderId: string): void {
    this.deps.content.prepare('delete from proposals where sender_id = ?').run(senderId);
  }

  private saved(screen: Screen, combo: string, tone: Tone): string | null {
    const args = [screen.id, combo, screen.lang, tone, TONES[tone].version, this.deps.model];
    const row = this.deps.content
      .prepare(
        `select text from sentences
         where screen_id = ? and combo = ? and lang = ? and tone = ? and tone_version = ? and model = ?`,
      )
      .get(...args) as { text: string } | undefined;
    if (!row) return null;
    this.deps.content
      .prepare(
        `update sentences set last_used_at = ?
         where screen_id = ? and combo = ? and lang = ? and tone = ? and tone_version = ? and model = ?`,
      )
      .run(this.deps.now().toISOString(), ...args);
    return row.text;
  }

  /** Saves the sentence unless one is already saved for the key, and returns the one that is stored. */
  private save(screen: Screen, combo: string, tone: Tone, text: string): string {
    const { content, model, now } = this.deps;
    const key = [screen.id, combo, screen.lang, tone, TONES[tone].version, model] as const;
    return content.transaction(() => {
      content
        .prepare(
          `insert into sentences (screen_id, combo, lang, tone, tone_version, model, text, last_used_at)
           values (?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing`,
        )
        .run(...key, text, now().toISOString());
      const stored = content
        .prepare(
          `select text from sentences
           where screen_id = ? and combo = ? and lang = ? and tone = ? and tone_version = ? and model = ?`,
        )
        .get(...key) as { text: string };
      // The rowid breaks ties between sentences used in the same instant. Read before trimming, so the sentence
      // just stored is never the one dropped.
      content
        .prepare(
          `delete from sentences where rowid in (
             select rowid from sentences where screen_id = ?
             order by last_used_at desc, rowid desc limit -1 offset ?)`,
        )
        .run(screen.id, MAX_SAVED_PER_SCREEN);
      return stored.text;
    })();
  }

  private async generate(lang: Lang, tone: Tone, pictures: string): Promise<string | null> {
    const system = buildSystemPrompt(lang, tone);
    // The second try only happens after a rejected answer; a failed call ends it.
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await this.callModel(system, pictures);
      if (raw === null) return null;
      const text = accept(raw);
      if (text !== null) return text;
      // Empty, too long, or with pictures in it. The answer itself never reaches the log.
      this.log('model answer not usable');
    }
    return null;
  }

  private async callModel(system: string, user: string): Promise<string | null> {
    const { llm } = this.deps;
    if (!llm) return null;
    if (!this.takeFromBudget()) {
      this.log('model call skipped: daily limit reached');
      return null;
    }
    try {
      return await llm.complete(system, user);
    } catch (e) {
      this.log(`model call failed: ${modelFailure(e)}`);
      return null;
    }
  }

  private log(line: string): void {
    (this.deps.log ?? ((l: string) => console.error(l)))(line);
  }

  private takeFromBudget(): boolean {
    if (this.deps.modelCallsPerDay < 1) return false;
    const day = localDay(this.deps.now(), 'UTC');
    // One statement, so the check and the increment cannot be split.
    const res = this.deps.content
      .prepare(
        `insert into counters (scope, id, day, kind, n) values ('instance', '-', ?, 'model', 1)
         on conflict (scope, id, day, kind) do update set n = n + 1 where n < ?`,
      )
      .run(day, this.deps.modelCallsPerDay);
    return res.changes > 0;
  }
}
