// The windows the roll-up job works on (D-011, D-045). Pure: the job passes the Clock's time.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** An hour is rolled once it has been closed this long: a check is stored right after it ran. */
export const CLOSE_GRACE_MS = 5 * MINUTE;
export const RAW_RETENTION_MS = 7 * DAY;
export const HOURLY_RETENTION_MS = 60 * DAY;

/** Hours before `hourlyUntil` and days before `dailyUntil` are rolled; null before the first run. */
export interface RollupProgress {
  hourlyUntil: Date | null;
  dailyUntil: Date | null;
}

export interface Span {
  from: Date;
  to: Date;
}

const floor = (at: Date, ms: number) => new Date(Math.floor(at.getTime() / ms) * ms);

/** Where the first run starts: the UTC day of the first check, so that day is rolled whole. */
export const firstHour = (firstCheckAt: Date) => floor(firstCheckAt, DAY);

/** The hours closed for CLOSE_GRACE_MS and not rolled yet, in pieces that end on a UTC day. */
export function hoursToRoll(hourlyUntil: Date, now: Date): Span[] {
  const end = floor(new Date(now.getTime() - CLOSE_GRACE_MS), HOUR).getTime();
  const spans: Span[] = [];
  for (let from = hourlyUntil.getTime(); from < end;) {
    const to = Math.min(floor(new Date(from), DAY).getTime() + DAY, end);
    spans.push({ from: new Date(from), to: new Date(to) });
    from = to;
  }
  return spans;
}

/** The whole days whose hours are all rolled and that are not rolled yet; null when none. */
export function daysToRoll(dailyUntil: Date, hourlyUntil: Date): Span | null {
  const to = floor(hourlyUntil, DAY);
  return to > dailyUntil ? { from: dailyUntil, to } : null;
}

/** Raw checks older than 7 days go, but never one whose day is not rolled; null before the first day is. */
export function rawDeleteBefore(dailyUntil: Date | null, now: Date): Date | null {
  if (dailyUntil === null) return null;
  return new Date(Math.min(now.getTime() - RAW_RETENTION_MS, dailyUntil.getTime()));
}

/** Hourly rows of hours that started before this go (60 days, D-011). */
export const hourlyPruneBefore = (now: Date) => new Date(floor(now, HOUR).getTime() - HOURLY_RETENTION_MS);
