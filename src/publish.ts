import { randomUUID } from 'node:crypto';
import { BOARDS, comboKey, emojiRow, resolveKeys } from './boards.js';
import type { Database, Screen, Sender } from './db.js';
import type { Sentences } from './sentences.js';
import { expiresAt } from './time.js';

export type DeliveryState = 'on_its_way' | 'picked_up';
export interface Published {
  emoji: string;
  text: string;
  state: DeliveryState;
}

interface Row {
  sender_id: string;
  emoji: string;
  text: string | null;
  collected_at: string | null;
}

const shape = (r: Row): Published => ({
  emoji: r.emoji,
  text: r.text ?? '',
  state: r.collected_at ? 'picked_up' : 'on_its_way',
});

/** The one path by which a message gets onto a screen. The page sends picture ids; everything else is decided here. */
export class Publisher {
  constructor(private readonly deps: { settings: Database; content: Database; sentences: Sentences; now: () => Date }) {}

  /** `heard` is the proposal id the page spoke to the end; without a matching one the pictures go alone. */
  publishEmoji(sender: Sender, screen: Screen, clientId: string, ids: string[], heard?: string): Published | { error: 'invalid_keys' } {
    const { content, sentences, now } = this.deps;
    // One transaction: a retry or a double tap cannot leave two messages, or none.
    return content.transaction((): Published | { error: 'invalid_keys' } => {
      const existing = content.prepare('select * from messages where client_id = ?').get(clientId) as Row | undefined;
      if (existing) {
        // Never hand back another sender's message.
        return existing.sender_id === sender.id ? shape(existing) : { error: 'invalid_keys' };
      }
      const board = BOARDS[sender.board];
      const keys = board ? resolveKeys(board, ids) : null;
      if (!keys) return { error: 'invalid_keys' };

      const at = now();
      // Only what she heard: the saved sentences are never read here.
      const text = heard === undefined ? '' : (sentences.heardText(sender, heard, comboKey(ids)) ?? '');
      const emoji = emojiRow(keys);
      content.prepare('delete from messages where sender_id = ?').run(sender.id);
      content
        .prepare(
          `insert into messages (id, screen_id, sender_id, client_id, state, keys, emoji, text, tone,
             created_at, show_from, expires_at, collected_at)
           values (?, ?, ?, ?, 'live', ?, ?, ?, ?, ?, ?, ?, null)`,
        )
        .run(
          randomUUID(), screen.id, sender.id, clientId, JSON.stringify(ids), emoji, text, sender.defaultTone,
          at.toISOString(), at.toISOString(), expiresAt(at, screen.tz, screen.lifetime).toISOString(),
        );
      sentences.clearPending(sender.id);
      return { emoji, text, state: 'on_its_way' };
    })();
  }

  current(senderId: string): Published | null {
    const row = this.deps.content
      .prepare("select * from messages where sender_id = ? and state = 'live' and expires_at > ?")
      .get(senderId, this.deps.now().toISOString()) as Row | undefined;
    return row ? shape(row) : null;
  }
}
