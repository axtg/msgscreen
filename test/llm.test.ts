import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openAiCompatible } from '../src/llm.js';

interface Seen { path?: string; auth?: string; body?: unknown }

function listen(handler: Parameters<typeof createServer>[1]): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }));
  });
}

describe('openAiCompatible', () => {
  const last: Seen = {};
  let stub: { server: Server; url: string };
  let slow: { server: Server; url: string };
  let mode: 'ok' | 'error' | 'empty' = 'ok';

  beforeAll(async () => {
    stub = await listen((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        last.path = req.url;
        last.auth = req.headers.authorization;
        last.body = JSON.parse(raw);
        res.setHeader('content-type', 'application/json');
        if (mode === 'error') { res.statusCode = 500; res.end('{}'); return; }
        res.end(JSON.stringify(mode === 'empty' ? { choices: [] } : { choices: [{ message: { content: 'Hallo.' } }] }));
      });
    });
    slow = await listen(() => {}); // never answers
  });
  afterAll(async () => {
    slow.server.closeAllConnections();
    stub.server.closeAllConnections();
    await Promise.all([stub, slow].map((s) => new Promise((r) => s.server.close(r))));
  });

  it('posts to /chat/completions with the key and model', async () => {
    const text = await openAiCompatible({ baseUrl: stub.url + '/v1', apiKey: 'k', model: 'm' }).complete('sys', 'usr');
    expect(text).toBe('Hallo.');
    expect(last).toMatchObject({ path: '/v1/chat/completions', auth: 'Bearer k', body: { model: 'm', max_tokens: 80 } });
  });
  it('does not double a trailing slash', async () => {
    await openAiCompatible({ baseUrl: stub.url + '/v1/', apiKey: 'k', model: 'm' }).complete('s', 'u');
    expect(last.path).toBe('/v1/chat/completions');
  });
  it('rejects on a non-2xx status and on a missing answer', async () => {
    const llm = openAiCompatible({ baseUrl: stub.url, apiKey: 'k', model: 'm' });
    mode = 'error';
    await expect(llm.complete('s', 'u')).rejects.toThrow();
    mode = 'empty';
    await expect(llm.complete('s', 'u')).rejects.toThrow();
    mode = 'ok';
  });
  it('rejects when the provider is silent past the timeout', async () => {
    await expect(openAiCompatible({ baseUrl: slow.url, apiKey: 'k', model: 'm', timeoutMs: 50 }).complete('s', 'u')).rejects.toThrow();
  });
});
