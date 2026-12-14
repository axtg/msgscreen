import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabases } from '../src/db.js';

describe('openDatabases', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'msgscreen-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('creates the directory and both files private, in WAL mode, with all tables', () => {
    const data = join(dir, 'nested', 'data');
    const dbs = openDatabases(data);
    try {
      expect(statSync(data).mode & 0o777).toBe(0o700);
      for (const f of ['settings.sqlite', 'content.sqlite']) expect(statSync(join(data, f)).mode & 0o777).toBe(0o600);
      expect(dbs.settings.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(dbs.content.pragma('journal_mode', { simple: true })).toBe('wal');
      // Deleted messages are overwritten, not left in free pages.
      expect(dbs.content.pragma('secure_delete', { simple: true })).toBe(1);
      const names = (db: typeof dbs.settings) =>
        db.prepare("select name from sqlite_master where type = 'table'").all().map((r) => (r as { name: string }).name);
      expect(names(dbs.settings)).toEqual(expect.arrayContaining(['hubs', 'screens', 'senders', 'tokens']));
      expect(names(dbs.content)).toEqual(
        expect.arrayContaining(['messages', 'proposals', 'sentences', 'counters', 'screen_state']),
      );
    } finally {
      dbs.close();
    }
  });
  it('recreates a proposals table from an older build that has no id column', () => {
    const old = new Database(join(dir, 'content.sqlite'));
    old.exec('create table proposals (sender_id text primary key, combo text not null, tone text not null, text text not null, created_at text not null)');
    old.prepare("insert into proposals values ('s', 'heart', 'warm', 'Hoi.', 'x')").run();
    old.close();
    const dbs = openDatabases(dir);
    try {
      const cols = dbs.content.prepare('select name from pragma_table_info(?)').all('proposals').map((r) => (r as { name: string }).name);
      expect(cols).toContain('id');
      expect(dbs.content.prepare('select count(*) n from proposals').get()).toEqual({ n: 0 });
    } finally {
      dbs.close();
    }
  });
  it('recreates a proposals table keyed by sender from the earlier build of this slice', () => {
    const old = new Database(join(dir, 'content.sqlite'));
    old.exec('create table proposals (sender_id text primary key, id text not null, combo text not null, tone text not null, text text not null, created_at text not null)');
    old.prepare("insert into proposals values ('s', 'p', 'heart', 'warm', 'Hoi.', 'x')").run();
    old.close();
    const dbs = openDatabases(dir);
    try {
      const pk = dbs.content.prepare('select name from pragma_table_info(?) where pk = 1').all('proposals');
      expect(pk).toEqual([{ name: 'id' }]);
      expect(dbs.content.prepare('select count(*) n from proposals').get()).toEqual({ n: 0 });
      const idx = dbs.content.prepare("select name from sqlite_master where type = 'index' and tbl_name = 'proposals' and sql is not null").all();
      expect(idx).toEqual([{ name: 'proposals_sender' }]);
    } finally {
      dbs.close();
    }
  });
  it('can be opened twice on the same directory', () => {
    openDatabases(dir).close();
    openDatabases(dir).close();
  });
});
