import Database from 'better-sqlite3';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';

export type Database = Database.Database;
export type Lang = 'nl' | 'en';
export type Lifetime = 'day' | 'next_day' | 'day_after';
export type TokenKind = 'hub' | 'read' | 'send';

// Row types: camelCase twins of the columns. Times are ISO strings in UTC.
export interface Screen {
  id: string;
  hubId: string;
  name: string;
  lang: Lang;
  tz: string;
  lifetime: Lifetime;
  whenEmpty: string;
  maxMessages: number | null;
  createdAt: string;
}

export interface Sender {
  id: string;
  screenId: string;
  name: string;
  icon: string;
  input: string;
  board: string;
  defaultTone: string;
  createdAt: string;
}

export interface Message {
  id: string;
  screenId: string;
  senderId: string;
  clientId: string;
  state: string;
  keys: string;
  emoji: string;
  text: string | null;
  tone: string | null;
  createdAt: string;
  showFrom: string;
  expiresAt: string;
  collectedAt: string | null;
}

// settings.sqlite is backed up, so it holds only what people configured. Everything that can be rebuilt or is
// short-lived lives in content.sqlite, which is never backed up.
const SETTINGS_SCHEMA = `
create table if not exists hubs (
  id text primary key,
  created_at text not null
);
create table if not exists screens (
  id text primary key,
  hub_id text not null references hubs(id),
  name text not null,
  lang text not null,
  tz text not null,
  lifetime text not null,
  when_empty text not null,
  max_messages integer,
  created_at text not null
);
create table if not exists senders (
  id text primary key,
  screen_id text not null references screens(id),
  name text not null,
  icon text not null,
  input text not null,
  board text not null,
  default_tone text not null,
  created_at text not null
);
create table if not exists tokens (
  id text primary key,
  kind text not null,
  target_id text not null,
  hash text not null unique,
  enc text,
  created_at text not null
);
create index if not exists tokens_target on tokens (kind, target_id);
`;

const CONTENT_SCHEMA = `
create table if not exists messages (
  id text primary key,
  screen_id text not null,
  sender_id text not null,
  client_id text not null unique,
  state text not null,
  keys text not null,
  emoji text not null,
  text text,
  tone text,
  created_at text not null,
  show_from text not null,
  expires_at text not null,
  collected_at text
);
create index if not exists messages_screen on messages (screen_id, state, show_from);
create table if not exists proposals (
  id text primary key,
  sender_id text not null,
  combo text not null,
  tone text not null,
  text text not null,
  created_at text not null
);
create index if not exists proposals_sender on proposals (sender_id);
create table if not exists sentences (
  screen_id text not null,
  combo text not null,
  lang text not null,
  tone text not null,
  tone_version integer not null,
  model text not null,
  text text not null,
  last_used_at text not null,
  primary key (screen_id, combo, lang, tone, tone_version, model)
);
create table if not exists counters (
  scope text not null,
  id text not null,
  day text not null,
  kind text not null,
  n integer not null,
  primary key (scope, id, day, kind)
);
create table if not exists screen_state (
  screen_id text primary key,
  last_polled_at text
);
`;

function open(path: string, schema: string, pragmas: string[] = []): Database {
  // Create the file ourselves so it is private from the first byte; SQLite's -wal and -shm files copy its mode.
  closeSync(openSync(path, 'a', 0o600));
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  for (const p of pragmas) db.pragma(p);
  db.exec(schema);
  return db;
}

export function openDatabases(dataDir: string): { settings: Database; content: Database; close(): void } {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const settings = open(join(dataDir, 'settings.sqlite'), SETTINGS_SCHEMA);
  // Deleted messages are overwritten on disk, not left behind in free pages.
  const content = open(join(dataDir, 'content.sqlite'), CONTENT_SCHEMA, ['secure_delete = on']);
  // content.sqlite is disposable: a proposals table of an older shape (not keyed by id) is simply made again.
  const proposalKey = content.prepare('select name from pragma_table_info(?) where pk = 1').all('proposals') as { name: string }[];
  if (proposalKey.length !== 1 || proposalKey[0]!.name !== 'id') {
    content.exec('drop table proposals');
    content.exec(CONTENT_SCHEMA);
  }
  return {
    settings,
    content,
    close() {
      settings.close();
      content.close();
    },
  };
}

interface ScreenRow {
  id: string; hub_id: string; name: string; lang: Lang; tz: string; lifetime: Lifetime;
  when_empty: string; max_messages: number | null; created_at: string;
}
interface SenderRow {
  id: string; screen_id: string; name: string; icon: string; input: string; board: string;
  default_tone: string; created_at: string;
}

export function getScreen(settings: Database, id: string): Screen | null {
  const r = settings.prepare('select * from screens where id = ?').get(id) as ScreenRow | undefined;
  if (!r) return null;
  return {
    id: r.id, hubId: r.hub_id, name: r.name, lang: r.lang, tz: r.tz, lifetime: r.lifetime,
    whenEmpty: r.when_empty, maxMessages: r.max_messages, createdAt: r.created_at,
  };
}

export function getSender(settings: Database, id: string): Sender | null {
  const r = settings.prepare('select * from senders where id = ?').get(id) as SenderRow | undefined;
  if (!r) return null;
  return {
    id: r.id, screenId: r.screen_id, name: r.name, icon: r.icon, input: r.input, board: r.board,
    defaultTone: r.default_tone, createdAt: r.created_at,
  };
}
