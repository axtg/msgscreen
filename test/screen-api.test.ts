import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppBundle } from '../src/app.js';
import { BOARDS, resolveKeys } from '../src/boards.js';
import { loadConfig } from '../src/config.js';
import { getScreen, getSender, openDatabases, type Database } from '../src/db.js';
import { Publisher } from '../src/publish.js';
import { startSweeper, sweepOnce } from '../src/screen-api.js';
import { Sentences } from '../src/sentences.js';
import { Tokens } from '../src/tokens.js';
import { fakeLlm } from './helpers.js';

const keys = (ids: string[]) => resolveKeys(BOARDS['messages-v1']!, ids)!;

describe('screen API', () => {
  let dir: string;
  let dbs: ReturnType<typeof openDatabases>;
  let content: Database;
  let bundle: AppBundle;
  let fake: ReturnType<typeof fakeLlm>;
  let sentences: Sentences;
  let publisher: Publisher;
  let sendToken: string;
  let readKey: string;
  let t: number;
  const clock = { set: (iso: string) => void (t = Date.parse(iso)), now: () => new Date(t), iso: () => new Date(t).toISOString() };

  const url = 'http://localhost/api/screen';
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const poll = () => bundle.app.request(url, { headers: bearer(readKey) });
  const pollText = async () => (await poll()).text();
  const setWhenEmpty = (v: string) => void dbs.settings.prepare('update screens set when_empty = ?').run(v);
  const screen = () => getScreen(dbs.settings, 'screen-1')!;
  const child = () => getSender(dbs.settings, 'child-1')!;
  const adult = () => getSender(dbs.settings, 'adult-1')!;

  /** The child proposes and publishes heart + kiss at `iso`. */
  async function seedKiss(iso = '2027-03-27T12:00:00Z') {
    clock.set(iso);
    fake.queue('Ik denk aan je.');
    const p = (await sentences.propose(screen(), child(), keys(['heart', 'kiss'])))!;
    publisher.publishEmoji(child(), screen(), 'client-0001', ['heart', 'kiss'], p.proposalId);
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'msgscreen-'));
    dbs = openDatabases(join(dir, 'data'));
    content = dbs.content;
    writeFileSync(join(dir, 'index.html'), '');
    const config = loadConfig({ APP_SECRET: 'x'.repeat(32), WEB_DIR: dir, DATA_DIR: join(dir, 'data') });
    fake = fakeLlm();
    t = Date.parse('2027-03-27T12:00:00Z');
    sentences = new Sentences({ content, llm: fake.llm, model: 'm1', modelCallsPerDay: 100, now: clock.now });
    const tokens = new Tokens(dbs.settings, config.appSecret);
    publisher = new Publisher({ settings: dbs.settings, content, sentences, now: clock.now });
    bundle = createApp(config, { clock: clock.now, settings: dbs.settings, content, tokens, sentences, publisher });
    const at = '2027-01-01T00:00:00.000Z';
    dbs.settings.prepare('insert into hubs (id, created_at) values (?, ?)').run('hub-1', at);
    dbs.settings
      .prepare('insert into screens (id, hub_id, name, lang, tz, lifetime, when_empty, max_messages, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('screen-1', 'hub-1', 'office', 'nl', 'Europe/Amsterdam', 'next_day', 'quiet', 3, at);
    for (const [id, name] of [['child-1', 'child'], ['adult-1', 'adult']]) {
      dbs.settings
        .prepare('insert into senders (id, screen_id, name, icon, input, board, default_tone, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, 'screen-1', name, 'x', 'emoji', 'messages-v1', 'warm', at);
    }
    sendToken = tokens.issue('send', 'child-1');
    readKey = tokens.issue('read', 'screen-1');
  });
  afterEach(() => { bundle.close(); dbs.close(); rmSync(dir, { recursive: true, force: true }); });

  it('returns exactly the documented shape', async () => {
    await seedKiss();
    const res = await poll();
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.text()).toBe(
      '{"v":1,"lang":"nl","header":null,"messages":[{"emoji":"❤️😘","text":"Ik denk aan je.","from":"child","when":"vandaag"}],"labels":{"empty":"Geen nieuwe berichten","also_from":"ook van"}}');
  });
  it('gives identical bytes on a second poll, although the first one marked the message collected', async () => {
    await seedKiss();
    expect(content.prepare('select collected_at from messages').get()).toEqual({ collected_at: null });
    const a = await pollText();
    expect(content.prepare('select collected_at from messages').get()).not.toEqual({ collected_at: null });
    clock.set('2027-03-27T12:15:00Z'); // the next TRMNL poll, same local day
    expect(await pollText()).toBe(a);
  });
  it('changes once at local midnight and drops the message when it expires', async () => {
    await seedKiss();
    clock.set('2027-03-27T22:59:00Z'); // 23:59 local
    const before = await pollText();
    expect(before).toContain('"when":"vandaag"');
    clock.set('2027-03-27T23:01:00Z'); // 00:01 local
    const after = await pollText();
    expect(after).toContain('"when":"gisteren"');
    clock.set('2027-03-27T23:02:00Z'); // 00:02 local
    const later = await pollText();
    expect(after).not.toBe(before);
    expect(later).toBe(after);
    clock.set('2027-03-28T22:00:00Z'); // local midnight two days on: expired
    expect(JSON.parse(await pollText()).messages).toEqual([]);
  });
  it('puts the newest sender first', async () => {
    await seedKiss();
    clock.set('2027-03-27T12:05:00Z');
    publisher.publishEmoji(adult(), screen(), 'client-0002', ['moon']);
    expect(JSON.parse(await pollText()).messages.map((m: { from: string }) => m.from)).toEqual(['adult', 'child']);
  });
  it('leaves out a message whose sender no longer exists, and a message not yet due', async () => {
    await seedKiss();
    clock.set('2027-03-27T12:05:00Z');
    publisher.publishEmoji(adult(), screen(), 'client-0002', ['moon']);
    dbs.settings.prepare("delete from senders where id = 'adult-1'").run();
    content.prepare("update messages set show_from = '2027-03-27T13:00:00.000Z' where client_id = 'client-0001'").run();
    expect(JSON.parse(await pollText()).messages).toEqual([]);
    expect(content.prepare('select count(*) n from messages where collected_at is not null').get()).toEqual({ n: 0 });
  });
  it('adds TRMNL_SKIP_DISPLAY only when empty and set to skip', async () => {
    expect(await pollText()).not.toContain('TRMNL_SKIP_DISPLAY');
    setWhenEmpty('skip');
    expect(await pollText()).toMatch(/,"TRMNL_SKIP_DISPLAY":true}$/);
    await seedKiss();
    expect(await pollText()).not.toContain('TRMNL_SKIP_DISPLAY');
  });
  it('does no bookkeeping for HEAD: nothing marked collected, no poll time', async () => {
    await seedKiss();
    const res = await bundle.app.request(url, { method: 'HEAD', headers: bearer(readKey) });
    expect(res.status).toBe(200);
    expect(content.prepare('select collected_at from messages').get()).toEqual({ collected_at: null });
    expect(content.prepare('select count(*) n from screen_state').get()).toEqual({ n: 0 });
  });
  it('still answers when the bookkeeping fails, and logs one line without content', async () => {
    await seedKiss();
    const expected = await (async () => {
      const r = await poll();
      content.prepare('update messages set collected_at = null').run();
      return r.text();
    })();
    content.exec("create trigger boom before update on messages begin select raise(abort, 'secret Ik denk aan je'); end");
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await poll();
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(expected);
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0])).not.toMatch(/secret|Ik denk|heart/);
      expect(content.prepare('select collected_at from messages').get()).toEqual({ collected_at: null });
    } finally {
      log.mockRestore();
    }
  });
  it('records the poll time', async () => {
    await poll();
    expect(content.prepare('select last_polled_at from screen_state').get()).toEqual({ last_polled_at: clock.iso() });
  });
  it('refuses a send token, a missing key and a key in the query string', async () => {
    for (const req of [new Request(url, { headers: bearer(sendToken) }), new Request(url), new Request(url + '?key=' + readKey)]) {
      const res = await bundle.app.request(req);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
  });
  it('refuses a read key whose screen is gone', async () => {
    dbs.settings.prepare('delete from senders').run();
    dbs.settings.prepare('delete from screens').run();
    expect((await poll()).status).toBe(401);
  });
  it('sweeps expired messages and hour-old proposals', async () => {
    await seedKiss();
    fake.queue('Hoi.');
    await sentences.propose(screen(), adult(), keys(['moon']));
    clock.set('2027-03-29T00:00:00Z');
    sweepOnce(content, clock.now); // the function startSweeper runs on its timer
    expect(content.prepare('select (select count(*) from messages) m, (select count(*) from proposals) p').get()).toEqual({ m: 0, p: 0 });
  });
  it('keeps live messages and recent proposals when sweeping', async () => {
    await seedKiss();
    fake.queue('Hoi.');
    await sentences.propose(screen(), adult(), keys(['moon']));
    clock.set('2027-03-27T12:59:00Z');
    sweepOnce(content, clock.now);
    expect(content.prepare('select (select count(*) from messages) m, (select count(*) from proposals) p').get()).toEqual({ m: 1, p: 1 });
  });
  it('runs the sweep on a timer, survives a failing sweep, and stops', () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let calls = 0;
      const sweeper = startSweeper(content, () => { calls++; if (calls === 1) throw new Error('secret text'); return new Date(t); }, 1000);
      vi.advanceTimersByTime(2000);
      expect(calls).toBe(2); // the first sweep threw, the timer kept running
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0])).not.toContain('secret');
      sweeper.stop();
      vi.advanceTimersByTime(5000);
      expect(calls).toBe(2);
    } finally {
      log.mockRestore();
      vi.useRealTimers();
    }
  });
});
