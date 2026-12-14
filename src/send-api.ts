import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { BOARDS, resolveKeys } from './boards.js';
import { getScreen, getSender, type Database, type Screen, type Sender } from './db.js';
import type { Publisher } from './publish.js';
import type { Sentences } from './sentences.js';
import type { Tokens } from './tokens.js';

// Unknown fields are dropped by zod's default object parsing, so text from the page can never reach a message.
const proposeBody = z.object({ keys: z.array(z.string().max(64)).max(50) });
const publishBody = z.object({
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  keys: z.array(z.string().max(64)).max(50),
  // The proposal id the page spoke to the end (a UUID from propose).
  heard: z
    .string()
    .max(64)
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    .optional(),
});

type Env = { Variables: { sender: Sender; screen: Screen } };

export function sendApi(deps: { settings: Database; tokens: Tokens; sentences: Sentences; publisher: Publisher }): Hono<Env> {
  const api = new Hono<Env>();
  const unauthorized = (c: Context) => c.json({ error: 'unauthorized' }, 401);

  // Every failure gives the same answer, so nothing says which step failed.
  api.use('*', async (c, next) => {
    const m = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '');
    const found = m ? deps.tokens.resolve(m[1]!) : null;
    if (found?.kind !== 'send') return unauthorized(c);
    const sender = getSender(deps.settings, found.targetId);
    const screen = sender ? getScreen(deps.settings, sender.screenId) : null;
    if (!sender || !screen) return unauthorized(c);
    c.set('sender', sender);
    c.set('screen', screen);
    await next();
  });

  const limit = bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: 'too_large' }, 413) });

  async function parse<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | null> {
    let json: unknown;
    try {
      json = await c.req.json();
    } catch {
      return null;
    }
    const r = schema.safeParse(json);
    return r.success ? r.data : null;
  }

  api.get('/state', (c) => {
    const sender = c.get('sender');
    const screen = c.get('screen');
    const board = BOARDS[sender.board];
    if (!board) return c.json({ error: 'not_found' }, 404);
    return c.json({
      sender: { name: sender.name, icon: sender.icon, input: sender.input },
      screen: { name: screen.name, lang: screen.lang },
      board,
      sendsLeft: null,
      current: deps.publisher.current(sender.id),
    });
  });

  api.post('/propose', limit, async (c) => {
    const body = await parse(c, proposeBody);
    const board = BOARDS[c.get('sender').board];
    const keys = body && board ? resolveKeys(board, body.keys) : null;
    if (!keys) return c.json({ error: 'invalid_keys' }, 400);
    const proposal = await deps.sentences.propose(c.get('screen'), c.get('sender'), keys);
    return c.json(proposal ? { text: proposal.text, proposalId: proposal.proposalId } : { text: null });
  });

  api.post('/publish', limit, async (c) => {
    const body = await parse(c, publishBody);
    if (!body) return c.json({ error: 'invalid_request' }, 400);
    const r = deps.publisher.publishEmoji(c.get('sender'), c.get('screen'), body.clientId, body.keys, body.heard);
    return 'error' in r ? c.json(r, 400) : c.json(r);
  });

  return api;
}
