import { formatUptime, lastDays, uptime } from '../../shared/uptime.js';
import { text } from '../../shared/text.js';

const DAY = text.statusPage.day;
import { timeText } from '../../shared/time.js';

/** What the public status page shows for a monitor, a day, or the whole page. */
export type Status = 'ok' | 'degraded' | 'outage' | 'maint' | 'nodata';

/** A human-written incident update (D-014). */
export interface IncidentUpdate {
  stage: 'investigating' | 'identified' | 'monitoring' | 'resolved';
  body: string;
  createdAt: Date;
}

export interface Period {
  startedAt: Date;
  /** `null` while the incident is open. */
  resolvedAt: Date | null;
  /** The failure cause the incident opened with (`ErrorCause`). */
  cause?: string;
  /** Newest first; empty until someone writes one. */
  updates?: IncidentUpdate[];
}

export interface MaintenanceWindow {
  startsAt: Date;
  endsAt: Date;
}

/** One monitor as loaded from MySQL: only rows that exist, nothing derived. */
export interface MonitorData {
  name: string;
  createdAt: Date;
  latencyThresholdMs: number | null;
  /** Oldest raw check still kept (raw checks live 7 days, D-011); `null` when none. */
  firstCheckAt: Date | null;
  lastCheck: { checkedAt: Date; latencyMs: number | null } | null;
  /** Incidents overlapping the 90 × 24 h before now (the 90-day uptime, D-030). */
  incidents: Period[];
  /** Maintenance windows overlapping the 90 × 24 h before now. */
  maintenance: MaintenanceWindow[];
  /** The chart's rows that exist (D-047): UTC hours of the last 24 hours and UTC days of the last 30. */
  responseTimes?: { hourly: LatencySlot[]; daily: LatencySlot[] };
}

/** Scheduled checks of one UTC hour or day; `answered` of them got a response, with `sumMs` and `maxMs`. */
export interface LatencySlot {
  start: Date;
  checks: number;
  answered: number;
  sumMs: number;
  maxMs: number | null;
}

/** One point of the chart: null mean when nothing answered (with checks: "No answers"; without: a gap). */
export interface SeriesPoint {
  start: Date;
  meanMs: number | null;
  maxMs: number | null;
  checks: number;
}

/** One card per organization, in creation order. */
export interface StatusData {
  /** Set on one organization's page (D-046): its name, shown in the header. */
  organization?: string;
  groups: { name: string; monitors: MonitorData[] }[];
}

export interface Day {
  /** Start of the UTC day. */
  date: Date;
  status: Status;
  detail: string;
}

export const DAYS_SHOWN = 90;
const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
/** A first check older than this means older raw checks were already removed (7-day retention, D-011). */
const RAW_HISTORY_MS = 6 * DAY_MS;

/** Worst first (Q-015); "no data" counts only when nothing else has data. */
const SEVERITY: Status[] = ['outage', 'degraded', 'maint', 'ok'];

const isOpen = (incident: Period) => incident.resolvedAt === null;
const inWindow = (window: MaintenanceWindow, now: Date) => window.startsAt <= now && now < window.endsAt;

/**
 * Down while an incident is open (opened only after confirmation, D-006); then
 * maintenance; then no data; then degraded when the last check was slower than
 * the monitor's threshold; else operational.
 */
export function monitorStatus(monitor: MonitorData, now: Date): Status {
  if (monitor.incidents.some(isOpen)) return 'outage';
  if (monitor.maintenance.some((w) => inWindow(w, now))) return 'maint';
  if (monitor.lastCheck === null) return 'nodata';
  const { latencyMs } = monitor.lastCheck;
  if (monitor.latencyThresholdMs !== null && latencyMs !== null && latencyMs > monitor.latencyThresholdMs) {
    return 'degraded';
  }
  return 'ok';
}

export function worstOf(statuses: Status[]): Status {
  return SEVERITY.find((s) => statuses.includes(s)) ?? 'nodata';
}

export const startOfUtcDay = (at: Date) => new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);

export function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Overlap of [start, end) with [from, to), in milliseconds. */
function overlap(start: Date, end: Date, from: Date, to: Date): number {
  return Math.max(0, Math.min(end.getTime(), to.getTime()) - Math.max(start.getTime(), from.getTime()));
}

/** When the monitor's history starts: its first check, or its creation once older checks are gone (D-023). */
export function dataSince(monitor: Pick<MonitorData, 'firstCheckAt' | 'createdAt'>, now: Date): Date | null {
  const first = monitor.firstCheckAt;
  if (first === null) return null;
  if (now.getTime() - first.getTime() < RAW_HISTORY_MS) return first;
  return monitor.createdAt < first ? monitor.createdAt : first;
}

