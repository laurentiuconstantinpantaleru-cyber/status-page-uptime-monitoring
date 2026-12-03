import type { RowDataPacket } from 'mysql2/promise';
import { loadMaintenance, type Queryable } from '../../db/maintenance.js';
import { lastDays } from '../../shared/uptime.js';
import { CHART_DAYS, CHART_HOURS, DAYS_SHOWN, chartStarts, startOfUtcDay, type IncidentUpdate, type LatencySlot, type MonitorData, type StatusData } from './model.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The counter workers bump on every monitor state change (D-020). */
export async function readStatusVersion(db: Queryable): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT version FROM status_version WHERE id = 1');
  return Number(rows[0]?.version ?? 0);
}

/**
 * Every monitor of the public organizations, grouped by organization, with what its status, uptime
 * and 90 daily bars need. With a slug, one public organization only, or null when there is none
 * by that slug (D-046).
 */
export async function loadStatusData(db: Queryable, now: Date): Promise<StatusData>;
export async function loadStatusData(db: Queryable, now: Date, slug: string): Promise<StatusData | null>;
export async function loadStatusData(db: Queryable, now: Date, slug?: string): Promise<StatusData | null> {
  // The 90-day uptime reaches 90 × 24 h back, a little before the first daily bar.
  const { from } = lastDays(now, DAYS_SHOWN);

  let organization: string | undefined;
  if (slug !== undefined) {
    const [orgs] = await db.query<RowDataPacket[]>('SELECT name FROM organizations WHERE slug = ? AND is_public', [slug]);
    if (!orgs[0]) return null;
    organization = orgs[0].name as string;
  }
  const [monitors] = await db.query<RowDataPacket[]>(
    `SELECT m.id, m.name, m.created_at, m.latency_threshold_ms, o.id AS org_id, o.name AS org_name
     FROM monitors m JOIN organizations o ON o.id = m.organization_id
     WHERE o.is_public AND m.retired_at IS NULL${slug === undefined ? '' : ' AND o.slug = ?'}
     ORDER BY o.id, m.id`,
    slug === undefined ? [] : [slug],
  );
  const [checks] = await db.query<RowDataPacket[]>(
    `SELECT monitor_id, first_at, checked_at, latency_ms FROM (
       SELECT monitor_id, checked_at, latency_ms,
              MIN(checked_at) OVER (PARTITION BY monitor_id) AS first_at,
              ROW_NUMBER() OVER (PARTITION BY monitor_id ORDER BY checked_at DESC, id DESC) AS n
       FROM checks
     ) latest WHERE n = 1`,
  );
  // Raw checks go after 7 days once their day is rolled; the daily roll-ups keep the first one (D-045).
  const [rolledFirsts] = await db.query<RowDataPacket[]>(
    'SELECT monitor_id, MIN(first_checked_at) AS first_at FROM check_rollups_daily GROUP BY monitor_id',
  );
  const [incidents] = await db.query<RowDataPacket[]>(
    `SELECT id, monitor_id, started_at, resolved_at, cause FROM incidents
     WHERE started_at < ? AND (resolved_at IS NULL OR resolved_at > ?)
     ORDER BY started_at`,
    [now, from],
  );
  const [updates] = await db.query<RowDataPacket[]>(
    `SELECT u.incident_id, u.stage, u.body, u.created_at FROM incident_updates u
     JOIN incidents i ON i.id = u.incident_id
     WHERE i.started_at < ? AND (i.resolved_at IS NULL OR i.resolved_at > ?)
     ORDER BY u.created_at DESC, u.id DESC`,
    [now, from],
  );
  const windowsOf = await loadMaintenance(db, from, new Date(startOfUtcDay(now).getTime() + DAY_MS));
  const timesOf = await loadResponseTimes(db, monitors.map((m) => Number(m.id)), now);

  const lastCheck = new Map(checks.map((c) => [Number(c.monitor_id), c]));
  const rolledFirstOf = new Map(rolledFirsts.map((r) => [Number(r.monitor_id), r.first_at as Date]));
  const earliest = (...dates: (Date | undefined)[]) =>
    dates.reduce<Date | null>((min, d) => (d && (min === null || d < min) ? d : min), null);
  const byMonitor = <T>(rows: RowDataPacket[], map: (row: RowDataPacket) => T) => {
    const result = new Map<number, T[]>();
    for (const row of rows) {
      const id = Number(row.monitor_id);
      result.set(id, [...(result.get(id) ?? []), map(row)]);
    }
    return result;
  };
  const updatesOf = new Map<number, IncidentUpdate[]>();
  for (const u of updates) {
    const id = Number(u.incident_id);
    updatesOf.set(id, [...(updatesOf.get(id) ?? []), { stage: u.stage, body: u.body as string, createdAt: u.created_at as Date }]);
  }
  const incidentsOf = byMonitor(incidents, (r) => ({
    startedAt: r.started_at as Date,
    resolvedAt: r.resolved_at as Date | null,
    cause: r.cause as string,
    updates: updatesOf.get(Number(r.id)) ?? [],
  }));

  const groups: StatusData['groups'] = [];
  let currentOrg: number | null = null;
  for (const row of monitors) {
    const id = Number(row.id);
    if (Number(row.org_id) !== currentOrg) {
      currentOrg = Number(row.org_id);
      groups.push({ name: row.org_name as string, monitors: [] });
    }
    const check = lastCheck.get(id);
    const monitor: MonitorData = {
      name: row.name as string,
      createdAt: row.created_at as Date,
      latencyThresholdMs: row.latency_threshold_ms === null ? null : Number(row.latency_threshold_ms),
      firstCheckAt: earliest(check?.first_at as Date | undefined, rolledFirstOf.get(id)),
      lastCheck: check
        ? { checkedAt: check.checked_at as Date, latencyMs: check.latency_ms === null ? null : Number(check.latency_ms) }
        : null,
      incidents: incidentsOf.get(id) ?? [],
      maintenance: windowsOf.get(id) ?? [],
      responseTimes: timesOf.get(id) ?? { hourly: [], daily: [] },
    };
    groups[groups.length - 1].monitors.push(monitor);
  }
  return organization === undefined ? { groups } : { organization, groups };
}

