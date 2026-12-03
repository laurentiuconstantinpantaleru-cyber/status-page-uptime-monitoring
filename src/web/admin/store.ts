import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { SCHEDULE_COLUMNS, loadMaintenance, toSchedule, type Queryable } from '../../db/maintenance.js';
import type { Clock } from '../../shared/clock.js';
import type { MaintenanceSchedule } from '../../shared/maintenance.js';
import {
  addMaintenanceSchedule, deleteUpcomingWindow, endMaintenanceSchedule, scheduleMaintenance, startQuickMaintenance,
} from '../maintenance/store.js';
import { monitorStatus, type IncidentUpdate, type Status } from '../status/model.js';

// What the admin pages read and write (D-037, D-038, D-051). `orgId` null means every organization (a
// global admin); otherwise every query is limited to that organization. Values go in as `?`.

const DAY_MS = 24 * 60 * 60 * 1000;
/** Resolved incidents stay listed as long as the status page shows them (D-032). */
export const RESOLVED_SHOWN_MS = 90 * DAY_MS;

export interface AdminMonitor {
  id: number;
  name: string;
  url: string;
  intervalMinutes: number;
  status: Status;
  lastCheck: { checkedAt: Date; latencyMs: number | null } | null;
  /** Taken out of monitoring (D-056): listed, but not checked and not open to maintenance. */
  retired: boolean;
}

export interface AdminGroup {
  organization: string;
  monitors: AdminMonitor[];
}

export interface AdminIncident {
  id: number;
  monitor: string;
  cause: string;
  startedAt: Date;
  resolvedAt: Date | null;
  /** Newest first. */
  updates: IncidentUpdate[];
  /** Who acknowledged it and when (D-044); `byUserId` null: through an alert's link. */
  acknowledged?: { at: Date; byUserId: number | null; by: string | null } | null;
}

export interface NewIncidentUpdate {
  incidentId: number;
  userId: number | null;
  stage: IncidentUpdate['stage'];
  body: string;
}

/** One monitor's maintenance that has not ended (D-051): windows by start, rules by id. */
export interface AdminMaintenance {
  organization: string;
  monitorId: number;
  monitor: string;
  windows: { id: number; startsAt: Date; endsAt: Date; source: 'scheduled' | 'quick' }[];
  schedules: (MaintenanceSchedule & { id: number })[];
}

export interface AdminStore {
  /** The name shown above the page heading. */
  organizationName(id: number): Promise<string | null>;
  monitors(orgId: number | null, now: Date): Promise<AdminGroup[]>;
  monitor(id: number, orgId: number | null): Promise<{ id: number; name: string; retired: boolean } | null>;
  startQuickMaintenance(monitorId: number, minutes: number, userId: number): Promise<void>;
  /** Deletes the monitor with its checks, incidents and maintenance, and bumps the status version. */
  deleteMonitor(id: number): Promise<void>;
  /** Open incidents, then those resolved in the 90 × 24 h before now; newest first in each. */
  incidents(orgId: number | null, now: Date): Promise<AdminIncident[]>;
  /** One incident of `incidents()`, or null. */
  incident(id: number, orgId: number | null, now: Date): Promise<{ id: number } | null>;
  /** Marks an open, unacknowledged incident acknowledged by the user; false when it was not (D-044). */
  acknowledgeIncident(id: number, userId: number, now: Date): Promise<boolean>;
  /** Inserts the update and bumps the status version in one transaction (D-033). */
  addIncidentUpdate(update: NewIncidentUpdate, now: Date): Promise<void>;
  /** Windows that have not ended and rules that have not been ended, per monitor that has any. */
  maintenanceList(orgId: number | null, now: Date): Promise<AdminMaintenance[]>;
  /** A one-off window; bumps the status version. Returns its id. */
  scheduleMaintenance(w: { monitorId: number; startsAt: Date; endsAt: Date; userId: number }): Promise<number>;
  /** A recurring rule; bumps the status version. Returns its id. */
  addMaintenanceSchedule(s: Omit<MaintenanceSchedule, 'endedAt'> & { monitorId: number; userId: number | null }): Promise<number>;
  /** A window of the organization, or null. */
  maintenanceWindow(id: number, orgId: number | null): Promise<{ id: number; monitor: string; startsAt: Date; source: 'scheduled' | 'quick' } | null>;
  /** Deletes a scheduled window that has not started at `now` and bumps the status version; false when it had. */
  deleteUpcomingMaintenance(id: number, now: Date): Promise<boolean>;
  /** A rule of the organization that has not been ended, or null. */
  maintenanceSchedule(id: number, orgId: number | null): Promise<{ id: number; monitor: string } | null>;
  /** Ends the rule at `now` (D-031); bumps the status version. */
  endMaintenanceSchedule(id: number, now: Date): Promise<void>;
}