/** The last 90 UTC days, oldest first, from incidents and maintenance windows. */
export function days(monitor: MonitorData, now: Date): Day[] {
  const today = startOfUtcDay(now);
  const since = dataSince(monitor, now);
  const result: Day[] = [];

  for (let ago = DAYS_SHOWN - 1; ago >= 0; ago--) {
    const from = new Date(today.getTime() - ago * DAY_MS);
    const to = new Date(Math.min(from.getTime() + DAY_MS, now.getTime()));
    const dayEnd = new Date(from.getTime() + DAY_MS);

    if (since === null) {
      result.push({ date: from, status: 'nodata', detail: DAY.noChecksYet });
      continue;
    }
    if (dayEnd <= since) {
      result.push({ date: from, status: 'nodata', detail: DAY.noChecksThisDay });
      continue;
    }

    const down = monitor.incidents.filter((i) => overlap(i.startedAt, i.resolvedAt ?? now, from, to) > 0);
    if (down.length > 0) {
      const ongoing = down.find((i) => isOpen(i) && ago === 0);
      const detail = ongoing && ongoing.startedAt >= from
        ? DAY.downSince(timeText(ongoing.startedAt))
        : DAY.downFor(duration(down.reduce((ms, i) => ms + overlap(i.startedAt, i.resolvedAt ?? now, from, to), 0)));
      result.push({ date: from, status: 'outage', detail });
      continue;
    }

    const maintMs = monitor.maintenance.reduce((ms, w) => ms + overlap(w.startsAt, w.endsAt, from, to), 0);
    if (maintMs > 0) {
      result.push({ date: from, status: 'maint', detail: DAY.maintFor(duration(maintMs)) });
      continue;
    }

    result.push({ date: from, status: 'ok', detail: DAY.noIncidents });
  }
  return result;
}

/** The next time the page changes without a status version bump: UTC midnight or a maintenance boundary. */
export function nextChange(data: StatusData, now: Date): Date {
  let next = startOfUtcDay(now).getTime() + DAY_MS;
  for (const group of data.groups) {
    for (const monitor of group.monitors) {
      for (const w of monitor.maintenance) {
        for (const at of [w.startsAt.getTime(), w.endsAt.getTime()]) {
          if (at > now.getTime() && at < next) next = at;
        }
      }
    }
  }
  return new Date(next);
}

/** Uptime over the `days` × 24 h before now, from incidents and maintenance (D-030); "—" without history. */
export function monitorUptime(monitor: MonitorData, now: Date, days: number): string {
  return formatUptime(uptime({
    incidents: monitor.incidents,
    maintenance: monitor.maintenance,
    ...lastDays(now, days),
    now,
    historyStart: dataSince(monitor, now),
  }));
}

export interface PastDay {
  /** Start of the UTC day the incidents started on. */
  date: Date;
  items: { monitor: string; incident: Period }[];
}

/** Resolved incidents of the last 90 days, by the UTC day they started, newest first (Q-013). */
export function pastIncidents(data: StatusData, now: Date): PastDay[] {
  const since = lastDays(now, DAYS_SHOWN).from;
  const items = data.groups
    .flatMap((g) => g.monitors.flatMap((m) => m.incidents.map((incident) => ({ monitor: m.name, incident }))))
    .filter(({ incident }) => incident.resolvedAt !== null && incident.resolvedAt > since)
    .sort((a, b) => b.incident.startedAt.getTime() - a.incident.startedAt.getTime());
  const result: PastDay[] = [];
  for (const item of items) {
    const date = startOfUtcDay(item.incident.startedAt);
    const last = result[result.length - 1];
    if (last && last.date.getTime() === date.getTime()) last.items.push(item);
    else result.push({ date, items: [item] });
  }
  return result;
}

const HOUR_MS = 60 * MINUTE;
export const CHART_HOURS = 24;
export const CHART_DAYS = 30;

/** When the cached page must render again: its own next change, or the next hour for the chart (D-047). */
export function nextRender(data: StatusData, now: Date): Date {
  const nextHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + HOUR_MS;
  return new Date(Math.min(nextChange(data, now).getTime(), nextHour));
}

/** The first hour and the first day the chart shows: 24 UTC hours and 30 UTC days ending with the current ones. */
export function chartStarts(now: Date): { hour: Date; day: Date } {
  const hour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS - (CHART_HOURS - 1) * HOUR_MS;
  return { hour: new Date(hour), day: new Date(startOfUtcDay(now).getTime() - (CHART_DAYS - 1) * DAY_MS) };
}

function fill(slots: LatencySlot[], first: Date, n: number, stepMs: number): SeriesPoint[] {
  const at = new Map(slots.map((s) => [s.start.getTime(), s]));
  return Array.from({ length: n }, (_, i) => {
    const start = new Date(first.getTime() + i * stepMs);
    const s = at.get(start.getTime());
    if (!s) return { start, meanMs: null, maxMs: null, checks: 0 };
    return { start, meanMs: s.answered > 0 ? Math.round(s.sumMs / s.answered) : null, maxMs: s.answered > 0 ? s.maxMs : null, checks: s.checks };
  });
}

/** The monitor's chart series (D-047), or null when no check got an answer in either period. */
export function responseSeries(monitor: MonitorData, now: Date): { hours: SeriesPoint[]; days: SeriesPoint[] } | null {
  const times = monitor.responseTimes;
  if (!times) return null;
  const { hour, day } = chartStarts(now);
  const hours = fill(times.hourly, hour, CHART_HOURS, HOUR_MS);
  const days = fill(times.daily, day, CHART_DAYS, DAY_MS);
  return [...hours, ...days].some((p) => p.meanMs !== null) ? { hours, days } : null;
}

