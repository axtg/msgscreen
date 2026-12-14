import { Hono, type Context } from 'hono';
import { getScreen, getSender, type Database } from './db.js';
import { labels } from './i18n.js';
import type { Tokens } from './tokens.js';
import { whenLabel } from './time.js';

interface Row {
  id: string;
  sender_id: string;
  emoji: string;
  text: string | null;
  created_at: string;
}

/** The answer text and the ids of the messages in it, or null when the screen does not exist. */
function compose(deps: { settings: Database; content: Database }, screenId: string, now: Date): { text: string; ids: string[] } | null {
  const screen = getScreen(deps.settings, screenId);
  if (!screen) return null;
  const at = now.toISOString();
  const rows = deps.content
    .prepare(
      `select id, sender_id, emoji, text, created_at from messages
       where screen_id = ? and state = 'live' and expires_at > ? and show_from <= ?
       order by created_at desc, id desc`,
    )
    .all(screenId, at, at) as Row[];

  const ids: string[] = [];
  const messages: { emoji: string; text: string; from: string; when: string }[] = [];
  for (const r of rows) {
    const sender = getSender(deps.settings, r.sender_id);
    if (!sender) continue; // the sender was removed
    ids.push(r.id);
    messages.push({
      emoji: r.emoji,
      text: r.text ?? '',
      from: sender.name,
      when: whenLabel(new Date(r.created_at), now, screen.tz, screen.lang),
    });
  }

  const l = labels(screen.lang);
  // Keys are written in the documented order; nothing here may vary between identical polls.
  const answer =
    messages.length === 0 && screen.whenEmpty === 'skip'
      ? { v: 1, lang: screen.lang, header: null, messages, labels: { empty: l.empty, also_from: l.alsoFrom }, TRMNL_SKIP_DISPLAY: true }
      : { v: 1, lang: screen.lang, header: null, messages, labels: { empty: l.empty, also_from: l.alsoFrom } };
  return { text: JSON.stringify(answer), ids };
}

export function buildAnswer(deps: { settings: Database; content: Database }, screenId: string, now: Date): string {
  const r = compose(deps, screenId, now);
  if (!r) throw new Error('unknown screen');
  return r.text;
}

export function screenApi(deps: { settings: Database; content: Database; tokens: Tokens; clock: () => Date }): Hono {
  const api = new Hono();
  const unauthorized = (c: Context) => c.json({ error: 'unauthorized' }, 401);

  api.get('/', (c) => {
    const m = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '');
    const found = m ? deps.tokens.resolve(m[1]!) : null;
    if (found?.kind !== 'read') return unauthorized(c);
    const now = deps.clock();
    const r = compose(deps, found.targetId, now);
    if (!r) return unauthorized(c);

    // Bookkeeping after the answer is built; neither write is part of the answer, so the next poll's bytes are unchanged.
    // Only a real poll (GET, which Hono also runs for HEAD) marks messages collected. A failure here never costs the
    // screen its answer.
    if (c.req.method === 'GET') {
      const at = now.toISOString();
      try {
        deps.content.transaction(() => {
          const mark = deps.content.prepare('update messages set collected_at = ? where id = ? and collected_at is null');
          for (const id of r.ids) mark.run(at, id);
          deps.content
            .prepare('insert into screen_state (screen_id, last_polled_at) values (?, ?) on conflict (screen_id) do update set last_polled_at = excluded.last_polled_at')
            .run(found.targetId, at);
        })();
      } catch {
        console.error('screen poll bookkeeping failed');
      }
    }
    return c.body(r.text, 200, { 'content-type': 'application/json' });
  });

  return api;
}

/** Deletes messages past their end and proposals older than an hour. */
export function sweepOnce(content: Database, now: () => Date): void {
  const at = now();
  const hourAgo = new Date(at.getTime() - 3_600_000).toISOString();
  content.transaction(() => {
    content.prepare('delete from messages where expires_at <= ?').run(at.toISOString());
    content.prepare('delete from proposals where created_at < ?').run(hourAgo);
  })();
}

export function startSweeper(content: Database, now: () => Date, everyMs = 5 * 60_000): { stop(): void } {
  const timer = setInterval(() => {
    try {
      sweepOnce(content, now);
    } catch {
      // No content in the log line; the next tick tries again.
      console.error('sweep failed');
    }
  }, everyMs);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
