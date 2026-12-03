import type { MaintenanceSchedule } from '../../shared/maintenance.js';
import { romaniaToUtc } from '../../shared/time.js';

// Checking the scheduled maintenance forms (D-051). People type Romania time; what comes out is UTC
// (D-053), in the shapes the maintenance store takes (D-031).

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** A window lasts at least 1 hour and less than 24 hours (D-051). */
const MIN_MINUTES = 60;
const MAX_MINUTES = 24 * 60 - 1;

const ID = /^[1-9][0-9]{0,15}$/;
const DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const WHOLE = /^[0-9]{1,2}$/;

/** The weekday checkboxes, Monday first as people read a week; `day` is the UTC weekday number. */
export const WEEKDAY_FIELDS = [
  { name: 'day_mon', day: 1, label: 'Mon' },
  { name: 'day_tue', day: 2, label: 'Tue' },
  { name: 'day_wed', day: 3, label: 'Wed' },
  { name: 'day_thu', day: 4, label: 'Thu' },
  { name: 'day_fri', day: 5, label: 'Fri' },
  { name: 'day_sat', day: 6, label: 'Sat' },
  { name: 'day_sun', day: 0, label: 'Sun' },
];

const MONITOR = 'Choose the monitor this maintenance is for.';
const SKIPPED = 'This time does not exist in Romania: the clocks go from 03:00 to 04:00 that night. Pick another time.';

const text = (fields: Record<string, unknown>, name: string) => (typeof fields[name] === 'string' ? (fields[name] as string).trim() : '');
const monitorOf = (fields: Record<string, unknown>) => {
  const raw = text(fields, 'monitor_id');
  return ID.test(raw) ? Number(raw) : null;
};

/** A real calendar date in `YYYY-MM-DD`. */
function isDate(value: string): boolean {
  const m = DATE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** A Romania date and time as UTC; a message when either is missing or the time does not exist. */
function instant(date: string, time: string, missing: string): Date | string {
  if (!isDate(date) || !TIME.test(time)) return missing;
  return romaniaToUtc(date, time) ?? SKIPPED;
}

export type WindowErrors = {
  monitor?: string;
  start?: string;
  end?: string;
};

export type ParsedWindow =
  | { ok: true; monitorId: number; startsAt: Date; endsAt: Date }
  | { ok: false; errors: WindowErrors };

/** A one-off window: start and end in Romania time, the end after the start, 1 hour to under 24 hours. */
export function parseWindow(fields: Record<string, unknown>): ParsedWindow {
  const errors: WindowErrors = {};
  const monitorId = monitorOf(fields);
  if (monitorId === null) errors.monitor = MONITOR;
  const start = instant(text(fields, 'start_date'), text(fields, 'start_time'), 'Enter the start date and time.');
  const end = instant(text(fields, 'end_date'), text(fields, 'end_time'), 'Enter the end date and time.');
  if (typeof start === 'string') errors.start = start;
  if (typeof end === 'string') errors.end = end;
  else if (typeof start !== 'string') {
    const minutes = (end.getTime() - start.getTime()) / MINUTE_MS;
    if (minutes <= 0) errors.end = 'The end must come after the start. Pick a later end time.';
    else if (minutes < MIN_MINUTES || minutes > MAX_MINUTES) {
      errors.end = 'A window lasts at least 1 hour and less than 24 hours. Change the end time.';
    }
  }
  if (Object.keys(errors).length || monitorId === null || typeof start === 'string' || typeof end === 'string') {
    return { ok: false, errors };
  }
  return { ok: true, monitorId, startsAt: start, endsAt: end };
}

export type ScheduleErrors = {
  monitor?: string;
  frequency?: string;
  weekdays?: string;
  start?: string;
  duration?: string;
  startsOn?: string;
};

export type ParsedSchedule =
  | { ok: true; monitorId: number; schedule: Omit<MaintenanceSchedule, 'endedAt'> }
  | { ok: false; errors: ScheduleErrors };

/**
 * A recurring rule typed in Romania time. It is turned into UTC with the offset of its first day
 * (D-053): the start minute, the first day and the weekdays move with it when the start falls on
 * the UTC day before. A rule set in winter starts an hour later on the Romania clock in summer.
 */
export function parseSchedule(fields: Record<string, unknown>): ParsedSchedule {
  const errors: ScheduleErrors = {};
  const monitorId = monitorOf(fields);
  if (monitorId === null) errors.monitor = MONITOR;

  const frequency = fields.frequency === 'daily' || fields.frequency === 'weekly' ? fields.frequency : null;
  if (!frequency) errors.frequency = 'Choose how often it repeats.';
  const localDays = frequency === 'weekly' ? WEEKDAY_FIELDS.filter((w) => fields[w.name] === 'on').map((w) => w.day) : [];
  if (frequency === 'weekly' && localDays.length === 0) errors.weekdays = 'Choose at least one weekday.';

  const hours = text(fields, 'duration_hours');
  const minutes = text(fields, 'duration_minutes') || '0';
  const durationMinutes = WHOLE.test(hours) && WHOLE.test(minutes) && Number(minutes) < 60 ? Number(hours) * 60 + Number(minutes) : NaN;
  if (!(durationMinutes >= MIN_MINUTES && durationMinutes <= MAX_MINUTES)) errors.duration = 'A window lasts at least 1 hour and less than 24 hours.';

  const startTime = text(fields, 'start_time');
  const firstDay = text(fields, 'starts_on');
  if (!TIME.test(startTime)) errors.start = 'Enter the start time.';
  if (!isDate(firstDay)) errors.startsOn = 'Enter the first day.';
  const first = errors.start || errors.startsOn ? null : romaniaToUtc(firstDay, startTime);
  if (!errors.start && !errors.startsOn && !first) {
    errors.start = 'This time does not exist in Romania on the first day: the clocks go from 03:00 to 04:00 that night. Pick another time or day.';
  }

  if (Object.keys(errors).length || monitorId === null || !frequency || !first) return { ok: false, errors };
  const startsOn = new Date(Math.floor(first.getTime() / DAY_MS) * DAY_MS);
  // 0, or -1 when the Romania start is on the UTC day before (before 02:00 EET / 03:00 EEST).
  const shift = Math.round((startsOn.getTime() - new Date(`${firstDay}T00:00:00.000Z`).getTime()) / DAY_MS);
  return {
    ok: true,
    monitorId,
    schedule: {
      frequency,
      weekdays: localDays.map((d) => (d + shift + 7) % 7).sort((a, b) => a - b),
      startMinute: first.getUTCHours() * 60 + first.getUTCMinutes(),
      durationMinutes,
      startsOn,
    },
  };
}
