import type { Lang, Lifetime } from './db.js';
import { labels } from './i18n.js';

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(tz, f);
  }
  return f;
}

/** The calendar date at `at` in `tz`, as YYYY-MM-DD. */
export function localDay(at: Date, tz: string): string {
  const p: Record<string, string> = {};
  for (const part of formatter(tz).formatToParts(at)) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day}`;
}

function utcMidnight(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function addDays(day: string, n: number): string {
  return new Date(utcMidnight(day) + n * 86_400_000).toISOString().slice(0, 10);
}

/** The first instant whose local date is `day` or later: local midnight, whatever the day's length. */
function startOfLocalDay(day: string, tz: string): Date {
  // Offsets stay within -12h..+14h, so these bounds always sit on either side of the answer.
  let lo = utcMidnight(day) - 15 * 3_600_000; // local date is earlier than `day`
  let hi = utcMidnight(day) + 13 * 3_600_000; // local date is `day` or later
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (localDay(new Date(mid), tz) < day) lo = mid;
    else hi = mid;
  }
  return new Date(hi);
}

const EXTRA_DAYS: Record<Lifetime, number> = { day: 0, next_day: 1, day_after: 2 };

/** The instant the local day of `sentAt` ends, plus 0, 1 or 2 local days. */
export function expiresAt(sentAt: Date, tz: string, lifetime: Lifetime): Date {
  return startOfLocalDay(addDays(localDay(sentAt, tz), 1 + EXTRA_DAYS[lifetime]), tz);
}

/** Today's word, yesterday's word, or the weekday it was sent. */
export function whenLabel(sentAt: Date, now: Date, tz: string, lang: Lang): string {
  const l = labels(lang);
  const sent = localDay(sentAt, tz);
  const today = localDay(now, tz);
  if (sent === today) return l.today;
  if (sent === addDays(today, -1)) return l.yesterday;
  return l.weekdays[new Date(utcMidnight(sent)).getUTCDay()]!;
}
