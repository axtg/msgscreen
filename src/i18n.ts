import type { Lang } from './db.js';

export interface Labels {
  today: string;
  yesterday: string;
  /** Sunday first, matching Date.getUTCDay(). */
  weekdays: string[];
  empty: string;
  alsoFrom: string;
}

const LABELS: Record<Lang, Labels> = {
  nl: {
    today: 'vandaag',
    yesterday: 'gisteren',
    weekdays: ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'],
    empty: 'Geen nieuwe berichten',
    alsoFrom: 'ook van',
  },
  en: {
    today: 'today',
    yesterday: 'yesterday',
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    empty: 'No new messages',
    alsoFrom: 'also from',
  },
};

export function labels(lang: Lang): Labels {
  return LABELS[lang];
}
