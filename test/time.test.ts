import { describe, expect, it } from 'vitest';
import { expiresAt, localDay, whenLabel } from '../src/time.js';
import { labels } from '../src/i18n.js';

// Europe/Amsterdam switches to summer time on 28 March 2027.
const tz = 'Europe/Amsterdam';

describe('time', () => {
  it('ends the day at local midnight in winter time', () =>
    expect(expiresAt(new Date('2027-03-27T12:00:00Z'), tz, 'day').toISOString()).toBe('2027-03-27T23:00:00.000Z'));
  it('ends the next day at local midnight across the clock change', () =>
    expect(expiresAt(new Date('2027-03-27T12:00:00Z'), tz, 'next_day').toISOString()).toBe('2027-03-28T22:00:00.000Z'));
  it('ends the day after next one more day later', () =>
    expect(expiresAt(new Date('2027-03-27T12:00:00Z'), tz, 'day_after').toISOString()).toBe('2027-03-29T22:00:00.000Z'));
  it('treats 23:30 local as still that day', () =>
    expect(expiresAt(new Date('2027-03-27T22:30:00Z'), tz, 'day').toISOString()).toBe('2027-03-27T23:00:00.000Z'));
  it('gives the local calendar date', () => {
    expect(localDay(new Date('2027-03-27T22:30:00Z'), tz)).toBe('2027-03-27');
    expect(localDay(new Date('2027-03-27T23:30:00Z'), tz)).toBe('2027-03-28');
  });
  it('handles a 23 hour day', () =>
    expect(expiresAt(new Date('2027-03-28T10:00:00Z'), tz, 'day').toISOString()).toBe('2027-03-28T22:00:00.000Z'));
  it('labels by local day', () => {
    const sent = new Date('2027-03-27T22:30:00Z'); // Saturday 23:30 local
    expect(whenLabel(sent, new Date('2027-03-27T22:59:00Z'), tz, 'nl')).toBe('vandaag');
    expect(whenLabel(sent, new Date('2027-03-27T23:01:00Z'), tz, 'nl')).toBe('gisteren');
    expect(whenLabel(sent, new Date('2027-03-29T10:00:00Z'), tz, 'nl')).toBe('zaterdag');
    expect(whenLabel(sent, new Date('2027-03-27T23:01:00Z'), tz, 'en')).toBe('yesterday');
    expect(whenLabel(sent, new Date('2027-03-29T10:00:00Z'), tz, 'en')).toBe('Saturday');
  });
  it('has the fixed words', () => {
    expect(labels('nl')).toMatchObject({ today: 'vandaag', yesterday: 'gisteren', empty: 'Geen nieuwe berichten', alsoFrom: 'ook van' });
    expect(labels('nl').weekdays).toEqual(['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag']);
    expect(labels('en').weekdays[0]).toBe('Sunday');
    expect(labels('en')).toMatchObject({ today: 'today', yesterday: 'yesterday', empty: 'No new messages', alsoFrom: 'also from' });
  });
});
