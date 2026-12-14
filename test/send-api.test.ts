import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type AppBundle } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDatabases, type Database } from '../src/db.js';
import { Publisher } from '../src/publish.js';
import { Sentences } from '../src/sentences.js';
import { Tokens } from '../src/tokens.js';
import { fakeLlm } from './helpers.js';

describe('send API', () => {
  let dir: string;
  let dbs: ReturnType<typeof openDatabases>;
  let content: Database;
  let bundle: AppBundle;
  let fake: ReturnType<typeof fakeLlm>;
  let sendToken: string;
  let readKey: string;
  let t: number;
  const clock = { set: (iso: string) => void (t = Date.parse(iso)), now: () => new Date(t) };

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const raw = (path: string, body: string) =>
    bundle.app.request(path, { method: 'POST', headers: { ...bearer(sendToken), 'content-type': 'application/json' }, body });
  const post = async (path: string, body: unknown) => (await raw(path, JSON.stringify(body))).json();
  const get = async (path: string) => (await bundle.app.request(path, { headers: bearer(sendToken) })).json() as Promise<any>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'msgscreen-'));
    const webDir = dir;
    dbs = openDatabases(join(dir, 'data'));
    content = dbs.content;
    writeFileSync(join(dir, 'index.html'), '');
    const config = loadConfig({ APP_SECRET: 'x'.repeat(32), WEB_DIR: webDir, DATA_DIR: join(dir, 'data') });
    fake = fakeLlm();
    t = Date.UTC(2026, 0, 5, 12);
    const sentences = new Sentences({ content, llm: fake.llm, model: 'm1', modelCallsPerDay: 100, now: clock.now });
    const tokens = new Tokens(dbs.settings, config.appSecret);
    const publisher = new Publisher({ settings: dbs.settings, content, sentences, now: clock.now });
    bundle = createApp(config, { clock: clock.now, settings: dbs.settings, content, tokens, sentences, publisher });
    const at = '2026-01-01T00:00:00.000Z';
    dbs.settings.prepare('insert into hubs (id, created_at) values (?, ?)').run('hub-1', at);
    dbs.settings
      .prepare('insert into screens (id, hub_id, name, lang, tz, lifetime, when_empty, max_messages, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('screen-1', 'hub-1', 'office', 'nl', 'UTC', 'next_day', '', 3, at);
    dbs.settings
      .prepare('insert into senders (id, screen_id, name, icon, input, board, default_tone, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('sender-1', 'screen-1', 'child', 'x', 'emoji', 'messages-v1', 'warm', at);
    sendToken = tokens.issue('send', 'sender-1');
    readKey = tokens.issue('read', 'screen-1');
  });
  afterEach(() => { bundle.close(); dbs.close(); rmSync(dir, { recursive: true, force: true }); });

  it('refuses a missing, unknown or read token', async () => {
    for (const h of [{}, bearer('nope'), bearer(readKey)]) {
      const res = await bundle.app.request('/api/send/state', { headers: h });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
  });
  it('gives the same 401 for an unknown well-formed token, a deleted sender and a deleted screen', async () => {
    const answers: [number, unknown][] = [];
    const check = async (token: string) => {
      const res = await bundle.app.request('/api/send/state', { headers: bearer(token) });
      answers.push([res.status, await res.json()]);
    };
    await check('A'.repeat(43));
    // The sender's screen deleted while the sender row stays (foreign keys off on this test connection only).
    dbs.settings.pragma('foreign_keys = OFF');
    dbs.settings.prepare("delete from screens where id = 'screen-1'").run();
    await check(sendToken);
    dbs.settings.prepare("delete from senders where id = 'sender-1'").run();
    dbs.settings.pragma('foreign_keys = ON');
    await check(sendToken);
    expect(answers).toEqual(Array(3).fill([401, { error: 'unauthorized' }]));
  });
  it('does not show one sender another sender\'s message', async () => {
    dbs.settings
      .prepare('insert into senders (id, screen_id, name, icon, input, board, default_tone, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('sender-2', 'screen-1', 'adult', 'x', 'emoji', 'messages-v1', 'warm', '2026-01-01T00:00:00.000Z');
    const other = bundle.tokens.issue('send', 'sender-2');
    await post('/api/send/publish', { clientId: 'client-0010', keys: ['heart'] });
    expect((await get('/api/send/state')).current).not.toBeNull();
    const res = await bundle.app.request('/api/send/state', { headers: bearer(other) });
    expect(await res.json()).toMatchObject({ sender: { name: 'adult' }, current: null });
  });
  it('gives the board and no current message at first', async () => {
    const body = await get('/api/send/state');
    expect(body).toMatchObject({ sender: { name: 'child', input: 'emoji' }, screen: { lang: 'nl' }, sendsLeft: null, current: null });
    expect(body.board.groups).toHaveLength(4);
  });
  it('proposes, publishes and reports the current message', async () => {
    fake.queue('Ik denk aan je.');
    const proposed = await post('/api/send/propose', { keys: ['heart'] });
    expect(proposed).toEqual({ text: 'Ik denk aan je.', proposalId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(await post('/api/send/publish', { clientId: 'client-0001', keys: ['heart'], heard: proposed.proposalId })).toEqual({ emoji: '❤️', text: 'Ik denk aan je.', state: 'on_its_way' });
    expect((await get('/api/send/state')).current).toMatchObject({ state: 'on_its_way' });
  });
  it('answers text null and no id when no sentence can be had', async () => {
    fake.queue('', '');
    expect(await post('/api/send/propose', { keys: ['heart'] })).toEqual({ text: null });
  });
  it('never accepts text from the page', async () => {
    await post('/api/send/publish', { clientId: 'client-0002', keys: ['heart'], text: 'anything' });
    expect(content.prepare('select text from messages').get()).toEqual({ text: '' });
    fake.queue('Ik denk aan je.');
    const { proposalId } = await post('/api/send/propose', { keys: ['kiss'] });
    await post('/api/send/publish', { clientId: 'client-0006', keys: ['kiss'], heard: proposalId, text: 'anything' });
    expect(content.prepare('select text from messages').get()).toEqual({ text: 'Ik denk aan je.' });
  });
  it('sends the pictures alone for a heard id that does not match, and refuses one that is not an id', async () => {
    fake.queue('Ik denk aan je.');
    const { proposalId } = await post('/api/send/propose', { keys: ['heart'] });
    expect(await post('/api/send/publish', { clientId: 'client-0007', keys: ['kiss'], heard: proposalId })).toMatchObject({ text: '' });
    expect(await post('/api/send/publish', { clientId: 'client-0008', keys: ['heart'], heard: '00000000-0000-4000-8000-000000000000' })).toMatchObject({ text: '' });
    for (const heard of ['Ik denk aan je.', 'x'.repeat(65), 42]) {
      expect((await raw('/api/send/publish', JSON.stringify({ clientId: 'client-0009', keys: ['heart'], heard }))).status).toBe(400);
    }
  });
  it('answers 400 for seven keys, an unknown key, a bad clientId and a body that is not JSON', async () => {
    for (const b of [{ clientId: 'client-0003', keys: Array(7).fill('heart') }, { clientId: 'client-0003', keys: ['x'] }, { clientId: '!', keys: ['heart'] }]) {
      expect((await raw('/api/send/publish', JSON.stringify(b))).status).toBe(400);
    }
    expect((await raw('/api/send/publish', 'not json')).status).toBe(400);
    expect((await raw('/api/send/propose', JSON.stringify({ keys: ['x'] }))).status).toBe(400);
  });
  it('refuses a body over 2 kB with a JSON error', async () => {
    const res = await raw('/api/send/publish', JSON.stringify({ clientId: 'client-0004', keys: ['heart'], pad: 'a'.repeat(3000) }));
    expect([400, 413]).toContain(res.status);
    expect(await res.json()).toHaveProperty('error');
  });
  it('leaves one message when the same clientId is published twice at once', async () => {
    const body = { clientId: 'client-0005', keys: ['heart'] };
    const [a, b] = await Promise.all([post('/api/send/publish', body), post('/api/send/publish', body)]);
    expect(a).toEqual(b);
    expect(content.prepare('select count(*) n from messages').get()).toEqual({ n: 1 });
  });
});
