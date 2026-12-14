import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabases } from '../src/db.js';
import { Tokens } from '../src/tokens.js';

describe('Tokens', () => {
  let dir: string;
  let dbs: ReturnType<typeof openDatabases>;
  let settings: ReturnType<typeof openDatabases>['settings'];
  let tokens: Tokens;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'msgscreen-'));
    dbs = openDatabases(dir);
    settings = dbs.settings;
    tokens = new Tokens(settings, 'x'.repeat(32));
  });
  afterEach(() => {
    dbs.close();
    rmSync(dir, { recursive: true, force: true });
  });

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
  it('reveals the most recently inserted token, whatever its time says', () => {
    const first = tokens.issue('send', 'sender-1');
    const second = tokens.issue('send', 'sender-1');
    // A clock that stepped back between the two must not bring the old link back.
    settings.prepare('update tokens set created_at = ? where hash != (select hash from tokens where rowid = 1)').run('2000-01-01T00:00:00.000Z');
    expect(tokens.reveal('send', 'sender-1')).toBe(second);
    expect(tokens.reveal('send', 'sender-1')).not.toBe(first);
  });
  it('reveals the most recently issued token', () => {
    tokens.issue('send', 'sender-1');
    const second = tokens.issue('send', 'sender-1');
    expect(tokens.reveal('send', 'sender-1')).toBe(second);
  });
});
