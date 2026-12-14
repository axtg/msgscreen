// Characters that are invisible on a screen but can hide or reorder text: direction marks, embeddings, overrides
// and isolates; zero-width space and non-joiner; soft hyphen; word joiner; byte order mark; and the tag characters.
// U+200D (zero-width joiner) and U+FE0F (variation selector) stay: emoji are built with them.
const INVISIBLE =
  /[\u{00AD}\u{061C}\u{200B}\u{200C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2060}\u{2066}-\u{2069}\u{FEFF}\u{E0000}-\u{E007F}]/gu;
const CONTROLS = /\p{Cc}/gu;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Clean text for the screen. Null when nothing is left or it is longer than `max` visible characters. */
export function cleanScreenText(raw: string, max = 140): string | null {
  const text = raw
    // Invisible characters before whitespace: JavaScript counts U+FEFF as whitespace, and it must vanish, not
    // become a space.
    .replace(INVISIBLE, '')
    // Then whitespace: tabs and new lines are control characters too and must become spaces, not vanish.
    .replace(/\s+/gu, ' ')
    .replace(CONTROLS, '')
    // Normalise after removal, so a letter and its mark that were kept apart are composed.
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim();
  if (text === '') return null;
  let count = 0;
  for (const _ of graphemes.segment(text)) if (++count > max) return null;
  return text;
}
