export interface BoardKey {
  id: string;
  emoji: string;
}
export interface BoardGroup {
  id: string;
  icon: string;
  keys: BoardKey[];
}
export interface Board {
  id: string;
  groups: BoardGroup[];
}

const k = (id: string, emoji: string): BoardKey => ({ id, emoji });

// Picture keys for a young child writing to a parent. Ids are unique across the whole board.
const messagesV1: Board = {
  id: 'messages-v1',
  groups: [
    {
      id: 'feelings',
      icon: '😊',
      keys: [
        k('heart', '❤️'),
        k('kiss', '😘'),
        k('happy', '😀'),
        k('sad', '😢'),
        k('laugh', '😂'),
        k('hug', '🤗'),
        k('love', '😍'),
        k('sleepy', '😴'),
        k('angry', '😠'),
        k('star', '⭐'),
      ],
    },
    {
      id: 'food',
      icon: '🍎',
      keys: [
        k('pancakes', '🥞'),
        k('apple', '🍎'),
        k('banana', '🍌'),
        k('bread', '🍞'),
        k('cheese', '🧀'),
        k('pizza', '🍕'),
        k('icecream', '🍦'),
        k('cookie', '🍪'),
        k('milk', '🥛'),
        k('fries', '🍟'),
      ],
    },
    {
      id: 'animals',
      icon: '🐶',
      keys: [
        k('dog', '🐶'),
        k('cat', '🐱'),
        k('rabbit', '🐰'),
        k('bear', '🐻'),
        k('duck', '🦆'),
        k('fish', '🐟'),
        k('horse', '🐴'),
        k('cow', '🐮'),
        k('butterfly', '🦋'),
        k('moon', '🌙'),
      ],
    },
    {
      id: 'play',
      icon: '⚽',
      keys: [
        k('ball', '⚽'),
        k('bike', '🚲'),
        k('book', '📖'),
        k('music', '🎵'),
        k('paint', '🎨'),
        k('car', '🚗'),
        k('sun', '☀️'),
        k('rain', '🌧️'),
        k('home', '🏠'),
        k('gift', '🎁'),
      ],
    },
  ],
};

export const BOARDS: Record<string, Board> = { [messagesV1.id]: messagesV1 };

/** The keys for the tapped ids, in tapped order. Null when none, more than six, or any id is not on the board. */
export function resolveKeys(board: Board, ids: string[]): BoardKey[] | null {
  if (ids.length === 0 || ids.length > 6) return null;
  const byId = new Map(board.groups.flatMap((g) => g.keys).map((key) => [key.id, key]));
  const keys: BoardKey[] = [];
  for (const id of ids) {
    const key = byId.get(id);
    if (!key) return null;
    keys.push(key);
  }
  return keys;
}

/** Order-free identity of a set of taps; repeats count. */
export function comboKey(ids: string[]): string {
  return [...ids].sort().join('+');
}

export function emojiRow(keys: BoardKey[]): string {
  return keys.map((key) => key.emoji).join('');
}
