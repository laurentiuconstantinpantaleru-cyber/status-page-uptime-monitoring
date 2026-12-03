/**
 * The one place that turns a UTC `Date` into text for people (D-053, formerly D-049): Romania time, `Europe/Bucharest`,
 * with summer time by the time zone rules and its abbreviation, EET (UTC+2) or EEST (UTC+3).
 * Data, queries, uptime, days and months stay UTC; only what people read goes through here.
 * The JSON API keeps UTC ISO 8601 and never uses this.
 */

export const TIME_ZONE = 'Europe/Bucharest';
export type Zone = 'EET' | 'EEST';

/** Said once per page, report or message where times appear. */
export const ZONE_NOTE = 'Times are Romania time (EET, EEST in summer).';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});

interface Local { year: number; month: number; day: number; hour: number; minute: number; offsetMinutes: number }

/** The wall clock in Romania at `at`, and its offset from UTC. */
function local(at: Date): Local {
  const n: Record<string, number> = {};
  for (const p of PARTS.formatToParts(at)) if (p.type !== 'literal') n[p.type] = Number(p.value);
  const wall = Date.UTC(n.year, n.month - 1, n.day, n.hour, n.minute);
  const offsetMinutes = Math.round((wall - Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS) / MINUTE_MS);
  return { year: n.year, month: n.month, day: n.day, hour: n.hour, minute: n.minute, offsetMinutes };
}

const two = (n: number) => String(n).padStart(2, '0');

/** `Intl` writes GMT+2 / GMT+3; people here read EET / EEST. */
export const zoneOf = (at: Date): Zone => (local(at).offsetMinutes === 180 ? 'EEST' : 'EET');

/** `14:02` */
export function clockText(at: Date): string {
  const l = local(at);
  return `${two(l.hour)}:${two(l.minute)}`;
}

/** `14:02 EET` */
export const timeText = (at: Date) => `${clockText(at)} ${zoneOf(at)}`;

/** `2026-12-01 12:02 EET`: alerts and reports, where the day matters as much as the time. */
export function dateTimeText(at: Date): string {
  const l = local(at);
  return `${l.year}-${two(l.month)}-${two(l.day)} ${two(l.hour)}:${two(l.minute)} ${zoneOf(at)}`;
}

/** `26 Nov 2026`, the Romania date. */
export function shortDateText(at: Date): string {
  const l = local(at);
  return `${l.day} ${MONTHS[l.month - 1]} ${l.year}`;
}

/** `26 Nov`, the Romania date without the year. */
export function dayMonthText(at: Date): string {
  const l = local(at);
  return `${l.day} ${MONTHS[l.month - 1]}`;
}

/** The instant the Romania day of `at` starts (21:00 or 22:00 UTC the day before). */
export function localDayStart(at: Date): Date {
  const l = local(at);
  const midnightAsUtc = Date.UTC(l.year, l.month - 1, l.day);
  // Summer time changes at 03:00 or 04:00, never at midnight, so two hours before the UTC midnight
  // of that date has the offset of the local midnight.
  return new Date(midnightAsUtc - local(new Date(midnightAsUtc - 2 * HOUR_MS)).offsetMinutes * MINUTE_MS);
}

/** `Thu 26 Nov 2026`, the Romania day. */
export function localDayText(at: Date): string {
  const l = local(at);
  const weekday = new Date(Date.UTC(l.year, l.month - 1, l.day)).getUTCDay();
  return `${WEEKDAYS[weekday]} ${shortDateText(at)}`;
}

export const sameLocalDay = (a: Date, b: Date) => localDayStart(a).getTime() === localDayStart(b).getTime();

/**
 * `Wed 25 Nov 2026`, the UTC date: for a day that is a UTC day (a band day, a chart day, D-049),
 * labelled as such next to the legend's note on when it runs in Romania time.
 */
export const utcDayText = (at: Date) => `${WEEKDAYS[at.getUTCDay()]} ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;

/** `1 Nov 2026`, the UTC date: the bounds of a report's UTC month (D-041). */
export const utcDateText = (at: Date) => `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;

/** `25 Nov`, the UTC date without the year (a chart day). */
export const utcDayMonthText = (at: Date) => `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;

/** Weekday of the Romania day at `at`, 0 = Sunday. */
export function localWeekday(at: Date): number {
  const l = local(at);
  return new Date(Date.UTC(l.year, l.month - 1, l.day)).getUTCDay();
}

/** `2026-11-26`, the Romania date, as a date field's value. */
export function localDateValue(at: Date): string {
  const l = local(at);
  return `${l.year}-${two(l.month)}-${two(l.day)}`;
}

/**
 * The UTC instant of a Romania wall-clock date and time (`2026-12-06`, `02:00`) that people typed (D-053).
 * Null for a time skipped when summer time starts; an hour that repeats when it ends is read as the
 * first one (EEST). The caller checks the shapes first.
 */
export function romaniaToUtc(date: string, time: string): Date | null {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // Romania is UTC+3 or UTC+2: the earlier candidate is the summer reading.
  for (const offsetMinutes of [180, 120]) {
    const at = new Date(wall - offsetMinutes * MINUTE_MS);
    const l = local(at);
    if (Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute) === wall) return at;
  }
  return null;
}