const orgFilter = (orgId: number | null, column: string) =>
  orgId === null ? { sql: '', values: [] as unknown[] } : { sql: ` AND ${column} = ?`, values: [orgId] as unknown[] };

export const bumpStatusVersion = (db: Queryable) =>
  db.query<RowDataPacket[]>('UPDATE status_version SET version = version + 1 WHERE id = 1');

export async function inTransaction(pool: Pool, fn: (conn: PoolConnection) => Promise<void>): Promise<void> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await fn(conn);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export function mysqlAdminStore(pool: Pool, clock: Clock): AdminStore {
  return {
    async organizationName(id) {
      const [rows] = await pool.query<RowDataPacket[]>('SELECT name FROM organizations WHERE id = ?', [id]);
      return rows[0] ? (rows[0].name as string) : null;
    },

    async monitors(orgId, now) {
      const org = orgFilter(orgId, 'm.organization_id');
      const [monitors] = await pool.query<RowDataPacket[]>(
        `SELECT m.id, m.name, m.url, m.interval_minutes, m.latency_threshold_ms, m.created_at, m.retired_at, o.id AS org_id, o.name AS org_name,
                EXISTS (SELECT 1 FROM incidents i WHERE i.monitor_id = m.id AND i.resolved_at IS NULL) AS has_open
         FROM monitors m JOIN organizations o ON o.id = m.organization_id
         WHERE 1 = 1${org.sql}
         ORDER BY o.id, m.id`,
        org.values,
      );
      const [checks] = await pool.query<RowDataPacket[]>(
        `SELECT monitor_id, checked_at, latency_ms FROM (
           SELECT c.monitor_id, c.checked_at, c.latency_ms,
                  ROW_NUMBER() OVER (PARTITION BY c.monitor_id ORDER BY c.checked_at DESC, c.id DESC) AS n
           FROM checks c JOIN monitors m ON m.id = c.monitor_id
           WHERE 1 = 1${org.sql}
         ) latest WHERE n = 1`,
        org.values,
      );
      const windows = await loadMaintenance(pool, now, new Date(now.getTime() + 1));
      const lastCheck = new Map(checks.map((c) => [Number(c.monitor_id), c]));

      const groups: AdminGroup[] = [];
      let currentOrg: number | null = null;
      for (const row of monitors) {
        const id = Number(row.id);
        if (Number(row.org_id) !== currentOrg) {
          currentOrg = Number(row.org_id);
          groups.push({ organization: row.org_name as string, monitors: [] });
        }
        const check = lastCheck.get(id);
        const last = check
          ? { checkedAt: check.checked_at as Date, latencyMs: check.latency_ms === null ? null : Number(check.latency_ms) }
          : null;
        const status = monitorStatus({
          name: row.name as string,
          createdAt: row.created_at as Date,
          latencyThresholdMs: row.latency_threshold_ms === null ? null : Number(row.latency_threshold_ms),
          firstCheckAt: last?.checkedAt ?? null,
          lastCheck: last,
          incidents: Number(row.has_open) ? [{ startedAt: now, resolvedAt: null }] : [],
          maintenance: windows.get(id) ?? [],
        }, now);
        groups[groups.length - 1].monitors.push({
          id, name: row.name as string, url: row.url as string, intervalMinutes: Number(row.interval_minutes), status, lastCheck: last,
          retired: row.retired_at !== null,
        });
      }
      return groups;
    },

    async monitor(id, orgId) {
      const org = orgFilter(orgId, 'organization_id');
      const [rows] = await pool.query<RowDataPacket[]>(`SELECT id, name, retired_at FROM monitors WHERE id = ?${org.sql}`, [id, ...org.values]);
      return rows[0] ? { id: Number(rows[0].id), name: rows[0].name as string, retired: rows[0].retired_at !== null } : null;
    },

    async startQuickMaintenance(monitorId, minutes, userId) {
      await startQuickMaintenance(pool, clock, { monitorId, minutes, userId });
    },

    async deleteMonitor(id) {
      await inTransaction(pool, async (conn) => {
        await conn.query('DELETE FROM monitors WHERE id = ?', [id]);
        await bumpStatusVersion(conn);
      });
    },

    async incidents(orgId, now) {
      const org = orgFilter(orgId, 'm.organization_id');
      const since = new Date(now.getTime() - RESOLVED_SHOWN_MS);
      const [incidents] = await pool.query<RowDataPacket[]>(
        `SELECT i.id, i.started_at, i.resolved_at, i.cause, m.name AS monitor,
                i.acknowledged_at, i.acknowledged_by_user_id, u.display_name AS acknowledged_by
         FROM incidents i JOIN monitors m ON m.id = i.monitor_id
         LEFT JOIN users u ON u.id = i.acknowledged_by_user_id
         WHERE (i.resolved_at IS NULL OR i.resolved_at > ?)${org.sql}
         ORDER BY i.resolved_at IS NULL DESC, i.started_at DESC, i.id DESC`,
        [since, ...org.values],
      );
      const ids = incidents.map((i) => Number(i.id));
      const [updates] = ids.length
        ? await pool.query<RowDataPacket[]>(
          `SELECT incident_id, stage, body, created_at FROM incident_updates
           WHERE incident_id IN (?) ORDER BY created_at DESC, id DESC`,
          [ids],
        )
        : [[] as RowDataPacket[]];
      const updatesOf = new Map<number, IncidentUpdate[]>();
      for (const u of updates) {
        const id = Number(u.incident_id);
        updatesOf.set(id, [...(updatesOf.get(id) ?? []), { stage: u.stage, body: u.body as string, createdAt: u.created_at as Date }]);
      }
      return incidents.map((i) => ({
        id: Number(i.id),
        monitor: i.monitor as string,
        cause: i.cause as string,
        startedAt: i.started_at as Date,
        resolvedAt: i.resolved_at as Date | null,
        updates: updatesOf.get(Number(i.id)) ?? [],
        acknowledged: i.acknowledged_at
          ? {
            at: i.acknowledged_at as Date,
            byUserId: i.acknowledged_by_user_id === null ? null : Number(i.acknowledged_by_user_id),
            by: (i.acknowledged_by as string | null) ?? null,
          }
          : null,
      }));
    },

    async incident(id, orgId, now) {
      const org = orgFilter(orgId, 'm.organization_id');
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT i.id FROM incidents i JOIN monitors m ON m.id = i.monitor_id
         WHERE i.id = ? AND (i.resolved_at IS NULL OR i.resolved_at > ?)${org.sql}`,
        [id, new Date(now.getTime() - RESOLVED_SHOWN_MS), ...org.values],
      );
      return rows[0] ? { id: Number(rows[0].id) } : null;
    },

    async acknowledgeIncident(id, userId, now) {
      const [result] = await pool.query(
        'UPDATE incidents SET acknowledged_at = ?, acknowledged_by_user_id = ? WHERE id = ? AND resolved_at IS NULL AND acknowledged_at IS NULL',
        [now, userId, id],
      );
      return (result as { affectedRows: number }).affectedRows === 1;
    },

    async addIncidentUpdate(u, now) {
      // The bump goes first, so a failed insert visibly rolls it back.
      await inTransaction(pool, async (conn) => {
        await bumpStatusVersion(conn);
        await conn.query(
          'INSERT INTO incident_updates (incident_id, author_user_id, stage, body, created_at) VALUES (?, ?, ?, ?, ?)',
          [u.incidentId, u.userId, u.stage, u.body, now],
        );
      });
    },

    async maintenanceList(orgId, now) {
      const org = orgFilter(orgId, 'm.organization_id');
      const [windows] = await pool.query<RowDataPacket[]>(
        `SELECT w.id, w.monitor_id, w.starts_at, w.ends_at, w.source
         FROM maintenance_windows w JOIN monitors m ON m.id = w.monitor_id
         WHERE w.ends_at > ?${org.sql}
         ORDER BY w.starts_at, w.id`,
        [now, ...org.values],
      );
      const [schedules] = await pool.query<RowDataPacket[]>(
        `SELECT s.id, s.monitor_id, ${SCHEDULE_COLUMNS}
         FROM maintenance_schedules s JOIN monitors m ON m.id = s.monitor_id
         WHERE s.ended_at IS NULL${org.sql}
         ORDER BY s.id`,
        org.values,
      );
      const ids = [...new Set([...windows, ...schedules].map((r) => Number(r.monitor_id)))];
      if (ids.length === 0) return [];
      const [monitors] = await pool.query<RowDataPacket[]>(
        `SELECT m.id, m.name, o.name AS org_name FROM monitors m JOIN organizations o ON o.id = m.organization_id
         WHERE m.id IN (?) ORDER BY o.id, m.id`,
        [ids],
      );
      return monitors.map((m) => ({
        organization: m.org_name as string,
        monitorId: Number(m.id),
        monitor: m.name as string,
        windows: windows.filter((w) => Number(w.monitor_id) === Number(m.id)).map((w) => ({
          id: Number(w.id), startsAt: w.starts_at as Date, endsAt: w.ends_at as Date, source: w.source as 'scheduled' | 'quick',
        })),
        schedules: schedules.filter((r) => Number(r.monitor_id) === Number(m.id)).map((r) => ({ id: Number(r.id), ...toSchedule(r) })),
      }));
    },

    scheduleMaintenance(w) {
      return scheduleMaintenance(pool, clock, w);
    },

    addMaintenanceSchedule(s) {
      return addMaintenanceSchedule(pool, clock, s);
    },

    async maintenanceWindow(id, orgId) {
      const org = orgFilter(orgId, 'm.organization_id');
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT w.id, w.starts_at, w.source, m.name FROM maintenance_windows w JOIN monitors m ON m.id = w.monitor_id
         WHERE w.id = ?${org.sql}`,
        [id, ...org.values],
      );
      return rows[0]
        ? { id: Number(rows[0].id), monitor: rows[0].name as string, startsAt: rows[0].starts_at as Date, source: rows[0].source }
        : null;
    },

    deleteUpcomingMaintenance(id, now) {
      return deleteUpcomingWindow(pool, { now: () => now }, id);
    },

    async maintenanceSchedule(id, orgId) {
      const org = orgFilter(orgId, 'm.organization_id');
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT s.id, m.name FROM maintenance_schedules s JOIN monitors m ON m.id = s.monitor_id
         WHERE s.id = ? AND s.ended_at IS NULL${org.sql}`,
        [id, ...org.values],
      );
      return rows[0] ? { id: Number(rows[0].id), monitor: rows[0].name as string } : null;
    },

    endMaintenanceSchedule(id, now) {
      return endMaintenanceSchedule(pool, { now: () => now }, id);
    },
  };
}
