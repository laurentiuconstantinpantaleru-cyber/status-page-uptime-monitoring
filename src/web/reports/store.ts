import type { Pool, RowDataPacket } from 'mysql2/promise';
import { loadMaintenance, type Queryable } from '../../db/maintenance.js';
import type { ReportInput } from '../../shared/report.js';
import { utcMonth } from '../../shared/uptime.js';
import { dataSince } from '../status/model.js';
import type { ReportStore } from './job.js';

// The monthly reports in MySQL (D-019, D-041). Values go in as `?`.

/** A claim to email a report older than this is taken to be from a send that crashed. */
const CLAIM_MS = 60 * 60 * 1000;

const affected = (result: unknown) => (result as { affectedRows: number }).affectedRows;

export function mysqlReportStore(pool: Pool): ReportStore {
  return {
    async organizations() {
      const [rows] = await pool.query<RowDataPacket[]>('SELECT id, name FROM organizations ORDER BY id');
      return rows.map((r) => ({ id: Number(r.id), name: r.name as string }));
    },

    async loadMonth(orgId, year, month, now) {
      // One snapshot: the roll-up job deletes raw checks once their day is rolled (D-045), so the
      // split between roll-ups and raw checks must be read with the rows it splits.
      const conn = await pool.getConnection();
      try {
        await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
        const input = await loadMonthIn(conn, orgId, year, month, now);
        await conn.query('COMMIT');
        return input;
      } catch (error) {
        await conn.query('ROLLBACK');
        throw error;
      } finally {
        conn.release();
      }
    },

    async reportState(orgId, month) {
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT emailed_at FROM monthly_reports WHERE organization_id = ? AND month = ?', [orgId, month]);
      return rows[0] ? { emailed: rows[0].emailed_at !== null } : null;
    },

    async saveReport(orgId, month, pdf, now) {
      try {
        await pool.query('INSERT INTO monthly_reports (organization_id, month, pdf, generated_at) VALUES (?, ?, ?, ?)', [orgId, month, pdf, now]);
        return true;
      } catch (error) {
        if ((error as { code?: string }).code === 'ER_DUP_ENTRY') return false;
        throw error;
      }
    },

    async storedReport(orgId, month) {
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT pdf FROM monthly_reports WHERE organization_id = ? AND month = ?', [orgId, month]);
      return rows[0] ? (rows[0].pdf as Buffer) : null;
    },

    async claimEmail(orgId, month, now) {
      // One UPDATE decides who sends: a second caller finds sending_at already set.
      const [result] = await pool.query(
        `UPDATE monthly_reports SET sending_at = ?
         WHERE organization_id = ? AND month = ? AND emailed_at IS NULL AND (sending_at IS NULL OR sending_at <= ?)`,
        [now, orgId, month, new Date(now.getTime() - CLAIM_MS)],
      );
      if (affected(result) !== 1) return null;
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT pdf FROM monthly_reports WHERE organization_id = ? AND month = ?', [orgId, month]);
      return rows[0].pdf as Buffer;
    },

    async markEmailed(orgId, month, now, emailedTo) {
      await pool.query(
        'UPDATE monthly_reports SET emailed_at = ?, emailed_to = ?, sending_at = NULL, last_error = NULL WHERE organization_id = ? AND month = ?',
        [now, emailedTo, orgId, month],
      );
    },

    async releaseEmail(orgId, month, error) {
      await pool.query(
        'UPDATE monthly_reports SET sending_at = NULL, last_error = ? WHERE organization_id = ? AND month = ?',
        [error, orgId, month],
      );
    },

    async list(orgId) {
      const only = orgId === null ? '' : ' WHERE id = ?';
      const [orgs] = await pool.query<RowDataPacket[]>(`SELECT id, name, created_at FROM organizations${only} ORDER BY id`, orgId === null ? [] : [orgId]);
      const ids = orgs.map((o) => Number(o.id));
      const [reports] = ids.length
        ? await pool.query<RowDataPacket[]>(
          'SELECT organization_id, month, emailed_at, emailed_to, last_error FROM monthly_reports WHERE organization_id IN (?) ORDER BY month DESC',
          [ids],
        )
        : [[] as RowDataPacket[]];
      return orgs.map((o) => ({
        id: Number(o.id),
        name: o.name as string,
        createdAt: o.created_at as Date,
        reports: reports.filter((r) => Number(r.organization_id) === Number(o.id)).map((r) => ({
          month: r.month as string,
          emailedAt: r.emailed_at as Date | null,
          emailedTo: r.emailed_to === null ? null : Number(r.emailed_to),
          lastError: r.last_error as string | null,
        })),
      }));
    },

    async orgAdminEmails(orgId) {
      const [rows] = await pool.query<RowDataPacket[]>(
        "SELECT email FROM users WHERE organization_id = ? AND role = 'org_admin' ORDER BY id", [orgId]);
      return rows.map((r) => r.email as string);
    },
  };
}