const HOUR_MS = 60 * 60 * 1000;

/** Scheduled checks only: a confirmation repeats the other worker's failure (D-027). */
const RAW_SLOTS = (bucket: string) => `
  SELECT monitor_id, ${bucket} AS start, COUNT(*) AS checks, COUNT(latency_ms) AS answered,
         COALESCE(SUM(latency_ms), 0) AS sum_ms, MAX(latency_ms) AS max_ms
  FROM checks
  WHERE monitor_id IN (?) AND kind = 'scheduled' AND checked_at >= ? AND checked_at < ?
  GROUP BY monitor_id, start`;

/**
 * The chart's rows (D-047): UTC hours of the last 24 hours from raw checks, and UTC days of the
 * last 30 from the daily roll-ups before daily_until and raw checks after it (D-045).
 */
async function loadResponseTimes(db: Queryable, ids: number[], now: Date): Promise<Map<number, { hourly: LatencySlot[]; daily: LatencySlot[] }>> {
  const result = new Map<number, { hourly: LatencySlot[]; daily: LatencySlot[] }>();
  if (ids.length === 0) return result;
  const { hour, day } = chartStarts(now);
  const hourEnd = new Date(hour.getTime() + CHART_HOURS * HOUR_MS);
  const dayEnd = new Date(day.getTime() + CHART_DAYS * DAY_MS);
  const [[state]] = await db.query<RowDataPacket[]>('SELECT daily_until FROM rollup_state WHERE id = 1');
  const dailyUntil = (state?.daily_until as Date | null) ?? null;
  const split = new Date(Math.min(Math.max(dailyUntil?.getTime() ?? 0, day.getTime()), dayEnd.getTime()));

  const [hours] = await db.query<RowDataPacket[]>(RAW_SLOTS("DATE_FORMAT(checked_at, '%Y-%m-%d %H:00:00')"), [ids, hour, hourEnd]);
  const [rawDays] = split < dayEnd
    ? await db.query<RowDataPacket[]>(RAW_SLOTS("DATE_FORMAT(checked_at, '%Y-%m-%d 00:00:00')"), [ids, split, dayEnd])
    : [[] as RowDataPacket[]];
  const [rolled] = split > day
    ? await db.query<RowDataPacket[]>(
      `SELECT monitor_id, day AS start, checks, latency_count AS answered, latency_sum_ms AS sum_ms, latency_max_ms AS max_ms
       FROM check_rollups_daily WHERE monitor_id IN (?) AND day >= ? AND day < ?`,
      [ids, day, split],
    )
    : [[] as RowDataPacket[]];

  const slot = (r: RowDataPacket): LatencySlot => ({
    // DATE_FORMAT gives a string, read as UTC; a DATE column comes back as a Date.
    start: r.start instanceof Date ? r.start : new Date(`${String(r.start).replace(' ', 'T')}Z`),
    checks: Number(r.checks),
    answered: Number(r.answered),
    sumMs: Number(r.sum_ms),
    maxMs: r.max_ms === null ? null : Number(r.max_ms),
  });
  const of = (id: number) => {
    const entry = result.get(id) ?? { hourly: [], daily: [] };
    result.set(id, entry);
    return entry;
  };
  for (const r of hours) of(Number(r.monitor_id)).hourly.push(slot(r));
  for (const r of [...rolled, ...rawDays]) of(Number(r.monitor_id)).daily.push(slot(r));
  for (const entry of result.values()) {
    entry.hourly.sort((a, b) => a.start.getTime() - b.start.getTime());
    entry.daily.sort((a, b) => a.start.getTime() - b.start.getTime());
  }
  return result;
}

