import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { inTransaction } from '../admin/store.js';
import type { RollupStore } from './job.js';

// The check roll-ups in MySQL (D-011, D-045). Values go in as `?`.
// A roll is recounted from its source and replaces the stored row, never adds to it; the progress
// row is locked FOR UPDATE, so two runs roll one after the other and the second finds it moved.

const affected = (result: unknown) => (result as { affectedRows: number }).affectedRows;

/** Scheduled checks only: a confirmation repeats the other worker's failure (D-027). */
const ROLL_HOURS = `
  INSERT INTO check_rollups_hourly
    (monitor_id, hour_start, checks, failed, latency_count, latency_sum_ms, latency_max_ms, first_checked_at)
  SELECT * FROM (
    SELECT monitor_id, DATE_FORMAT(checked_at, '%Y-%m-%d %H:00:00') AS hour_start, COUNT(*) AS checks,
           SUM(outcome = 'down') AS failed, COUNT(latency_ms) AS latency_count,
           COALESCE(SUM(latency_ms), 0) AS latency_sum_ms, MAX(latency_ms) AS latency_max_ms,
           MIN(checked_at) AS first_checked_at
    FROM checks
    WHERE kind = 'scheduled' AND checked_at >= ? AND checked_at < ?
    GROUP BY monitor_id, hour_start
  ) AS r
  ON DUPLICATE KEY UPDATE checks = r.checks, failed = r.failed, latency_count = r.latency_count,
    latency_sum_ms = r.latency_sum_ms, latency_max_ms = r.latency_max_ms, first_checked_at = r.first_checked_at`;

const ROLL_DAYS = `
  INSERT INTO check_rollups_daily
    (monitor_id, day, checks, failed, latency_count, latency_sum_ms, latency_max_ms, first_checked_at)
  SELECT * FROM (
    SELECT monitor_id, DATE(hour_start) AS day, SUM(checks) AS checks, SUM(failed) AS failed,
           SUM(latency_count) AS latency_count, SUM(latency_sum_ms) AS latency_sum_ms,
           MAX(latency_max_ms) AS latency_max_ms, MIN(first_checked_at) AS first_checked_at
    FROM check_rollups_hourly
    WHERE hour_start >= ? AND hour_start < ?
    GROUP BY monitor_id, day
  ) AS r
  ON DUPLICATE KEY UPDATE checks = r.checks, failed = r.failed, latency_count = r.latency_count,
    latency_sum_ms = r.latency_sum_ms, latency_max_ms = r.latency_max_ms, first_checked_at = r.first_checked_at`;

/** Runs `sql` over [from, to) and moves `column` to `to`, only when the locked row still has `from`. */
async function roll(pool: Pool, column: 'hourly_until' | 'daily_until', sql: string, from: Date, to: Date): Promise<boolean> {
  let moved = false;
  await inTransaction(pool, async (conn: PoolConnection) => {
    const [[state]] = await conn.query<RowDataPacket[]>(`SELECT ${column} AS until FROM rollup_state WHERE id = 1 FOR UPDATE`);
    if (!state?.until || (state.until as Date).getTime() !== from.getTime()) return;
    await conn.query(sql, [from, to]);
    await conn.query(`UPDATE rollup_state SET ${column} = ? WHERE id = 1`, [to]);
    moved = true;
  });
  return moved;
}

export function mysqlRollupStore(pool: Pool): RollupStore {
  return {
    async progress() {
      const [[row]] = await pool.query<RowDataPacket[]>('SELECT hourly_until, daily_until FROM rollup_state WHERE id = 1');
      return { hourlyUntil: (row?.hourly_until as Date | null) ?? null, dailyUntil: (row?.daily_until as Date | null) ?? null };
    },

    async firstCheckAt() {
      const [[row]] = await pool.query<RowDataPacket[]>('SELECT MIN(checked_at) AS first_at FROM checks');
      return (row?.first_at as Date | null) ?? null;
    },

    async start(start) {
      await pool.query(
        'UPDATE rollup_state SET hourly_until = ?, daily_until = ? WHERE id = 1 AND hourly_until IS NULL',
        [start, start],
      );
    },

    rollHours: (from, to) => roll(pool, 'hourly_until', ROLL_HOURS, from, to),

    rollDays: (from, to) => roll(pool, 'daily_until', ROLL_DAYS, from, to),

    async deleteRaw(before, limit) {
      // A scheduled check's confirmations go with it (ON DELETE CASCADE, migration 0004).
      const [result] = await pool.query('DELETE FROM checks WHERE checked_at < ? ORDER BY checked_at LIMIT ?', [before, limit]);
      return affected(result);
    },

    async pruneHourly(before) {
      const [result] = await pool.query('DELETE FROM check_rollups_hourly WHERE hour_start < ?', [before]);
      return affected(result);
    },
  };
}
