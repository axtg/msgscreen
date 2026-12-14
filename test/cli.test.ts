import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type AppBundle } from '../src/app.js';
import { runCli } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { openDatabases } from '../src/db.js';
import { Tokens } from '../src/tokens.js';

const SECRET = 'cli-secret-cli-secret-cli-secret-0123456789';

let dir: string;
let env: Record<string, string>;
let dbs: ReturnType<typeof openDatabases>;
let settings: Database.Database;
let tokens: Tokens;

function run(argv: string[], extra: Record<string, string> = {}) {
  let stdout = '';
  let stderr = '';
  const status = runCli(argv, { ...env, ...extra }, { out: (s) => (stdout += s), err: (s) => (stderr += s) });
  return { status, stdout, stderr };
}
const create = () => run(['screen:create', '--name', 'office', '--lang', 'nl', '--tz', 'Europe/Amsterdam']);
const idOf = (stdout: string) => /screen (\S+)/.exec(stdout)![1]!;
const senderIds = () => (settings.prepare('select id from senders order by rowid').all() as { id: string }[]).map((r) => r.id);
const tokenOf = (link: string) => link.slice(link.indexOf('#') + 1).trim();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'msgscreen-cli-'));
  env = { DATA_DIR: dir, APP_SECRET: SECRET, BASE_URL: 'http://localhost:3000' };
  dbs = openDatabases(dir);
  settings = dbs.settings;
  tokens = new Tokens(settings, SECRET);
});
afterEach(() => {
  dbs.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('command line', () => {
  it('creates a screen and a sender whose tokens work', () => {
    const s = create();
    const screenId = /screen (\S+)/.exec(s.stdout)![1]!;
    const key = /key (\S+)/.exec(s.stdout)![1]!;
    const link = run(['sender:create', '--screen', screenId, '--name', 'child', '--icon', '🦄', '--input', 'emoji']).stdout;
    expect(link).toMatch(/^http:\/\/localhost:3000\/s#[A-Za-z0-9_-]{43}\n$/);
    expect(tokens.resolve(key)).toEqual({ kind: 'read', targetId: screenId });
    expect(tokens.resolve(link.slice(link.indexOf('#') + 1).trim())).not.toBeNull();
  });

  it('prints exactly two lines for a screen', () => {
    const s = create();
    expect(s.status).toBe(0);
    expect(s.stdout).toMatch(/^screen \S+\nkey [A-Za-z0-9_-]{43}\n$/);
    expect(s.stderr).toBe('');
  });

  it('defaults to next_day and quiet', () => {
    create();
    expect(settings.prepare('select lifetime, when_empty from screens').get()).toEqual({ lifetime: 'next_day', when_empty: 'quiet' });
  });

  it('stores no message limit for a new screen', () => {
    create();
    expect(settings.prepare('select max_messages from screens').get()).toEqual({ max_messages: null });
  });

  it('exits 1 on an unknown time zone', () => {
    const r = run(['screen:create', '--name', 'x', '--lang', 'nl', '--tz', 'Mars/Phobos']);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr.trim().split('\n')).toHaveLength(1);
  });

  it('lists without content', () => {
    const id = idOf(create().stdout);
    dbs.content
      .prepare("insert into messages (id, screen_id, sender_id, client_id, state, keys, emoji, text, created_at, show_from, expires_at) values ('m', ?, 's', 'c', 'ready', '', '', 'Ik denk aan jou', 'x', 'x', 'x')")
      .run(id);
    const out = run(['screen:list']).stdout;
    expect(out).toContain(id);
    expect(out).not.toMatch(/Ik denk/);
  });

  it('lists name, sender count and last poll, and under it each sender', () => {
    const id = idOf(create().stdout);
    run(['sender:create', '--screen', id, '--name', 'child', '--icon', '🦄', '--input', 'emoji']);
    const sender = senderIds()[0]!;
    expect(run(['screen:list']).stdout).toBe(`${id}\toffice\t1\tnever\n  ${sender}\tchild\temoji\n`);
    dbs.content.prepare("insert into screen_state (screen_id, last_polled_at) values (?, '2026-12-14T08:00:00.000Z')").run(id);
    expect(run(['screen:list']).stdout).toBe(`${id}\toffice\t1\t2026-12-14T08:00:00.000Z\n  ${sender}\tchild\temoji\n`);
  });

  it('prints nothing for an empty list', () => {
    expect(run(['screen:list'])).toEqual({ status: 0, stdout: '', stderr: '' });
  });

  it('sets only the given options', () => {
    const id = idOf(create().stdout);
    expect(run(['screen:set', '--screen', id, '--when-empty', 'skip']).status).toBe(0);
    expect(settings.prepare('select lifetime, when_empty from screens').get()).toEqual({ lifetime: 'next_day', when_empty: 'skip' });
    expect(run(['screen:set', '--screen', id, '--lifetime', 'day']).status).toBe(0);
    expect(settings.prepare('select lifetime, when_empty from screens').get()).toEqual({ lifetime: 'day', when_empty: 'skip' });
  });

  it.each([
    ['screen:set without an option', (id: string) => ['screen:set', '--screen', id]],
    ['screen:set on an unknown screen', () => ['screen:set', '--screen', 'nope', '--lifetime', 'day']],
    ['screen:set with a bad lifetime', (id: string) => ['screen:set', '--screen', id, '--lifetime', 'week']],
    ['sender:create on an unknown screen', () => ['sender:create', '--screen', 'nope', '--name', 'c', '--icon', '🦄', '--input', 'emoji']],
    ['sender:create with another input', (id: string) => ['sender:create', '--screen', id, '--name', 'c', '--icon', '🦄', '--input', 'words']],
    ['sender:create with text as icon', (id: string) => ['sender:create', '--screen', id, '--name', 'c', '--icon', 'a', '--input', 'emoji']],
    ['sender:create with two emoji', (id: string) => ['sender:create', '--screen', id, '--name', 'c', '--icon', '🦄🦄', '--input', 'emoji']],
    ['sender:create without a name', (id: string) => ['sender:create', '--screen', id, '--icon', '🦄', '--input', 'emoji']],
    ['an unknown command', () => ['screen:explode']],
    ['sender:remove on an unknown sender', () => ['sender:remove', '--sender', 'nope']],
    ['sender:remove without a sender', () => ['sender:remove']],
    ['screen:clear on an unknown screen', () => ['screen:clear', '--screen', 'nope']],
    ['screen:clear without a screen', () => ['screen:clear']],
    ['no command', () => []],
    ['an unknown option', () => ['screen:list', '--bogus']],
    ['a bad language', () => ['screen:create', '--name', 'x', '--lang', 'fr', '--tz', 'UTC']],
    ['a missing time zone', () => ['screen:create', '--name', 'x', '--lang', 'nl']],
    ['a blank name', () => ['screen:create', '--name', '  ', '--lang', 'nl', '--tz', 'UTC']],
    ['a name over 40 characters', () => ['screen:create', '--name', 'x'.repeat(41), '--lang', 'nl', '--tz', 'UTC']],
    ['a bad lifetime on create', () => ['screen:create', '--name', 'x', '--lang', 'nl', '--tz', 'UTC', '--lifetime', 'week']],
  ])('exits 1 with one stderr line for %s', (_label, argv) => {
    const id = idOf(create().stdout);
    const r = run(argv(id));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/^[^\n]+\n$/);
  });

  it('exits 1 with one line when the configuration is wrong', () => {
    const r = run(['screen:list'], { APP_SECRET: 'short' });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/^[^\n]+\n$/);
  });

  it('stores trimmed names and leaves the screen unchanged by a failed sender', () => {
    const id = idOf(run(['screen:create', '--name', '  office  ', '--lang', 'en', '--tz', 'UTC']).stdout);
    expect(settings.prepare('select name from screens where id = ?').get(id)).toEqual({ name: 'office' });
    run(['sender:create', '--screen', id, '--name', 'c', '--icon', 'a', '--input', 'emoji']);
    expect(settings.prepare('select count(*) as n from senders').get()).toEqual({ n: 0 });
  });

  it('stores board and tone for a sender', () => {
    const id = idOf(create().stdout);
    run(['sender:create', '--screen', id, '--name', 'child', '--icon', '🦄', '--input', 'emoji']);
    expect(settings.prepare('select board, default_tone, input, icon from senders').get()).toEqual({ board: 'messages-v1', default_tone: 'warm', input: 'emoji', icon: '🦄' });
  });
});

