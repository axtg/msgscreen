// E2E server: a fresh data dir, a stub language model, one screen and one emoji sender, on http://localhost:3200.
// It builds nothing: `npm run test:e2e` builds the web page first.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from '../../src/app.js';
import { runCli } from '../../src/cli.js';
import { loadConfig } from '../../src/config.js';
import { E2E, type E2eLinks } from './env.js';

const DEFAULT_ANSWER = 'Ik denk aan je.';
// Each queued answer is used once, in order, before falling back to the default.
const queued: string[] = [];

async function body(req: IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text;
}

await rm(E2E.root, { recursive: true, force: true });
await mkdir(E2E.root, { recursive: true });

// Set once the app exists; the stub's reset needs its content database.
let reset: () => void = () => {};

const stub = createServer((req, res) => {
  void (async () => {
    const raw = await body(req);
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const content = queued.length > 0 ? queued.shift()! : DEFAULT_ANSWER;
      return json(200, { choices: [{ message: { role: 'assistant', content } }] });
    }
    if (req.method === 'POST' && req.url === '/next') {
      const { answers } = JSON.parse(raw) as { answers: string[] };
      queued.push(...answers);
      return json(200, { queued: queued.length });
    }
    // Test-only: every spec test starts with no live message, so the page opens on composing.
    if (req.method === 'POST' && req.url === '/reset') {
      queued.length = 0;
      reset();
      return json(200, { ok: true });
    }
    json(404, { error: 'not_found' });
  })();
});
await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
const stubModelUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;

const env = {
  DATA_DIR: join(E2E.root, 'data'),
  BASE_URL: E2E.base,
  APP_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123456789',
  PORT: String(E2E.port),
  HOST: '127.0.0.1',
  LLM_BASE_URL: `${stubModelUrl}/v1`,
  LLM_API_KEY: 'e2e',
  LLM_MODEL: 'stub',
};

function cli(args: string[]): string {
  let out = '';
  let err = '';
  const code = runCli(args, env, { out: (s) => void (out += s), err: (s) => void (err += s) });
  if (code !== 0) throw new Error(`cli ${args[0]} failed: ${err}`);
  return out;
}

const screenOut = cli(['screen:create', '--name', 'office', '--lang', 'nl', '--tz', 'Europe/Amsterdam']);
const screenId = /^screen (\S+)$/m.exec(screenOut)![1]!;
const readKey = /^key (\S+)$/m.exec(screenOut)![1]!;
const sendLink = cli(['sender:create', '--screen', screenId, '--name', 'child', '--icon', '\u{1F984}', '--input', 'emoji']).trim();

const config = loadConfig(env);
const bundle = createApp(config);
reset = () => {
  bundle.content.prepare('delete from messages').run();
  bundle.content.prepare('delete from proposals').run();
};

const links: E2eLinks = { sendLink, readKey, stubModelUrl };
await writeFile(E2E.linksFile, JSON.stringify(links));

serve({ fetch: bundle.app.fetch, port: E2E.port, hostname: '127.0.0.1' }, () => {
  console.log(`e2e server on ${E2E.base}, stub model on ${stubModelUrl}`);
});