/** The month's rows of one organization, read through `db` (one snapshot, see loadMonth). */
async function loadMonthIn(db: Queryable, orgId: number, year: number, month: number, now: Date): Promise<ReportInput | null> {
  const [orgs] = await db.query<RowDataPacket[]>('SELECT name FROM organizations WHERE id = ?', [orgId]);
  if (!orgs[0]) return null;
  const { from, to } = utcMonth(year, month);
  const [monitors] = await db.query<RowDataPacket[]>(
    // A retired monitor is listed for a month that starts before it was retired (D-056).
    'SELECT id, name, url, created_at FROM monitors WHERE organization_id = ? AND (retired_at IS NULL OR retired_at > ?) ORDER BY id',
    [orgId, from],
  );
  const ids = monitors.map((m) => Number(m.id));
  const none = [[] as RowDataPacket[]] as const;
  // Days before daily_until are read from the daily roll-ups, the rest from raw checks (D-045, Q-023).
  const [[state]] = await db.query<RowDataPacket[]>('SELECT daily_until FROM rollup_state WHERE id = 1');
  const dailyUntil = (state?.daily_until as Date | null) ?? null;
  const split = new Date(Math.min(Math.max(dailyUntil?.getTime() ?? 0, from.getTime()), to.getTime()));
  const [firsts] = ids.length
    ? await db.query<RowDataPacket[]>(
      `SELECT monitor_id, MIN(first_at) AS first_at FROM (
         SELECT monitor_id, MIN(checked_at) AS first_at FROM checks WHERE monitor_id IN (?) GROUP BY monitor_id
         UNION ALL
         SELECT monitor_id, MIN(first_checked_at) FROM check_rollups_daily WHERE monitor_id IN (?) GROUP BY monitor_id
       ) f GROUP BY monitor_id`,
      [ids, ids],
    )
    : none;
  // Scheduled checks only: a confirmation repeats a failure from the other worker (D-027).
  const [rawLatency] = ids.length
    ? await db.query<RowDataPacket[]>(
      `SELECT monitor_id, SUM(latency_ms) AS sum_ms, COUNT(*) AS n FROM checks
       WHERE monitor_id IN (?) AND kind = 'scheduled' AND latency_ms IS NOT NULL AND checked_at >= ? AND checked_at < ?
       GROUP BY monitor_id`,
      [ids, split, to],
    )
    : none;
  const [rolledLatency] = ids.length && split > from
    ? await db.query<RowDataPacket[]>(
      `SELECT monitor_id, SUM(latency_sum_ms) AS sum_ms, SUM(latency_count) AS n FROM check_rollups_daily
       WHERE monitor_id IN (?) AND day >= ? AND day < ?
       GROUP BY monitor_id`,
      [ids, from, split],
    )
    : none;
  const [incidents] = ids.length
    ? await db.query<RowDataPacket[]>(
      `SELECT monitor_id, started_at, resolved_at, cause FROM incidents
       WHERE monitor_id IN (?) AND started_at < ? AND (resolved_at IS NULL OR resolved_at > ?)
       ORDER BY started_at, id`,
      [ids, to, from],
    )
    : none;
  const windows = await loadMaintenance(db, from, to, ids);

  const firstOf = new Map(firsts.map((r) => [Number(r.monitor_id), r.first_at as Date]));
  const sums = new Map<number, { sumMs: number; n: number }>();
  for (const r of [...rawLatency, ...rolledLatency]) {
    const id = Number(r.monitor_id);
    const sum = sums.get(id) ?? { sumMs: 0, n: 0 };
    sums.set(id, { sumMs: sum.sumMs + Number(r.sum_ms), n: sum.n + Number(r.n) });
  }
  const latencyOf = new Map([...sums].filter(([, s]) => s.n > 0).map(([id, s]) => [id, { meanMs: s.sumMs / s.n, checks: s.n }]));
  return {
    organization: orgs[0].name as string,
    year,
    month,
    monitors: monitors.map((m) => {
      const id = Number(m.id);
      return {
        name: m.name as string,
        url: m.url as string,
        historyStart: dataSince({ firstCheckAt: firstOf.get(id) ?? null, createdAt: m.created_at as Date }, now),
        incidents: incidents
          .filter((i) => Number(i.monitor_id) === id)
          .map((i) => ({ startedAt: i.started_at as Date, resolvedAt: i.resolved_at as Date | null, cause: i.cause as string })),
        maintenance: windows.get(id) ?? [],
        latency: latencyOf.get(id) ?? null,
      };
    }),
  };
}