describe('stopping a leaked link', () => {
  let webDir: string;
  let bundle: AppBundle;
  let screenId: string;
  let readKey: string;

  beforeEach(() => {
    webDir = mkdtempSync(join(tmpdir(), 'msgscreen-web-'));
    writeFileSync(join(webDir, 'index.html'), '');
    bundle = createApp(loadConfig({ ...env, WEB_DIR: webDir }), { settings: dbs.settings, content: dbs.content });
    const out = create().stdout;
    screenId = idOf(out);
    readKey = /key (\S+)/.exec(out)![1]!;
  });
  afterEach(() => {
    bundle.close();
    rmSync(webDir, { recursive: true, force: true });
  });

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const addSender = (name: string) => tokenOf(run(['sender:create', '--screen', screenId, '--name', name, '--icon', '🦄', '--input', 'emoji']).stdout);
  const publish = (token: string, clientId: string) =>
    bundle.app.request('/api/send/publish', {
      method: 'POST',
      headers: { ...bearer(token), 'content-type': 'application/json' },
      body: JSON.stringify({ clientId, keys: ['heart'] }),
    });
  const screenFrom = async () =>
    ((await (await bundle.app.request('/api/screen', { headers: bearer(readKey) })).json()) as { messages: { from: string }[] }).messages.map((m) => m.from);

  it('sender:remove deletes the sender, its tokens, its message and its pending proposal', async () => {
    const child = addSender('child');
    const adult = addSender('adult');
    const [childId] = senderIds();
    expect((await publish(child, 'client-0001')).status).toBe(200);
    expect((await publish(adult, 'client-0002')).status).toBe(200);
    const pend = dbs.content.prepare("insert into proposals (sender_id, id, combo, tone, text, created_at) values (?, ?, 'heart', 'warm', 'Hoi.', 'x')");
    pend.run(childId, 'p1');
    pend.run(childId, 'p2');
    expect(await screenFrom()).toEqual(['adult', 'child']);

    expect(run(['sender:remove', '--sender', childId!])).toEqual({ status: 0, stdout: '', stderr: '' });

    expect((await bundle.app.request('/api/send/state', { headers: bearer(child) })).status).toBe(401);
    expect(tokens.resolve(child)).toBeNull();
    expect(await screenFrom()).toEqual(['adult']);
    expect(dbs.content.prepare('select count(*) n from proposals').get()).toEqual({ n: 0 });
    expect(settings.prepare('select count(*) n from senders').get()).toEqual({ n: 1 });
    expect((await bundle.app.request('/api/send/state', { headers: bearer(adult) })).status).toBe(200);
    expect(run(['sender:remove', '--sender', childId!]).status).toBe(1);
  });

  it('screen:clear deletes every message of that screen and nothing else', async () => {
    const child = addSender('child');
    const otherScreen = idOf(run(['screen:create', '--name', 'kitchen', '--lang', 'en', '--tz', 'UTC']).stdout);
    const other = tokenOf(run(['sender:create', '--screen', otherScreen, '--name', 'adult', '--icon', '🦄', '--input', 'emoji']).stdout);
    await publish(child, 'client-0003');
    await publish(other, 'client-0004');
    expect(run(['screen:clear', '--screen', screenId])).toEqual({ status: 0, stdout: '', stderr: '' });
    expect(await screenFrom()).toEqual([]);
    expect(dbs.content.prepare('select screen_id from messages').all()).toEqual([{ screen_id: otherScreen }]);
    expect((await bundle.app.request('/api/send/state', { headers: bearer(child) })).status).toBe(200);
  });
});
