import { describe, expect, it } from 'vitest';
import { daysToRoll, firstHour, hourlyPruneBefore, hoursToRoll, rawDeleteBefore } from '../../src/shared/rollup.js';

// Which windows the roll-up job works on (D-011, D-045): plain dates, no database.

const at = (iso: string) => new Date(`${iso}Z`);

describe('hoursToRoll', () => {
  it('rolls the hours closed for at least 5 minutes, in pieces that end on a UTC day', () => {
    expect(hoursToRoll(at('2026-11-30T22:00:00'), at('2026-12-01T02:05:00'))).toEqual([
      { from: at('2026-11-30T22:00:00'), to: at('2026-12-01T00:00:00') },
      { from: at('2026-12-01T00:00:00'), to: at('2026-12-01T02:00:00') },
    ]);
  });

  it('leaves an hour closed for less than 5 minutes for the next run', () => {
    expect(hoursToRoll(at('2026-12-01T01:00:00'), at('2026-12-01T02:04:59.999'))).toEqual([]);
    expect(hoursToRoll(at('2026-12-01T01:00:00'), at('2026-12-01T02:05:00'))).toEqual([
      { from: at('2026-12-01T01:00:00'), to: at('2026-12-01T02:00:00') },
    ]);
    expect(hoursToRoll(at('2026-12-01T02:00:00'), at('2026-12-01T02:59:00'))).toEqual([]);
  });

  it('rolls nothing again once the hours are rolled', () => {
    expect(hoursToRoll(at('2026-12-01T02:00:00'), at('2026-12-01T02:05:00'))).toEqual([]);
  });
});

describe('firstHour', () => {
  it('starts at the UTC day of the first check, so the first day is rolled whole', () => {
    expect(firstHour(at('2026-11-25T17:42:10.500'))).toEqual(at('2026-11-25T00:00:00'));
  });
});

describe('daysToRoll', () => {
  it('rolls the whole days the hourly roll-up has passed', () => {
    expect(daysToRoll(at('2026-11-28T00:00:00'), at('2026-11-30T13:00:00'))).toEqual({
      from: at('2026-11-28T00:00:00'),
      to: at('2026-11-30T00:00:00'),
    });
  });

  it('rolls no day that still has hours to roll', () => {
    expect(daysToRoll(at('2026-11-30T00:00:00'), at('2026-11-30T23:00:00'))).toBeNull();
  });
});

describe('rawDeleteBefore', () => {
  it('deletes raw checks older than 7 days once their days are rolled', () => {
    expect(rawDeleteBefore(at('2026-12-01T00:00:00'), at('2026-12-01T02:05:00'))).toEqual(at('2026-11-24T02:05:00'));
  });

  it('never deletes a raw check whose day is not rolled yet', () => {
    expect(rawDeleteBefore(at('2026-11-20T00:00:00'), at('2026-12-01T02:05:00'))).toEqual(at('2026-11-20T00:00:00'));
  });

  it('deletes nothing before the first day is rolled', () => {
    expect(rawDeleteBefore(null, at('2026-12-01T02:05:00'))).toBeNull();
  });
});

describe('hourlyPruneBefore', () => {
  it('keeps the hourly roll-ups of the last 60 days, whole hours', () => {
    expect(hourlyPruneBefore(at('2026-12-01T02:05:00'))).toEqual(at('2026-10-02T02:00:00'));
  });
});
