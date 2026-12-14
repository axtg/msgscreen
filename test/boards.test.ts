import { describe, expect, it } from 'vitest';
import { BOARDS, comboKey, emojiRow, resolveKeys } from '../src/boards.js';

const board = BOARDS['messages-v1']!;

describe('boards', () => {
  it('ignores order but keeps repeats', () => {
    expect(comboKey(['kiss', 'heart'])).toBe(comboKey(['heart', 'kiss']));
    expect(comboKey(['heart', 'heart'])).not.toBe(comboKey(['heart']));
  });
  it('refuses unknown ids, none and more than six', () => {
    expect(resolveKeys(board, ['heart', 'nope'])).toBeNull();
    expect(resolveKeys(board, [])).toBeNull();
    expect(resolveKeys(board, Array(7).fill('heart'))).toBeNull();
  });
  it('keeps the tapped order in the picture row', () => {
    const [a, b] = resolveKeys(board, ['kiss', 'heart'])!;
    expect(emojiRow([a!, b!])).toBe(a!.emoji + b!.emoji);
  });
  it('has unique ids and every emoji is one grapheme', () => {
    const keys = board.groups.flatMap((g) => g.keys);
    expect(new Set(keys.map((k) => k.id)).size).toBe(keys.length);
    const seg = new Intl.Segmenter();
    for (const k of keys) expect([...seg.segment(k.emoji)]).toHaveLength(1);
  });
  it('has four groups of 8 to 12 keys with the required keys', () => {
    expect(board.groups.map((g) => g.id)).toEqual(['feelings', 'food', 'animals', 'play']);
    for (const g of board.groups) expect(g.keys.length).toBeGreaterThanOrEqual(8), expect(g.keys.length).toBeLessThanOrEqual(12);
    const byId = new Map(board.groups.flatMap((g) => g.keys).map((k) => [k.id, k.emoji]));
    expect(byId.get('heart')).toBe('❤️');
    expect(byId.get('kiss')).toBe('😘');
    expect(byId.get('pancakes')).toBe('🥞');
    expect(byId.get('moon')).toBe('🌙');
  });
});
