import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, type AppBundle } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDatabases } from '../src/db.js';
import type { Publisher } from '../src/publish.js';
import { Tokens } from '../src/tokens.js';

let bundle: AppBundle;
let webDir: string;

beforeAll(() => {
  // A stub web directory, so the tests do not need a built page.
  webDir = mkdtempSync(join(tmpdir(), 'msgscreen-web-'));
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>stub</title>');
  mkdirSync(join(webDir, 'assets'));
  writeFileSync(join(webDir, 'assets', 'index-abc123.js'), 'console.log(1)');
  bundle = createApp(loadConfig({ APP_SECRET: 'x'.repeat(32), WEB_DIR: webDir, DATA_DIR: mkdtempSync(join(tmpdir(), 'msgscreen-data-')) }));
});

describe('app', () => {
  it('puts no-store, no-referrer and the CSP on a 404 and on an /api/ answer', async () => {
    for (const path of ['/missing.png', '/api/nope', '/api/send/state', '/api/screen']) {
      const res = await bundle.app.request(path);
      expect([401, 404]).toContain(res.status);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('content-security-policy')).toMatch(/(^|;\s*)default-src 'none'/);
    }
  });
  it('answers a route that throws with one JSON error and the usual headers, and logs no content', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'msgscreen-data-'));
    const dbs = openDatabases(dataDir);
    const config = loadConfig({ APP_SECRET: 'x'.repeat(32), WEB_DIR: webDir, DATA_DIR: dataDir });
    const tokens = new Tokens(dbs.settings, config.appSecret);
    const publisher = {
      current: () => {
        throw new Error('secret Ik denk aan je');
      },
    } as unknown as Publisher;
    const broken = createApp(config, { settings: dbs.settings, content: dbs.content, tokens, publisher });
    const at = '2026-01-01T00:00:00.000Z';
    dbs.settings.prepare('insert into hubs (id, created_at) values (?, ?)').run('hub-1', at);
    dbs.settings
      .prepare('insert into screens (id, hub_id, name, lang, tz, lifetime, when_empty, max_messages, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('screen-1', 'hub-1', 'office', 'nl', 'UTC', 'next_day', 'quiet', null, at);
    dbs.settings
      .prepare('insert into senders (id, screen_id, name, icon, input, board, default_tone, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('sender-1', 'screen-1', 'child', 'x', 'emoji', 'messages-v1', 'warm', at);
    const token = tokens.issue('send', 'sender-1');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await broken.app.request('/api/send/state', { headers: { authorization: `Bearer ${token}` } });
      expect(res.status).toBe(500);
      expect(res.headers.get('content-type')).toMatch(/application\/json/);
      expect(await res.json()).toEqual({ error: 'internal' });
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]).toHaveLength(1);
      expect(String(log.mock.calls[0])).not.toMatch(/secret|Ik denk|Bearer|\n/);
    } finally {
      log.mockRestore();
      dbs.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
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
  it('caches hashed assets as immutable and keeps the shell at no-store', async () => {
    const asset = await bundle.app.request('/assets/index-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(asset.headers.get('referrer-policy')).toBe('no-referrer');
    expect((await bundle.app.request('/s')).headers.get('cache-control')).toBe('no-store');
    expect((await bundle.app.request('/assets/missing.js')).headers.get('cache-control')).toBe('no-store');
    for (const path of ['/assets/nope', '/assets/']) {
      const res = await bundle.app.request(path);
      expect(res.headers.get('content-type')).toMatch(/text\/html/);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });
});
