import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOARDS, resolveKeys } from '../src/boards.js';
import { openDatabases, type Database, type Screen, type Sender } from '../src/db.js';
import { Publisher } from '../src/publish.js';
import { Sentences } from '../src/sentences.js';
import { fakeLlm } from './helpers.js';

const keys = (ids: string[]) => resolveKeys(BOARDS['messages-v1']!, ids)!;
const at = '2026-01-01T00:00:00.000Z';
const screen: Screen = { id: 'screen-1', hubId: 'hub-1', name: 'office', lang: 'nl', tz: 'UTC', lifetime: 'next_day', whenEmpty: '', maxMessages: 3, createdAt: at };
const mk = (id: string): Sender => ({ id, screenId: 'screen-1', name: 'child', icon: 'x', input: 'emoji', board: 'messages-v1', defaultTone: 'warm', createdAt: at });
const sender = mk('sender-1');
const other = mk('sender-2');

describe('Publisher', () => {
  let dir: string;
  let dbs: ReturnType<typeof openDatabases>;
  let content: Database;
  let fake: ReturnType<typeof fakeLlm>;
  let t: number;
  const clock = { set: (iso: string) => void (t = Date.parse(iso)), now: () => new Date(t) };
  let sentences: Sentences;
  let publisher: Publisher;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'msgscreen-'));
    dbs = openDatabases(dir);
    content = dbs.content;
    fake = fakeLlm();
    t = Date.UTC(2026, 0, 5, 12);
    sentences = new Sentences({ content, llm: fake.llm, model: 'm1', modelCallsPerDay: 100, now: clock.now });
    publisher = new Publisher({ settings: dbs.settings, content, sentences, now: clock.now });
  });
  afterEach(() => { dbs.close(); rmSync(dir, { recursive: true, force: true }); });

  it('publishes the sentence she heard, without a model call', async () => {
    fake.queue('Ik denk aan je.');
    const p = (await sentences.propose(screen, sender, keys(['heart'])))!;
    const r = publisher.publishEmoji(sender, screen, 'client-0001', ['heart'], p.proposalId);
    expect(r).toEqual({ emoji: '❤️', text: 'Ik denk aan je.', state: 'on_its_way' });
    expect(fake.calls).toBe(1);
  });
  it('publishes the pictures alone without a heard id, even when a saved sentence exists', async () => {
    fake.queue('Ik denk aan je.');
    await sentences.propose(screen, sender, keys(['heart']));
    expect(publisher.publishEmoji(sender, screen, 'client-0012', ['heart'])).toMatchObject({ text: '' });
  });
  it('publishes the pictures alone for a heard id of another sender or another combination', async () => {
    fake.queue('Ik denk aan je.', 'Hoi.');
    const mine = (await sentences.propose(screen, sender, keys(['heart'])))!;
    const theirs = (await sentences.propose(screen, other, keys(['kiss'])))!;
    expect(publisher.publishEmoji(sender, screen, 'client-0013', ['kiss'], theirs.proposalId)).toMatchObject({ text: '' });
    expect(publisher.publishEmoji(sender, screen, 'client-0014', ['heart', 'kiss'], mine.proposalId)).toMatchObject({ text: '' });
  });
  it('sends the newer row\'s sentence when a slow answer for an abandoned row arrives after it', async () => {
    const calls: ((a: string) => void)[] = [];
    const held = new Sentences({
      content, llm: { complete: () => new Promise<string>((r) => void calls.push(r)) }, model: 'm1', modelCallsPerDay: 100, now: clock.now,
    });
    const pub = new Publisher({ settings: dbs.settings, content, sentences: held, now: clock.now });
    const abandoned = held.propose(screen, sender, keys(['heart', 'kiss']));
    const newer = held.propose(screen, sender, keys(['heart']));
    calls[1]!('Ik denk aan je.');
    const p = (await newer)!;
    calls[0]!('Kusjes.');
    await abandoned;
    expect(pub.publishEmoji(sender, screen, 'client-0017', ['heart'], p.proposalId)).toMatchObject({ text: 'Ik denk aan je.' });
  });
  it('sends the pictures alone for a proposal dropped by the cap of 6', async () => {
    const combos = [['heart'], ['kiss'], ['happy'], ['sad'], ['laugh'], ['hug'], ['love']];
    let first = '';
    for (const [i, c] of combos.entries()) {
      fake.queue(`Zin ${i}.`);
      const p = (await sentences.propose(screen, sender, keys(c)))!;
      if (i === 0) first = p.proposalId;
      t += 1000;
    }
    expect(publisher.publishEmoji(sender, screen, 'client-0018', ['heart'], first)).toMatchObject({ text: '' });
  });
  it('sends the one agreed sentence when two proposals for the same pictures overlap', async () => {
    const calls: ((a: string) => void)[] = [];
    const held = new Sentences({
      content, llm: { complete: () => new Promise<string>((r) => void calls.push(r)) }, model: 'm1', modelCallsPerDay: 100, now: clock.now,
    });
    const pub = new Publisher({ settings: dbs.settings, content, sentences: held, now: clock.now });
    const first = held.propose(screen, sender, keys(['heart', 'kiss']));
    const second = held.propose(screen, sender, keys(['heart', 'kiss']));
    calls[1]!('B.');
    const b = (await second)!;
    calls[0]!('A.');
    const a = (await first)!;
    expect(a).toEqual(b);
    expect(a.text).toBe('B.');
    // Both requests were given one id, so publishing with either sends the sentence that was saved.
    expect(pub.publishEmoji(sender, screen, 'client-0015', ['kiss', 'heart'], b.proposalId)).toMatchObject({ text: 'B.' });
  });
  it('publishes the pictures alone when there is no sentence', () => {
    expect(publisher.publishEmoji(sender, screen, 'client-0002', ['moon'])).toMatchObject({ text: '' });
  });
  it('counts the same clientId once', () => {
    publisher.publishEmoji(sender, screen, 'client-0003', ['heart']);
    publisher.publishEmoji(sender, screen, 'client-0003', ['heart']);
    expect(content.prepare('select count(*) n from messages').get()).toEqual({ n: 1 });
  });
  it('replaces only this sender\'s previous message', () => {
    publisher.publishEmoji(sender, screen, 'client-0004', ['heart']);
    clock.set('2026-01-05T12:00:01Z');
    publisher.publishEmoji(other, screen, 'client-0005', ['kiss']);
    clock.set('2026-01-05T12:00:02Z');
    publisher.publishEmoji(sender, screen, 'client-0006', ['moon']);
    const rows = content.prepare('select sender_id, keys from messages order by created_at').all();
    expect(rows).toEqual([{ sender_id: other.id, keys: '["kiss"]' }, { sender_id: sender.id, keys: '["moon"]' }]);
  });
  it('sets the expiry from the screen\'s lifetime and time zone', () => {
    clock.set('2027-03-27T12:00:00Z');
    publisher.publishEmoji(sender, { ...screen, tz: 'Europe/Amsterdam', lifetime: 'next_day' }, 'client-0007', ['heart']);
    expect(content.prepare('select expires_at from messages').get()).toEqual({ expires_at: '2027-03-28T22:00:00.000Z' });
  });
  it('refuses ids that are not on the board', () => {
    expect(publisher.publishEmoji(sender, screen, 'client-0008', ['<script>'])).toEqual({ error: 'invalid_keys' });
  });
  it('does not hand back another sender\'s message for the same clientId', () => {
    publisher.publishEmoji(sender, screen, 'client-0009', ['heart']);
    expect(publisher.publishEmoji(other, screen, 'client-0009', ['kiss'])).toEqual({ error: 'invalid_keys' });
    expect(content.prepare('select count(*) n from messages').get()).toEqual({ n: 1 });
  });
  it('keeps the pictures in tapped order and clears the pending sentence', async () => {
    fake.queue('Hoi.');
    const p = (await sentences.propose(screen, sender, keys(['kiss', 'heart'])))!;
    publisher.publishEmoji(sender, screen, 'client-0010', ['kiss', 'heart'], p.proposalId);
    expect(content.prepare('select keys from messages').get()).toEqual({ keys: '["kiss","heart"]' });
    expect(content.prepare('select count(*) n from proposals').get()).toEqual({ n: 0 });
  });
  it('reports the current message, picked up once collected, and none after expiry', () => {
    expect(publisher.current(sender.id)).toBeNull();
    publisher.publishEmoji(sender, screen, 'client-0011', ['heart']);
    expect(publisher.current(sender.id)).toMatchObject({ state: 'on_its_way' });
    content.prepare('update messages set collected_at = ?').run(clock.now().toISOString());
    expect(publisher.current(sender.id)).toMatchObject({ state: 'picked_up' });
    clock.set('2026-01-07T00:00:00Z');
    expect(publisher.current(sender.id)).toBeNull();
  });
});
