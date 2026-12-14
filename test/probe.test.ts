import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppBundle } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { readToken, wellFormedToken } from '../web/src/token.js';

let bundle: AppBundle;

beforeAll(() => {
  const webDir = mkdtempSync(join(tmpdir(), 'msgscreen-web-'));
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>stub</title>');
  bundle = createApp(loadConfig({ APP_SECRET: 'x'.repeat(32), WEB_DIR: webDir, DATA_DIR: mkdtempSync(join(tmpdir(), 'msgscreen-data-')) }));
});

describe('wellFormedToken', () => {
  it('accepts only 43 base64url characters', () => {
    expect(wellFormedToken('A'.repeat(43))).toBe(true);
    expect(wellFormedToken('a-_9'.repeat(10) + 'abc')).toBe(true);
    for (const bad of [null, '', 'A'.repeat(42), 'A'.repeat(44), 'A'.repeat(42) + '!', 'A'.repeat(42) + '%']) {
      expect(wellFormedToken(bad)).toBe(false);
    }
  });
});

describe('probe', () => {
  it('reads the token from the fragment first, then from the path', () => {
    expect(readToken({ hash: '#abc', pathname: '/s' } as Location)).toBe('abc');
    expect(readToken({ hash: '', pathname: '/s/def' } as Location)).toBe('def');
    expect(readToken({ hash: '', pathname: '/probe/p/ghi' } as Location)).toBe('ghi');
    expect(readToken({ hash: '', pathname: '/s' } as Location)).toBeNull();
  });
  it('returns the token raw, so a malformed % sequence cannot throw', () => {
    expect(readToken({ hash: '#a%zz', pathname: '/s' } as Location)).toBe('a%zz');
    expect(readToken({ hash: '', pathname: '/s/a%zz' } as Location)).toBe('a%zz');
  });
  it('serves a per-name manifest for the path variant', async () => {
    const res = await bundle.app.request('/probe/p/unicorn/manifest.webmanifest');
    expect(res.headers.get('content-type')).toMatch(/^application\/manifest\+json/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ name: 'unicorn', start_url: '/probe/p/unicorn',
      display: 'standalone',
      icons: [{ src: '/probe/p/unicorn/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    });
  });
  it('serves an svg icon per name and 404s invalid names', async () => {
    const res = await bundle.app.request('/probe/p/unicorn/icon.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^image\/svg\+xml/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toContain('\u{1F984}');
    expect((await bundle.app.request('/probe/p/other/icon.svg')).status).toBe(200);
    expect((await bundle.app.request('/probe/p/Bad_Name/icon.svg')).status).toBe(404);
  });
  it('serves the shell for the path variant and 404s names outside [a-z0-9-]{1,32}', async () => {
    expect((await bundle.app.request('/probe/p/unicorn')).headers.get('content-type')).toMatch(/text\/html/);
    expect((await bundle.app.request('/probe/p/Bad_Name/manifest.webmanifest')).status).toBe(404);
    expect((await bundle.app.request(`/probe/p/${'a'.repeat(33)}/manifest.webmanifest`)).status).toBe(404);
    expect((await bundle.app.request('/probe/p/Bad_Name')).status).toBe(404);
  });
});
