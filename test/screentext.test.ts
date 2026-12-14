import { describe, expect, it } from 'vitest';
import { cleanScreenText } from '../src/screentext.js';

// Every character in this file that cannot be seen is written as an escape.
const FAMILY = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}';
const HEART = '\u{2764}\u{FE0F}';
const hex = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// Direction marks and overrides, zero-width space and non-joiner, soft hyphen, word joiner, byte order mark, tags.
const REMOVED = [
  0x061c, 0x200e, 0x200f, ...range(0x202a, 0x202e), ...range(0x2066, 0x2069),
  0x200b, 0x200c, 0x00ad, 0x2060, 0xfeff, ...range(0xe0000, 0xe007f),
];

describe('cleanScreenText', () => {
  it('collapses whitespace and new lines', () => expect(cleanScreenText(' a \n\n b\t c ')).toBe('a b c'));
  it('removes control and direction characters', () => expect(cleanScreenText('a\u{202E}b\u{0007}c\u{200F}')).toBe('abc'));
  it.each(REMOVED.map((cp) => [hex(cp), cp]))('removes %s', (_label, cp) => {
    const c = String.fromCodePoint(cp);
    expect(cleanScreenText(`a${c}b ${c}c${c}`)).toBe('ab c');
    expect(cleanScreenText(c)).toBeNull();
  });
  it('normalises after removing, so a mark split from its letter joins it', () =>
    expect(cleanScreenText('e\u{200B}\u{0301}')).toBe('\u{00E9}'));
  it('keeps a heart with its variation selector and a joined family emoji unchanged', () => {
    expect(cleanScreenText(HEART)).toBe(HEART);
    expect(cleanScreenText(FAMILY)).toBe(FAMILY);
    expect(cleanScreenText(`Hoi ${HEART} ${FAMILY}`)).toBe(`Hoi ${HEART} ${FAMILY}`);
  });
  it('keeps markup as plain characters', () => expect(cleanScreenText('<b>hi</b>')).toBe('<b>hi</b>'));
  it('counts a joined family emoji as one', () => expect(cleanScreenText(FAMILY.repeat(140))).not.toBeNull());
  it('accepts 140 and refuses 141', () => {
    expect(cleanScreenText('a'.repeat(140))).toHaveLength(140);
    expect(cleanScreenText('a'.repeat(141))).toBeNull();
  });
  it('refuses empty', () => expect(cleanScreenText(' \n ')).toBeNull());
});
