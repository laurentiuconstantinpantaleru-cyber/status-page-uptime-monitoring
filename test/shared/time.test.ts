import { describe, expect, it } from 'vitest';
import {
  ZONE_NOTE, clockText, dateTimeText, localDayStart, localDayText, sameLocalDay, shortDateText, timeText, utcDayText, zoneOf,
} from '../../src/shared/time.js';

// D-049: every time shown to people is Romania time (Europe/Bucharest) with EET or EEST; data stays UTC.

const at = (iso: string) => new Date(iso);

describe('a winter date (EET, UTC+2)', () => {
  const d = at('2026-01-15T12:34:00.000Z');

  it('shows the time two hours ahead of UTC, with EET', () => {
    expect(zoneOf(d)).toBe('EET');
    expect(clockText(d)).toBe('14:34');
    expect(timeText(d)).toBe('14:34 EET');
    expect(dateTimeText(d)).toBe('2026-01-15 14:34 EET');
    expect(shortDateText(d)).toBe('15 Jan 2026');
  });
});

describe('a summer date (EEST, UTC+3)', () => {
  const d = at('2026-07-15T12:34:00.000Z');

  it('shows the time three hours ahead of UTC, with EEST', () => {
    expect(zoneOf(d)).toBe('EEST');
    expect(timeText(d)).toBe('15:34 EEST');
    expect(dateTimeText(d)).toBe('2026-07-15 15:34 EEST');
  });
});

describe('the day summer time starts (Sunday 29 March 2026, 03:00 EET → 04:00 EEST)', () => {
  it('jumps from 02:59 EET to 04:00 EEST, one minute apart', () => {
    expect(timeText(at('2026-03-29T00:59:00.000Z'))).toBe('02:59 EET');
    expect(timeText(at('2026-03-29T01:00:00.000Z'))).toBe('04:00 EEST');
  });

  it('starts that Romania day at 22:00 UTC the day before', () => {
    expect(localDayStart(at('2026-03-29T12:00:00.000Z')).toISOString()).toBe('2026-03-28T22:00:00.000Z');
  });
});

describe('the day summer time ends (Sunday 25 October 2026, 04:00 EEST → 03:00 EET)', () => {
  it('goes from 03:59 EEST back to 03:00 EET, one minute apart', () => {
    expect(timeText(at('2026-10-25T00:59:00.000Z'))).toBe('03:59 EEST');
    expect(timeText(at('2026-10-25T01:00:00.000Z'))).toBe('03:00 EET');
  });

  it('starts that Romania day at 21:00 UTC the day before, and the next one at 22:00', () => {
    expect(localDayStart(at('2026-10-25T12:00:00.000Z')).toISOString()).toBe('2026-10-24T21:00:00.000Z');
    expect(localDayStart(at('2026-10-26T12:00:00.000Z')).toISOString()).toBe('2026-10-25T22:00:00.000Z');
  });
});

describe('days', () => {
  it('a time just before midnight UTC is already the next day in Romania', () => {
    const d = at('2026-11-25T22:30:00.000Z');

    expect(localDayText(d)).toBe('Thu 26 Nov 2026');
    expect(utcDayText(d)).toBe('Wed 25 Nov 2026');
    expect(sameLocalDay(d, at('2026-11-26T12:00:00.000Z'))).toBe(true);
    expect(sameLocalDay(d, at('2026-11-25T12:00:00.000Z'))).toBe(false);
  });

  it('says what the times are in', () => {
    expect(ZONE_NOTE).toBe('Times are Romania time (EET, EEST in summer).');
  });
});
