import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { connect, createPool } from '../../src/db/connection.js';
import { MIGRATIONS_DIR, migrate } from '../../src/db/migrate.js';
import { FakeClock } from '../../src/shared/clock.js';
import { loadStatusData, readStatusVersion } from '../../src/web/status/data.js';
import { monitorStatus } from '../../src/web/status/model.js';
import {
  addMaintenanceSchedule,
  endMaintenanceSchedule,
  scheduleMaintenance,
  startQuickMaintenance,
} from '../../src/web/maintenance/store.js';
import type { CheckResult } from '../../src/worker/check.js';
import { MySqlStore } from '../../src/worker/store.js';
import { mysqlAdminStore } from '../../src/web/admin/store.js';
import { hashPassword } from '../../src/web/auth/password.js';
import { createUser, mysqlAuthStore } from '../../src/web/auth/store.js';
import { recordCheck } from '../../src/worker/worker.js';
import { hashSecret, newApiKey } from '../../src/web/api/keys.js';
import type { NewMonitor } from '../../src/web/api/monitor-input.js';
import { createApiKey, mysqlApiStore } from '../../src/web/api/store.js';
import { mysqlReportStore } from '../../src/web/reports/store.js';
import { loadMaintenance } from '../../src/db/maintenance.js';
import { parseSchedule } from '../../src/web/admin/maintenance.js';
import { uptime } from '../../src/shared/uptime.js';
import { createContact, mysqlAlertStore, mysqlTlsWarningStore } from '../../src/web/alerts/store.js';
import { mysqlAckStore } from '../../src/web/alerts/ack.js';
import { runRollups } from '../../src/web/rollups/job.js';
import { mysqlRollupStore } from '../../src/web/rollups/store.js';

// Integration tests against a real MySQL 8. CI always sets TEST_DATABASE_URL.
// The database is wiped, so its name must end in `_test`.
const url = process.env.TEST_DATABASE_URL;
if (!url) {
  process.stderr.write('TEST_DATABASE_URL is not set: skipping the MySQL schema tests.\n');
}

const T0 = new Date('2026-11-01T02:00:00.123Z');

async function rows<T = RowDataPacket>(conn: Connection, sql: string, params: unknown[] = []): Promise<T[]> {
  const [result] = await conn.query<RowDataPacket[]>(sql, params);
  return result as T[];
}

async function insertId(conn: Connection, sql: string, params: unknown[]): Promise<number> {
  const [result] = await conn.query(sql, params);
  return (result as { insertId: number }).insertId;
}

describe.skipIf(!url)('MySQL schema', () => {
  let conn: Connection;
  let firstRun: string[];
  let orgId: number;
  let monitorId: number;
  let workerId: number;

  beforeAll(async () => {
    conn = await connect(url!, { multipleStatements: true });
    const [[{ db }]] = await conn.query<RowDataPacket[]>('SELECT DATABASE() AS db');
    if (typeof db !== 'string' || !db.endsWith('_test')) {
      throw new Error(`Refusing to wipe database "${db}": its name must end in _test`);
    }
    const tables = await rows<{ name: string }>(
      conn,
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()',
    );
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { name } of tables) {
      await conn.query(`DROP TABLE \`${name}\``);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    firstRun = await migrate(conn, MIGRATIONS_DIR, new FakeClock(T0));

    orgId = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [
      'test-org',
      'Test Org',
      T0,
      T0,
    ]);
    monitorId = await insertId(
      conn,
      `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
       VALUES (?, 'Test', 'https://example.test/', 10000, 1, ?, ?)`,
      [orgId, T0, T0],
    );
    workerId = await insertId(conn, 'INSERT INTO workers (name, created_at) VALUES (?, ?)', ['worker-test', T0]);
  });

  afterAll(async () => {
    await conn?.end();
  });

  it('applies every migration on an empty database and records it', async () => {
    expect(firstRun).toEqual([
      '0001_initial_schema.sql',
      '0002_seed_local_businesses.sql',
      '0003_status_version.sql',
      '0004_check_confirmations.sql',
      '0005_worker_faults.sql',
      '0006_maintenance_schedules.sql',
      '0007_auth.sql',
      '0008_monthly_reports.sql',
      '0009_checks_latency_index.sql',
      '0010_alerts.sql',
      '0011_seed_student_projects.sql',
      '0012_check_rollups.sql',
      '0013_seed_more_student_projects.sql',
      '0014_public_organizations.sql',
      '0015_seed_student_projects_unispace_camin_arhivar.sql',
      '0016_tls_warnings.sql',
      '0017_seed_student_projects_fidelizare_voluntrack.sql',
      '0018_student_projects_own_organizations.sql',
      '0019_seed_student_project_p21_facturare.sql',
      '0020_monitor_retired_at.sql',
      '0021_retire_arhivar.sql',
    ]);

    const applied = await rows<{ version: string; applied_at: Date }>(
      conn,
      'SELECT version, applied_at FROM schema_migrations ORDER BY version',
    );
    expect(applied.map((r) => r.version)).toEqual(firstRun);
    expect(applied[0].applied_at.toISOString()).toBe(T0.toISOString());
  });

  it('does nothing on a second run', async () => {
    expect(await migrate(conn, MIGRATIONS_DIR, new FakeClock(T0))).toEqual([]);
  });

  it('runs every session in UTC and keeps milliseconds', async () => {
    const [[{ tz }]] = await conn.query<RowDataPacket[]>('SELECT @@session.time_zone AS tz');
    expect(tz).toBe('+00:00');

    const id = await insertId(conn, 'INSERT INTO workers (name, created_at) VALUES (?, ?)', ['worker-ms', T0]);
    const [[row]] = await conn.query<RowDataPacket[]>(
      "SELECT created_at, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s.%f') AS raw FROM workers WHERE id = ?",
      [id],
    );
    expect((row.created_at as Date).toISOString()).toBe('2026-11-01T02:00:00.123Z');
    expect(row.raw).toBe('2026-11-01 02:00:00.123000');
  });

  it('rejects a check for a monitor that does not exist', async () => {
    await expect(
      conn.query(
        "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome) VALUES (?, ?, ?, 'scheduled', 'up')",
        [999999, workerId, T0],
      ),
    ).rejects.toThrow(/foreign key/i);
  });

  it('checks a monitor every 5 minutes when no interval is given (D-016)', async () => {
    const id = await insertId(
      conn,
      `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
       VALUES (?, 'default-interval', 'https://example.test/', 10000, 0, ?, ?)`,
      [orgId, T0, T0],
    );

    const [monitor] = await rows<{ interval_minutes: number }>(conn, 'SELECT interval_minutes FROM monitors WHERE id = ?', [id]);
    expect(monitor.interval_minutes).toBe(5);
  });

  it('accepts check intervals from 1 to 60 minutes only', async () => {
    const insert = (interval: number) =>
      conn.query(
        `INSERT INTO monitors (organization_id, name, url, interval_minutes, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, ?, 'https://example.test/', ?, 10000, 0, ?, ?)`,
        [orgId, `interval-${interval}`, interval, T0, T0],
      );

    await expect(insert(0)).rejects.toThrow(/check constraint/i);
    await expect(insert(61)).rejects.toThrow(/check constraint/i);
    await expect(insert(1)).resolves.toBeDefined();
    await expect(insert(60)).resolves.toBeDefined();
  });

  it('allows at most one open incident per monitor', async () => {
    const open = (startedAt: Date) =>
      conn.query("INSERT INTO incidents (monitor_id, started_at, cause) VALUES (?, ?, 'timeout')", [
        monitorId,
        startedAt,
      ]);

    const [first] = await open(T0);
    await expect(open(new Date(T0.getTime() + 60_000))).rejects.toThrow(/duplicate/i);

    await conn.query('UPDATE incidents SET resolved_at = ? WHERE id = ?', [
      new Date(T0.getTime() + 120_000),
      (first as { insertId: number }).insertId,
    ]);
    await expect(open(new Date(T0.getTime() + 180_000))).resolves.toBeDefined();
  });

  it('ties global admins to no organization and everyone else to one', async () => {
    const insert = (email: string, organizationId: number | null, role: string) =>
      conn.query(
        'INSERT INTO users (organization_id, email, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)',
        [organizationId, email, 'Test', role, T0],
      );

    await expect(insert('a@example.test', orgId, 'global_admin')).rejects.toThrow(/check constraint/i);
    await expect(insert('b@example.test', null, 'member')).rejects.toThrow(/check constraint/i);
    await expect(insert('c@example.test', null, 'global_admin')).resolves.toBeDefined();
    await expect(insert('d@example.test', orgId, 'org_admin')).resolves.toBeDefined();
  });

  it('seeds the two local businesses that gave consent', async () => {
    const seeded = await rows(
      conn,
      `SELECT o.slug, o.name AS org_name, m.url, m.interval_minutes, m.expected_status, m.timeout_ms,
              m.check_tls, m.keyword, m.latency_threshold_ms
       FROM monitors m JOIN organizations o ON o.id = m.organization_id
       WHERE o.slug IN ('hug-the-mug', 'cafe-wien')
       ORDER BY o.slug`,
    );

    expect(seeded).toEqual([
      {
        slug: 'cafe-wien',
        org_name: 'Cafe Wien Sibiu',
        url: 'http://cafewien.ro/',
        interval_minutes: 5,
        expected_status: 200,
        timeout_ms: 10000,
        check_tls: 0,
        keyword: null,
        latency_threshold_ms: null,
      },
      {
        slug: 'hug-the-mug',
        org_name: 'Hug The Mug',
        url: 'https://hugthemug.ro/',
        interval_minutes: 5,
        expected_status: 200,
        timeout_ms: 10000,
        check_tls: 1,
        keyword: null,
        latency_threshold_ms: null,
      },
    ]);
  });

  // Since 0018 every student project has its own organization (D-054), so the seed tests
  // find their monitors by url and expect the project's organization.
  const projectMonitors = (urls: string[]) =>
    rows(
      conn,
      `SELECT o.slug, o.name AS org_name, m.name, m.url, m.interval_minutes, m.expected_status, m.timeout_ms,
              m.check_tls, m.keyword, m.latency_threshold_ms
       FROM monitors m JOIN organizations o ON o.id = m.organization_id
       WHERE m.url IN (?)
       ORDER BY m.id`,
      [urls],
    );
  const projectMonitor = (slug: string, name: string, url: string, keyword: string | null, checkTls = 1) => ({
    slug,
    org_name: name,
    name,
    url,
    interval_minutes: 5,
    expected_status: 200,
    timeout_ms: 30000,
    check_tls: checkTls,
    keyword,
    latency_threshold_ms: null,
  });
  const PROJECTS = [
    projectMonitor('peer-review', 'Peer review', 'https://peer-review-double-blind-pentru-proiecte.onrender.com/', 'Peer review'),
    projectMonitor('p23-sneaker-price-monitor', 'P23 Sneaker Price Monitor', 'https://pricemonitor-ma.onrender.com/catalog', 'PriceMonitor'),
    projectMonitor('studride', 'StudRide', 'https://proiectweb1-production.up.railway.app/', 'StudRide'),
    projectMonitor('portal-practica-inginerie', 'Portal Practică Inginerie', 'https://internshipportalwebapp-production.up.railway.app/', 'Portal Practică'),
    projectMonitor('web2-lab-demo', 'web2-lab-demo', 'https://web2-lab-demo.onrender.com/', null),
    projectMonitor('evaluare-digitala', 'Evaluare Digitală', 'https://exam-platform-web-ip0s.onrender.com/', 'Evaluare Digitală'),
    projectMonitor('unispace', 'UniSpace', 'https://unispace-ulbs.duckdns.org/', 'UniSpace'),
    projectMonitor('app-camin', 'App Cămin', 'https://app-camin-rehearsal.vercel.app/', 'Căminul Meu'),
    projectMonitor('arhivar', 'Arhivar', 'http://arhivar.swedencentral.cloudapp.azure.com/', 'Arhivă digitală', 0),
    projectMonitor('fidelizare-poiana-avrigului', 'Fidelizare Poiana Avrigului', 'https://fidelizare-poianaavrigului.duckdns.org/', 'Poiana Avrigului'),
    projectMonitor('voluntrack', 'VolunTrack', 'https://voluntrack.dev/', 'VolunTrack'),
  ];
  const seededProjects = (from: number, to: number) => {
    const expected = PROJECTS.slice(from, to);
    return { expected, actual: () => projectMonitors(expected.map((p) => p.url)) };
  };

  it('seeds the student projects that gave consent (0011), each now in its own organization', async () => {
    const { expected, actual } = seededProjects(0, 3);
    expect(await actual()).toEqual(expected);
  });

  it('seeds three more consenting student projects (0013), each now in its own organization', async () => {
    const { expected, actual } = seededProjects(3, 6);
    expect(await actual()).toEqual(expected);
  });

  it('seeds UniSpace, App Cămin and Arhivar (0015), Arhivar without TLS, each now in its own organization', async () => {
    const { expected, actual } = seededProjects(6, 9);
    expect(await actual()).toEqual(expected);
  });

  it('seeds Fidelizare Poiana Avrigului and VolunTrack (0017), each now in its own organization', async () => {
    const { expected, actual } = seededProjects(9, 11);
    expect(await actual()).toEqual(expected);
  });

  describe('a student project per organization (0018, D-054)', () => {
    const MOVE = '0018_student_projects_own_organizations.sql';
    const runMove = async () => conn.query(await readFile(join(MIGRATIONS_DIR, MOVE), 'utf8'));
    const orgOf = async (slug: string) => {
      const [[org]] = await conn.query<RowDataPacket[]>(
        'SELECT id, is_public, escalation_timeout_minutes FROM organizations WHERE slug = ?',
        [slug],
      );
      return org;
    };

    it('gives each of the 11 projects its own organization and leaves student-projects empty and not public', async () => {
      expect(await projectMonitors(PROJECTS.map((p) => p.url))).toEqual(PROJECTS);
      const student = await orgOf('student-projects');
      expect(student.is_public).toBe(0);
      const [[{ remaining }]] = await conn.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS remaining FROM monitors WHERE organization_id = ?',
        [student.id],
      );
      expect(remaining).toBe(0);
      for (const p of PROJECTS) {
        // Arhivar is retired by 0021, which also takes its page down (D-056).
        expect(await orgOf(p.slug)).toMatchObject({
          is_public: p.slug === 'arhivar' ? 0 : 1, escalation_timeout_minutes: student.escalation_timeout_minutes,
        });
      }
    });

    it('moves a monitor with its checks, incidents and alerts and copies the contacts once', async () => {
      const student = await orgOf('student-projects');
      const [[moved]] = await conn.query<RowDataPacket[]>('SELECT id FROM monitors WHERE url = ?', ['https://voluntrack.dev/']);
      const monitor = Number(moved.id);
      await conn.query('UPDATE monitors SET organization_id = ? WHERE id = ?', [student.id, monitor]);
      const telegram = await insertId(
        conn,
        "INSERT INTO alert_contacts (organization_id, name, channel, address, priority, created_at) VALUES (?, 'Owner', 'telegram', '100', 'primary', ?)",
        [student.id, T0],
      );
      await conn.query(
        "INSERT INTO alert_contacts (organization_id, name, channel, address, priority, created_at) VALUES (?, 'Owner', 'email', 'owner@example.test', 'secondary', ?)",
        [student.id, T0],
      );
      const check = await insertId(
        conn,
        "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome) VALUES (?, ?, ?, 'scheduled', 'down')",
        [monitor, workerId, T0],
      );
      const incident = await insertId(conn, "INSERT INTO incidents (monitor_id, started_at, cause, http_status) VALUES (?, ?, 'http_5xx', 503)", [
        monitor,
        T0,
      ]);
      await conn.query("INSERT INTO incident_alerts (incident_id, kind, contact_id, created_at, sent_at) VALUES (?, 'opened', ?, ?, ?)", [
        incident,
        telegram,
        T0,
        T0,
      ]);

      await runMove();
      await runMove();

      const voluntrack = await orgOf('voluntrack');
      const [[after]] = await conn.query<RowDataPacket[]>('SELECT organization_id FROM monitors WHERE id = ?', [monitor]);
      expect(Number(after.organization_id)).toBe(Number(voluntrack.id));
      const [[kept]] = await conn.query<RowDataPacket[]>(
        `SELECT (SELECT COUNT(*) FROM checks WHERE id = ? AND monitor_id = ?) AS checks,
                (SELECT COUNT(*) FROM incidents WHERE id = ? AND monitor_id = ?) AS incidents,
                (SELECT COUNT(*) FROM incident_alerts WHERE incident_id = ? AND contact_id = ?) AS alerts`,
        [check, monitor, incident, monitor, incident, telegram],
      );
      expect(kept).toEqual({ checks: 1, incidents: 1, alerts: 1 });

      for (const p of PROJECTS) {
        const contacts = await rows(
          conn,
          `SELECT c.name, c.channel, c.address, c.priority FROM alert_contacts c JOIN organizations o ON o.id = c.organization_id
           WHERE o.slug = ? ORDER BY c.channel`,
          [p.slug],
        );
        expect(contacts).toEqual([
          { name: 'Owner', channel: 'email', address: 'owner@example.test', priority: 'secondary' },
          { name: 'Owner', channel: 'telegram', address: '100', priority: 'primary' },
        ]);
      }
      const [[{ orgs }]] = await conn.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS orgs FROM organizations WHERE slug IN (?)',
        [PROJECTS.map((p) => p.slug)],
      );
      expect(orgs).toBe(11);
    });
  });

  describe('P21 Facturare in its own organization (0019, D-054)', () => {
    const SEED = '0019_seed_student_project_p21_facturare.sql';
    const runSeed = async () => conn.query(await readFile(join(MIGRATIONS_DIR, SEED), 'utf8'));
    const P21 = projectMonitor('p21-facturare', 'P21 Facturare', 'https://p21-facturare.spaincentral.cloudapp.azure.com/', 'Facturare');

    it('seeds P21 Facturare at its https url with TLS, in a public organization with the escalation timeout of student-projects', async () => {
      expect(await projectMonitors([P21.url])).toEqual([P21]);
      const [[org]] = await conn.query<RowDataPacket[]>(
        `SELECT o.is_public, o.escalation_timeout_minutes AS timeout, s.escalation_timeout_minutes AS student_timeout
         FROM organizations o JOIN organizations s ON s.slug = 'student-projects' WHERE o.slug = 'p21-facturare'`,
      );
      expect(org.is_public).toBe(1);
      expect(org.timeout).toBe(org.student_timeout);
    });

    it('copies the contacts of student-projects once and adds nothing on a second run', async () => {
      const [[student]] = await conn.query<RowDataPacket[]>("SELECT id FROM organizations WHERE slug = 'student-projects'");
      await conn.query(
        "INSERT INTO alert_contacts (organization_id, name, channel, address, priority, created_at) VALUES (?, 'Owner', 'telegram', '200', 'primary', ?)",
        [student.id, T0],
      );

      await runSeed();
      await runSeed();

      expect(await projectMonitors([P21.url])).toEqual([P21]);
      const contacts = await rows(
        conn,
        `SELECT c.name, c.channel, c.address, c.priority FROM alert_contacts c JOIN organizations o ON o.id = c.organization_id
         WHERE o.slug = 'p21-facturare' AND c.address = '200'`,
      );
      expect(contacts).toEqual([{ name: 'Owner', channel: 'telegram', address: '200', priority: 'primary' }]);
      const [[{ orgs }]] = await conn.query<RowDataPacket[]>("SELECT COUNT(*) AS orgs FROM organizations WHERE slug = 'p21-facturare'");
      expect(orgs).toBe(1);
    });
  });

  it('serves the main check and incident queries from their indexes', async () => {
    for (let i = 0; i < 5; i++) {
      await conn.query(
        "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome) VALUES (?, ?, ?, 'scheduled', 'up')",
        [monitorId, workerId, new Date(T0.getTime() + i * 60_000)],
      );
    }
    await conn.query('ANALYZE TABLE checks, incidents');

    const [[latest]] = await conn.query<RowDataPacket[]>(
      'EXPLAIN SELECT * FROM checks WHERE monitor_id = ? ORDER BY checked_at DESC LIMIT 2',
      [monitorId],
    );
    expect(latest.key).toBe('idx_checks_monitor_checked');

    const [[overlap]] = await conn.query<RowDataPacket[]>(
      `EXPLAIN SELECT * FROM incidents
       WHERE monitor_id = ? AND started_at < ? AND (resolved_at IS NULL OR resolved_at > ?)`,
      [monitorId, new Date('2026-12-01T00:00:00Z'), new Date('2026-11-01T00:00:00Z')],
    );
    expect(overlap.key).toBe('idx_incidents_monitor_started');
  });

  describe('status page data', () => {
    const NOW = new Date('2026-11-26T14:55:00.000Z');
    const MIN = 60_000;

    it('starts the status version at 0 and reads a bump (D-020)', async () => {
      expect(await readStatusVersion(conn)).toBe(0);

      await conn.query('UPDATE status_version SET version = version + 1 WHERE id = 1');

      expect(await readStatusVersion(conn)).toBe(1);
    });

    it('loads each monitor of an organization with what its status needs', async () => {
      const org = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        'status-org', 'Status Org', T0, T0,
      ]);
      const addMonitor = (name: string, threshold: number | null) =>
        insertId(
          conn,
          `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, latency_threshold_ms, created_at, updated_at)
           VALUES (?, ?, 'https://example.test/', 10000, 0, ?, ?, ?)`,
          [org, name, threshold, T0, T0],
        );
      const addCheck = (monitor: number, at: Date, latencyMs: number) =>
        conn.query(
          "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, latency_ms) VALUES (?, ?, ?, 'scheduled', 'up', ?)",
          [monitor, workerId, at, latencyMs],
        );

      await addMonitor('No checks yet', null);
      const slow = await addMonitor('Slow site', 100);
      const down = await addMonitor('Down site', null);
      const maint = await addMonitor('Site in maintenance', null);
      await addCheck(slow, new Date(NOW.getTime() - 10 * MIN), 80);
      await addCheck(slow, new Date(NOW.getTime() - 5 * MIN), 500);
      await addCheck(down, new Date(NOW.getTime() - 5 * MIN), 90);
      await addCheck(maint, new Date(NOW.getTime() - 5 * MIN), 90);
      await conn.query("INSERT INTO incidents (monitor_id, started_at, cause) VALUES (?, ?, 'timeout')", [
        down, new Date(NOW.getTime() - 50 * MIN),
      ]);
      await conn.query("INSERT INTO incidents (monitor_id, started_at, resolved_at, cause) VALUES (?, ?, ?, 'timeout')", [
        down, new Date('2026-06-01T10:00:00Z'), new Date('2026-06-01T11:00:00Z'),
      ]);
      await conn.query(
        "INSERT INTO maintenance_windows (monitor_id, starts_at, ends_at, source, created_at) VALUES (?, ?, ?, 'quick', ?)",
        [maint, new Date(NOW.getTime() - 15 * MIN), new Date(NOW.getTime() + 15 * MIN), T0],
      );

      const data = await loadStatusData(conn, NOW);
      const group = data.groups.find((g) => g.name === 'Status Org');

      expect(group?.monitors.map((m) => m.name)).toEqual(['No checks yet', 'Slow site', 'Down site', 'Site in maintenance']);
      expect(group?.monitors.map((m) => monitorStatus(m, NOW))).toEqual(['nodata', 'degraded', 'outage', 'maint']);
      const [noChecks, slowSite, downSite] = group!.monitors;
      expect(noChecks).toMatchObject({ firstCheckAt: null, lastCheck: null });
      expect(slowSite.firstCheckAt?.toISOString()).toBe(new Date(NOW.getTime() - 10 * MIN).toISOString());
      expect(slowSite.lastCheck?.latencyMs).toBe(500);
      expect(downSite.incidents).toHaveLength(1);
    });

    it('loads each incident with its cause and its updates, newest first, from the 90 days uptime needs', async () => {
      const org = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        'incident-org', 'Incident Org', T0, T0,
      ]);
      const site = await insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, 'Incident site', 'https://example.test/', 10000, 0, ?, ?)`,
        [org, T0, T0],
      );
      const addIncident = (startedAt: Date, resolvedAt: Date | null, cause: string) =>
        insertId(conn, 'INSERT INTO incidents (monitor_id, started_at, resolved_at, cause) VALUES (?, ?, ?, ?)', [
          site, startedAt, resolvedAt, cause,
        ]);
      // Ends 90 × 24 h before NOW plus 1 h: inside the 90-day uptime, before the first daily bar.
      const early = new Date(NOW.getTime() - 90 * 24 * 60 * MIN);
      await addIncident(new Date(early.getTime() - 60 * MIN), new Date(early.getTime() + 60 * MIN), 'dns');
      const open = await addIncident(new Date(NOW.getTime() - 50 * MIN), null, 'timeout');
      const addUpdate = (stage: string, body: string, createdAt: Date) =>
        conn.query('INSERT INTO incident_updates (incident_id, stage, body, created_at) VALUES (?, ?, ?, ?)', [
          open, stage, body, createdAt,
        ]);
      await addUpdate('investigating', 'Looking into it.', new Date(NOW.getTime() - 45 * MIN));
      await addUpdate('identified', 'Found it.', new Date(NOW.getTime() - 20 * MIN));

      const data = await loadStatusData(conn, NOW);
      const incidents = data.groups.find((g) => g.name === 'Incident Org')!.monitors[0].incidents;

      expect(incidents.map((i) => i.cause)).toEqual(['dns', 'timeout']);
      expect(incidents[0].updates).toEqual([]);
      expect(incidents[1].updates?.map((u) => [u.stage, u.body, u.createdAt.toISOString()])).toEqual([
        ['identified', 'Found it.', new Date(NOW.getTime() - 20 * MIN).toISOString()],
        ['investigating', 'Looking into it.', new Date(NOW.getTime() - 45 * MIN).toISOString()],
      ]);
    });

    it('lists organizations in the order they were created', async () => {
      const names = (await loadStatusData(conn, NOW)).groups.map((g) => g.name);

      expect(names.indexOf('Hug The Mug')).toBeLessThan(names.indexOf('Status Org'));
    });

    it('loads the response times of the last 24 hours from raw checks and of 30 days from the daily roll-ups, then raw checks (D-047)', async () => {
      const org = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['times-org', 'Times Org', T0, T0]);
      const site = await insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, 'Timed site', 'https://timed.example/', 10000, 0, ?, ?)`,
        [org, T0, T0],
      );
      const hour = new Date(Math.floor(NOW.getTime() / (60 * MIN)) * 60 * MIN);
      const today = new Date(Math.floor(NOW.getTime() / (24 * 60 * MIN)) * 24 * 60 * MIN);
      const check = (at: Date, kind: string, latency: number | null) =>
        conn.query('INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, latency_ms) VALUES (?, ?, ?, ?, ?, ?)',
          [site, workerId, at, kind, latency === null ? 'down' : 'up', latency]);
      await check(new Date(hour.getTime() - 50 * MIN), 'scheduled', 100); // the hour before this one
      await check(new Date(hour.getTime() - 40 * MIN), 'scheduled', 300);
      await check(new Date(hour.getTime() - 30 * MIN), 'confirmation', 9000); // not counted
      await check(new Date(hour.getTime() - 20 * MIN), 'scheduled', null); // no answer
      await check(new Date(hour.getTime() - 25 * 60 * MIN), 'scheduled', 700); // older than 24 hours
      // Three days ago is rolled; its raw checks are already gone.
      const rolledDay = new Date(today.getTime() - 3 * 24 * 60 * MIN);
      await conn.query(
        `INSERT INTO check_rollups_daily (monitor_id, day, checks, failed, latency_count, latency_sum_ms, latency_max_ms, first_checked_at)
         VALUES (?, ?, 288, 0, 288, 57600, 950, ?)`, [site, rolledDay, rolledDay]);
      await conn.query('UPDATE rollup_state SET hourly_until = ?, daily_until = ? WHERE id = 1', [new Date(rolledDay.getTime() + 24 * 60 * MIN), new Date(rolledDay.getTime() + 24 * 60 * MIN)]);
      try {
        const data = await loadStatusData(conn, NOW, 'times-org');
        const times = data!.groups[0].monitors[0].responseTimes!;
        const plain = (s: { start: Date; checks: number; answered: number; sumMs: number; maxMs: number | null }) =>
          [s.start.toISOString(), s.checks, s.answered, s.sumMs, s.maxMs];

        expect(times.hourly.map(plain)).toEqual([[new Date(hour.getTime() - 60 * MIN).toISOString(), 3, 2, 400, 300]]);
        expect(times.daily.map(plain)).toEqual([
          [rolledDay.toISOString(), 288, 288, 57600, 950],
          ...[...new Set([new Date(hour.getTime() - 25 * 60 * MIN), new Date(hour.getTime() - 50 * MIN)]
            .map((d) => Math.floor(d.getTime() / (24 * 60 * MIN)) * 24 * 60 * MIN))]
            .sort((x, y) => x - y)
            .map((day) => {
              const inDay = [[hour.getTime() - 25 * 60 * MIN, 700], [hour.getTime() - 50 * MIN, 100], [hour.getTime() - 40 * MIN, 300], [hour.getTime() - 20 * MIN, null]]
                .filter(([t]) => Math.floor((t as number) / (24 * 60 * MIN)) * 24 * 60 * MIN === day);
              const answered = inDay.filter(([, l]) => l !== null).map(([, l]) => l as number);
              return [new Date(day).toISOString(), inDay.length, answered.length, answered.reduce((a, b) => a + b, 0), Math.max(...answered)];
            }),
        ]);
      } finally {
        await conn.query('UPDATE rollup_state SET hourly_until = NULL, daily_until = NULL WHERE id = 1');
        await conn.query('DELETE FROM check_rollups_daily WHERE monitor_id = ?', [site]);
      }
    });

    it('loads one public organization by its slug; an unknown or internal one is null and left out of /status (D-046)', async () => {
      const [[{ isPublic }]] = await conn.query<RowDataPacket[]>("SELECT is_public AS isPublic FROM organizations WHERE slug = 'status-org'");
      expect(isPublic).toBe(1);

      const one = await loadStatusData(conn, NOW, 'status-org');
      expect(one?.organization).toBe('Status Org');
      expect(one?.groups.map((g) => g.name)).toEqual(['Status Org']);
      expect(one?.groups[0].monitors.map((m) => m.name)).toEqual(['No checks yet', 'Slow site', 'Down site', 'Site in maintenance']);
      expect(await loadStatusData(conn, NOW, 'no-such-org')).toBeNull();

      const hidden = await insertId(conn, 'INSERT INTO organizations (slug, name, is_public, created_at, updated_at) VALUES (?, ?, FALSE, ?, ?)', [
        'internal-org', 'Internal Org', T0, T0,
      ]);
      await conn.query(
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, 'Internal drill', 'https://drill.example/', 10000, 0, ?, ?)`,
        [hidden, T0, T0],
      );
      expect(await loadStatusData(conn, NOW, 'internal-org')).toBeNull();
      const all = await loadStatusData(conn, NOW);
      expect(all?.groups.map((g) => g.name)).not.toContain('Internal Org');
      expect(all?.organization).toBeUndefined();

      const empty = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        'empty-org', 'Empty Org', T0, T0,
      ]);
      expect(empty).toBeGreaterThan(0);
      expect(await loadStatusData(conn, NOW, 'empty-org')).toEqual({ organization: 'Empty Org', groups: [] });
    });
  });

  // Runs last: it bumps the status version that 'status page data' expects to start at 0.
  describe('worker store (D-027)', () => {
    const NOW = new Date('2026-11-26T16:00:00.000Z');
    const DOWN: CheckResult = {
      outcome: 'down',
      httpStatus: 503,
      latencyMs: 120,
      errorCause: 'http_5xx',
      slow: false,
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
    const store = () => new MySqlStore(pool);
    let pool: ReturnType<typeof createPool>;
    let monitor: number;
    let first: number;
    let second: number;
    const config = { latencyThresholdMs: null };

    beforeAll(async () => {
      pool = createPool(url!);
      const org = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        'worker-org', 'Worker Org', T0, T0,
      ]);
      monitor = await insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, 'Worker site', 'https://example.test/', 10000, 0, ?, ?)`,
        [org, T0, T0],
      );
      first = await store().registerWorker('worker-store-1', NOW);
      second = await store().registerWorker('worker-store-2', NOW);
    });

    afterAll(async () => {
      await pool?.end();
    });

    it('registers a worker once by name and moves its heartbeat', async () => {
      const later = new Date(NOW.getTime() + 10_000);

      expect(await store().registerWorker('worker-store-1', NOW)).toBe(first);
      await store().heartbeat(first, later);

      const workers = await store().listWorkers();
      expect(workers.find((w) => w.id === first)?.lastSeenAt?.toISOString()).toBe(later.toISOString());
    });

    it('rejects a second confirmation of the same check', async () => {
      const checkId = await insertId(
        conn,
        "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome) VALUES (?, ?, ?, 'scheduled', 'down')",
        [monitor, first, NOW],
      );
      const confirm = () =>
        conn.query(
          "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, confirms_check_id) VALUES (?, ?, ?, 'confirmation', 'down', ?)",
          [monitor, second, NOW, checkId],
        );

      await confirm();
      await expect(confirm()).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    });

    it('lists only unconfirmed down checks of the other workers since a time', async () => {
      const scheduled = (worker: number, at: Date) =>
        recordCheck(store(), { monitorId: monitor, workerId: worker, checkedAt: at, kind: 'scheduled', confirmsCheckId: null, result: DOWN }, config);
      await scheduled(first, new Date(NOW.getTime() + 60_000));
      await scheduled(second, new Date(NOW.getTime() + 60_000));
      await scheduled(first, new Date(NOW.getTime() - 10 * 60_000));

      const pending = await store().pendingConfirmations(second, NOW);

      expect(pending).toHaveLength(1);
      expect(pending[0].monitorId).toBe(monitor);
    });

    it('opens one incident and bumps the status version when two workers confirm at the same time', async () => {
      await conn.query('DELETE FROM checks WHERE monitor_id = ?', [monitor]);
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
      const add = (kind: 'scheduled' | 'confirmation', worker: number, checkedAt: Date, confirmsCheckId: number | null) =>
        recordCheck(store(), { monitorId: monitor, workerId: worker, checkedAt, kind, confirmsCheckId, result: DOWN }, config);
      const idOf = async (checkedAt: Date) =>
        (await rows<{ id: number }>(conn, "SELECT id FROM checks WHERE monitor_id = ? AND kind = 'scheduled' AND checked_at = ?", [monitor, checkedAt]))[0].id;

      await add('scheduled', first, at(10), null);
      await add('confirmation', second, at(10.1), await idOf(at(10)));
      await add('scheduled', first, at(15), null);
      const before = await readStatusVersion(conn);

      const results = await Promise.all([
        add('confirmation', second, at(15.1), await idOf(at(15))),
        add('confirmation', second, at(15.1), await idOf(at(15))),
      ]);

      expect(results.sort()).toEqual(['duplicate', 'recorded']);
      const open = await rows<{ started_at: Date; cause: string }>(
        conn,
        'SELECT started_at, cause FROM incidents WHERE monitor_id = ? AND resolved_at IS NULL',
        [monitor],
      );
      expect(open).toHaveLength(1);
      expect(open[0].started_at.toISOString()).toBe(at(10).toISOString());
      expect(open[0].cause).toBe('http_5xx');
      expect(await readStatusVersion(conn)).toBe(before + 1);
    });

    it("reads a worker's scheduled checks in a window with their confirmations (D-015)", async () => {
      await conn.query('DELETE FROM checks WHERE monitor_id = ?', [monitor]);
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
      const old = await insertId(
        conn,
        "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome) VALUES (?, ?, ?, 'scheduled', 'down')",
        [monitor, first, at(20)],
      );
      const recent = await insertId(
        conn,
        "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome) VALUES (?, ?, ?, 'scheduled', 'down')",
        [monitor, first, at(31)],
      );
      for (const id of [old, recent]) {
        await conn.query(
          "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, confirms_check_id) VALUES (?, ?, ?, 'confirmation', 'up', ?)",
          [monitor, second, at(31.1), id],
        );
      }

      expect(await store().workerWindow(first, at(30))).toEqual([{ monitorId: monitor, outcome: 'down', confirmation: 'up' }]);
      expect(await store().workerWindow(second, at(30))).toEqual([]);
    });

    it('keeps one open worker_fault episode per worker and ends it (D-015)', async () => {
      const counts = { monitorsChecked: 3, checksTotal: 6, checksFailed: 6, confirmationsTotal: 6, confirmationsUp: 6 };
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

      expect(await store().hasOpenWorkerFault(first)).toBe(false);
      await store().openWorkerFault(first, at(40), counts);
      expect(await store().hasOpenWorkerFault(first)).toBe(true);
      await expect(store().openWorkerFault(first, at(41), counts)).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });

      await store().closeWorkerFault(first, at(45));
      expect(await store().hasOpenWorkerFault(first)).toBe(false);
      const faults = await rows<{ started_at: Date; ended_at: Date; checks_failed: number }>(
        conn,
        'SELECT started_at, ended_at, checks_failed FROM worker_faults WHERE worker_id = ?',
        [first],
      );
      expect(faults).toHaveLength(1);
      expect(faults[0].started_at.toISOString()).toBe(at(40).toISOString());
      expect(faults[0].ended_at.toISOString()).toBe(at(45).toISOString());
      expect(faults[0].checks_failed).toBe(6);
    });
  });

  // After 'status page data': these bump the status version.
  describe('maintenance (D-012, D-031)', () => {
    const NOW = new Date('2026-11-26T23:50:00.000Z');
    const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
    let pool: ReturnType<typeof createPool>;
    let org: number;
    const addMonitor = async (name: string) =>
      insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, ?, 'https://example.test/', 10000, 0, ?, ?)`,
        [org, name, T0, T0],
      );
    const inMaintenance = (monitor: number, t: Date) =>
      new MySqlStore(pool).inMonitorTransaction(monitor, (tx) => tx.inMaintenance(monitor, t));
    /** Every day 23:30–00:30 UTC from 2026-11-20. */
    const nightly = {
      frequency: 'daily' as const,
      weekdays: [],
      startMinute: 23 * 60 + 30,
      durationMinutes: 60,
      startsOn: new Date('2026-11-20T00:00:00.000Z'),
    };

    beforeAll(async () => {
      pool = createPool(url!);
      org = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        'maint-org', 'Maintenance Org', T0, T0,
      ]);
    });

    afterAll(async () => {
      await pool?.end();
    });

    it('accepts a daily rule under 24 h and a weekly rule under 7 days, with weekdays only when weekly', async () => {
      const monitor = await addMonitor('Rule limits');
      const add = (frequency: string, weekdays: string, duration: number) =>
        conn.query(
          `INSERT INTO maintenance_schedules
             (monitor_id, frequency, weekdays, start_time, duration_minutes, starts_on, created_at)
           VALUES (?, ?, ?, '23:30:00', ?, '2026-11-20', ?)`,
          [monitor, frequency, weekdays, duration, T0],
        );
      const rejected = { code: 'ER_CHECK_CONSTRAINT_VIOLATED' };

      await add('daily', '', 1439);
      await add('weekly', 'sun,thu', 10079);
      await expect(add('daily', '', 1440)).rejects.toMatchObject(rejected);
      await expect(add('weekly', 'mon', 10080)).rejects.toMatchObject(rejected);
      await expect(add('daily', '', 0)).rejects.toMatchObject(rejected);
      await expect(add('weekly', '', 60)).rejects.toMatchObject(rejected);
      await expect(add('daily', 'mon', 60)).rejects.toMatchObject(rejected);
    });

    it('holds maintenance across midnight for a recurring rule, in the worker and on the status page', async () => {
      const monitor = await addMonitor('Nightly');
      await addMaintenanceSchedule(pool, new FakeClock(T0), { monitorId: monitor, ...nightly, userId: null });

      expect(await inMaintenance(monitor, at(-21))).toBe(false);
      expect(await inMaintenance(monitor, at(25))).toBe(true);
      expect(await inMaintenance(monitor, at(40))).toBe(false);
      const site = (await loadStatusData(conn, at(25))).groups
        .find((g) => g.name === 'Maintenance Org')!
        .monitors.find((m) => m.name === 'Nightly')!;
      expect(monitorStatus(site, at(25))).toBe('maint');
      expect(site.maintenance.map((w) => w.startsAt.toISOString())).toContain('2026-11-20T23:30:00.000Z');
    });

    it('ends a rule without removing its past windows', async () => {
      const monitor = await addMonitor('Ended rule');
      const id = await addMaintenanceSchedule(pool, new FakeClock(T0), { monitorId: monitor, ...nightly, userId: null });

      await endMaintenanceSchedule(pool, new FakeClock(at(-15)), id);

      expect(await inMaintenance(monitor, at(-10))).toBe(false);
      expect(await inMaintenance(monitor, new Date('2026-11-25T23:45:00.000Z'))).toBe(true);
    });

    it('schedules a one-off window and bumps the status version (D-020)', async () => {
      const monitor = await addMonitor('One-off');
      const before = await readStatusVersion(conn);

      await scheduleMaintenance(pool, new FakeClock(T0), { monitorId: monitor, startsAt: at(0), endsAt: at(60), userId: null });

      expect(await inMaintenance(monitor, at(30))).toBe(true);
      expect(await readStatusVersion(conn)).toBe(before + 1);
      const [window] = await rows<{ source: string; created_at: Date }>(
        conn, 'SELECT source, created_at FROM maintenance_windows WHERE monitor_id = ?', [monitor],
      );
      expect(window).toMatchObject({ source: 'scheduled' });
      expect(window.created_at.toISOString()).toBe(T0.toISOString());
    });

    it('starts quick maintenance that expires, extends it when pressed again, and bumps the status version', async () => {
      const monitor = await addMonitor('Quick');
      const before = await readStatusVersion(conn);

      await startQuickMaintenance(pool, new FakeClock(at(0)), { monitorId: monitor, minutes: 15, userId: null });
      await startQuickMaintenance(pool, new FakeClock(at(10)), { monitorId: monitor, minutes: 30, userId: null });

      expect(await inMaintenance(monitor, at(44))).toBe(true);
      expect(await inMaintenance(monitor, at(45))).toBe(false);
      expect(await readStatusVersion(conn)).toBe(before + 2);
      const windows = await rows<{ source: string }>(
        conn, 'SELECT source FROM maintenance_windows WHERE monitor_id = ?', [monitor],
      );
      expect(windows.map((w) => w.source)).toEqual(['quick', 'quick']);
      await expect(
        startQuickMaintenance(pool, new FakeClock(at(0)), { monitorId: monitor, minutes: 20, userId: null }),
      ).rejects.toThrow(/15, 30 or 60/);
    });

    it('a rule saved from the admin page in Romania time leaves its windows out of uptime (D-030, D-053)', async () => {
      const monitor = await addMonitor('Admin rule');
      const store = mysqlAdminStore(pool, new FakeClock(T0));
      const parsed = parseSchedule({
        monitor_id: String(monitor), frequency: 'daily', start_time: '03:00', duration_hours: '2', duration_minutes: '0', starts_on: '2026-12-04',
      });
      if (!parsed.ok) throw new Error('rule refused');
      const before = await readStatusVersion(conn);
      const id = await store.addMaintenanceSchedule({ monitorId: monitor, ...parsed.schedule, userId: null });

      expect(await readStatusVersion(conn)).toBe(before + 1);
      const from = new Date('2026-12-05T00:00:00.000Z');
      const to = new Date('2026-12-06T00:00:00.000Z');
      const maintenance = (await loadMaintenance(pool, from, to, monitor)).get(monitor) ?? [];
      expect(maintenance).toEqual([{ startsAt: new Date('2026-12-05T01:00:00.000Z'), endsAt: new Date('2026-12-05T03:00:00.000Z') }]);
      const incidents = [{ startedAt: new Date('2026-12-05T01:15:00.000Z'), resolvedAt: new Date('2026-12-05T02:15:00.000Z') }];
      expect(uptime({ incidents, maintenance, from, to, now: to, historyStart: from })?.ratio).toBe(1);

      const listed = (await store.maintenanceList(org, from)).find((m) => m.monitorId === monitor)!;
      expect(listed.schedules).toEqual([{ id, ...parsed.schedule, endedAt: null }]);
      expect(await store.maintenanceSchedule(id, org + 1000)).toBeNull();
      await store.endMaintenanceSchedule(id, from);
      expect(await store.maintenanceSchedule(id, org)).toBeNull();
    });

    it('deletes a scheduled window only before it starts, and lists only what has not ended', async () => {
      const monitor = await addMonitor('Admin window');
      const store = mysqlAdminStore(pool, new FakeClock(T0));
      const id = await store.scheduleMaintenance({ monitorId: monitor, startsAt: at(60), endsAt: at(180), userId: null });

      expect(await store.maintenanceWindow(id, org)).toEqual({ id, monitor: 'Admin window', startsAt: at(60), source: 'scheduled' });
      expect(await store.maintenanceWindow(id, org + 1000)).toBeNull();
      expect((await store.maintenanceList(org, at(0))).find((m) => m.monitorId === monitor)?.windows.map((w) => w.id)).toEqual([id]);
      expect((await store.maintenanceList(org, at(180))).find((m) => m.monitorId === monitor)).toBeUndefined();
      expect(await store.deleteUpcomingMaintenance(id, at(60))).toBe(false);
      const before = await readStatusVersion(conn);
      expect(await store.deleteUpcomingMaintenance(id, at(59))).toBe(true);
      expect(await readStatusVersion(conn)).toBe(before + 1);
      expect(await store.maintenanceWindow(id, org)).toBeNull();
    });
  });
  describe('sign-in and admin stores (D-034–D-038)', () => {
    const NOW = new Date('2026-11-26T14:55:00.000Z');
    const DAY = 24 * 60 * 60 * 1000;
    let pool: ReturnType<typeof createPool>;
    let orgA: number;
    let orgB: number;
    let hash: string;

    beforeAll(async () => {
      pool = createPool(url!);
      hash = await hashPassword('correct-horse-battery');
      orgA = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['auth-a', 'Auth A', T0, T0]);
      orgB = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['auth-b', 'Auth B', T0, T0]);
    });

    afterAll(async () => {
      await pool?.end();
    });

    const addMonitor = (org: number, name: string) =>
      insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, ?, 'https://example.test/', 10000, 0, ?, ?)`,
        [org, name, T0, T0],
      );
    const addIncident = (monitor: number, startedAt: Date, resolvedAt: Date | null) =>
      insertId(conn, "INSERT INTO incidents (monitor_id, started_at, resolved_at, cause) VALUES (?, ?, ?, 'timeout')", [monitor, startedAt, resolvedAt]);

    it('creates a user with a password hash and finds them by email', async () => {
      const clock = new FakeClock(T0);
      const id = await createUser(pool, clock, { email: 'mara@auth-a.test', displayName: 'Mara', role: 'member', organizationSlug: 'auth-a', passwordHash: hash });

      const user = await mysqlAuthStore(pool).userByEmail('mara@auth-a.test');
      expect(user).toEqual({ id, displayName: 'Mara', role: 'member', organizationId: orgA, passwordHash: hash });
      await expect(
        createUser(pool, clock, { email: 'mara@auth-a.test', displayName: 'Again', role: 'member', organizationSlug: 'auth-a', passwordHash: hash }),
      ).rejects.toThrow(/already exists/);
      await expect(
        createUser(pool, clock, { email: 'x@auth.test', displayName: 'X', role: 'member', organizationSlug: 'no-such-org', passwordHash: hash }),
      ).rejects.toThrow(/No organization with the slug "no-such-org"/);
      await expect(
        createUser(pool, clock, { email: 'g@auth.test', displayName: 'G', role: 'global_admin', organizationSlug: 'auth-a', passwordHash: hash }),
      ).rejects.toThrow(/global admin belongs to no organization/);
    });

    it.each(["' OR '1'='1", "mara@auth-a.test' -- ", '%', 'mara@auth-a.test\\'])(
      'finds no user for the injected email %j (SQL injection)',
      async (email) => {
        expect(await mysqlAuthStore(pool).userByEmail(email)).toBeNull();
      },
    );

    it('creates, reads, touches and deletes a session by its token hash', async () => {
      const auth = mysqlAuthStore(pool);
      const user = (await auth.userByEmail('mara@auth-a.test'))!;
      const tokenHash = 'a'.repeat(64);

      await auth.createSession(tokenHash, user.id, NOW);
      expect(await auth.session(tokenHash)).toEqual({
        createdAt: NOW, lastSeenAt: NOW, user: { id: user.id, displayName: 'Mara', role: 'member', organizationId: orgA },
      });
      await auth.touchSession(tokenHash, new Date(NOW.getTime() + 1000));
      expect((await auth.session(tokenHash))?.lastSeenAt.toISOString()).toBe(new Date(NOW.getTime() + 1000).toISOString());
      expect(await auth.session("' OR '1'='1")).toBeNull();
      await auth.deleteSession(tokenHash);
      expect(await auth.session(tokenHash)).toBeNull();
    });

    it('lists only the organization\'s monitors with their status; a global admin gets every organization', async () => {
      const down = await addMonitor(orgA, 'Admin down');
      await addMonitor(orgB, 'Admin other org');
      await addIncident(down, new Date(NOW.getTime() - 60 * 60 * 1000), null);
      const store = mysqlAdminStore(pool, new FakeClock(NOW));

      const own = await store.monitors(orgA, NOW);
      expect(own.map((g) => g.organization)).toEqual(['Auth A']);
      expect(own[0].monitors.find((m) => m.name === 'Admin down')).toMatchObject({ id: down, status: 'outage', intervalMinutes: 5, lastCheck: null });
      expect(own[0].monitors.some((m) => m.name === 'Admin other org')).toBe(false);
      const all = await store.monitors(null, NOW);
      expect(all.map((g) => g.organization)).toEqual(expect.arrayContaining(['Auth A', 'Auth B']));
      expect(await store.monitor(down, orgB)).toBeNull();
      expect(await store.monitor(down, orgA)).toEqual({ id: down, name: 'Admin down', retired: false });
      expect(await store.monitor(down, null)).toEqual({ id: down, name: 'Admin down', retired: false });
    });

    it('deletes a monitor with its incidents and bumps the status version', async () => {
      const monitor = await addMonitor(orgA, 'To delete');
      await addIncident(monitor, new Date(NOW.getTime() - DAY), null);
      const before = await readStatusVersion(conn);

      await mysqlAdminStore(pool, new FakeClock(NOW)).deleteMonitor(monitor);

      expect(await rows(conn, 'SELECT id FROM monitors WHERE id = ?', [monitor])).toEqual([]);
      expect(await rows(conn, 'SELECT id FROM incidents WHERE monitor_id = ?', [monitor])).toEqual([]);
      expect(await readStatusVersion(conn)).toBe(before + 1);
    });

    it('lists open incidents and those resolved in the last 90 days, of the organization only', async () => {
      const monitor = await addMonitor(orgA, 'Incident list');
      const other = await addMonitor(orgB, 'Incident other');
      const open = await addIncident(monitor, new Date(NOW.getTime() - 60 * 60 * 1000), null);
      const recent = await addIncident(monitor, new Date(NOW.getTime() - 10 * DAY), new Date(NOW.getTime() - 10 * DAY + 60_000));
      const old = await addIncident(monitor, new Date(NOW.getTime() - 91 * DAY), new Date(NOW.getTime() - 91 * DAY + 60_000));
      const foreign = await addIncident(other, new Date(NOW.getTime() - DAY), null);
      const store = mysqlAdminStore(pool, new FakeClock(NOW));

      const ids = (await store.incidents(orgA, NOW)).map((i) => i.id);
      expect(ids).toContain(open);
      expect(ids).toContain(recent);
      expect(ids).not.toContain(old);
      expect(ids).not.toContain(foreign);
      expect(ids.indexOf(open)).toBeLessThan(ids.indexOf(recent));
      expect(await store.incident(old, orgA, NOW)).toBeNull();
      expect(await store.incident(foreign, orgA, NOW)).toBeNull();
      expect(await store.incident(foreign, null, NOW)).toEqual({ id: foreign });
    });

    it('writes an update and bumps the status version in one transaction (D-033); it shows on the status page', async () => {
      const monitor = await addMonitor(orgA, 'Update target');
      const incident = await addIncident(monitor, new Date(NOW.getTime() - 60 * 60 * 1000), null);
      const author = (await mysqlAuthStore(pool).userByEmail('mara@auth-a.test'))!.id;
      const before = await readStatusVersion(conn);
      const store = mysqlAdminStore(pool, new FakeClock(NOW));

      await store.addIncidentUpdate({ incidentId: incident, userId: author, stage: 'identified', body: "Disk full'); DROP TABLE incidents; --" }, NOW);

      const [row] = await rows<{ stage: string; body: string; author_user_id: number; created_at: Date }>(
        conn, 'SELECT stage, body, author_user_id, created_at FROM incident_updates WHERE incident_id = ?', [incident],
      );
      expect(row).toMatchObject({ stage: 'identified', body: "Disk full'); DROP TABLE incidents; --", author_user_id: author });
      expect(row.created_at.toISOString()).toBe(NOW.toISOString());
      expect(await readStatusVersion(conn)).toBe(before + 1);
      const data = await loadStatusData(conn, NOW);
      const shown = data.groups.flatMap((g) => g.monitors).find((m) => m.name === 'Update target')!;
      expect(shown.incidents[0].updates?.[0]).toMatchObject({ stage: 'identified' });
    });

    it('a failed update leaves no row and no bump', async () => {
      const before = await readStatusVersion(conn);

      await expect(
        mysqlAdminStore(pool, new FakeClock(NOW)).addIncidentUpdate({ incidentId: 99999999, userId: null, stage: 'identified', body: 'x' }, NOW),
      ).rejects.toThrow(/foreign key/i);

      expect(await readStatusVersion(conn)).toBe(before);
    });
  });

  describe('API store (D-025, D-039)', () => {
    const NOW = new Date('2026-11-26T14:55:00.000Z');
    let pool: ReturnType<typeof createPool>;
    let orgA: number;
    let orgB: number;

    beforeAll(async () => {
      pool = createPool(url!);
      orgA = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['api-a', 'API A', T0, T0]);
      orgB = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['api-b', 'API B', T0, T0]);
    });

    afterAll(async () => {
      await pool?.end();
    });

    const sample: NewMonitor = {
      name: 'API created', url: 'https://api-created.example/', intervalMinutes: 10, expectedStatus: 204,
      timeoutMs: 15_000, keyword: 'ok', checkTls: true, latencyThresholdMs: 900,
    };

    it('creates a key from the organization slug and finds it by its public id; only the hash is stored', async () => {
      const key = newApiKey();
      const keyHash = await hashSecret(key.secret);
      const id = await createApiKey(pool, new FakeClock(NOW), { organizationSlug: 'api-a', name: 'Grafana', level: 'read', publicId: key.publicId, keyHash });

      expect(await mysqlApiStore(pool, new FakeClock(NOW)).keyByPublicId(key.publicId)).toEqual({
        id, organizationId: orgA, level: 'read', keyHash, revokedAt: null,
      });
      const [row] = await rows<{ created_at: Date }>(conn, 'SELECT * FROM api_keys WHERE id = ?', [id]);
      expect(JSON.stringify(row)).not.toContain(key.secret);
      expect(row.created_at.toISOString()).toBe(NOW.toISOString());
      await expect(
        createApiKey(pool, new FakeClock(NOW), { organizationSlug: 'no-such-org', name: 'X', level: 'read', publicId: newApiKey().publicId, keyHash }),
      ).rejects.toThrow(/No organization with the slug "no-such-org"/);
    });

    it.each(["' OR '1'='1", '%', ''])('finds no key for the public id %j (SQL injection)', async (publicId) => {
      expect(await mysqlApiStore(pool, new FakeClock(NOW)).keyByPublicId(publicId)).toBeNull();
    });

    it('creates a monitor with its fields and the clock\'s time, and bumps the status version', async () => {
      const store = mysqlApiStore(pool, new FakeClock(NOW));
      const before = await readStatusVersion(conn);

      const id = await store.createMonitor(orgA, sample, NOW);

      const [row] = await rows(conn, 'SELECT * FROM monitors WHERE id = ?', [id]);
      expect(row).toMatchObject({
        organization_id: orgA, name: 'API created', url: 'https://api-created.example/', interval_minutes: 10, expected_status: 204,
        timeout_ms: 15_000, keyword: 'ok', check_tls: 1, latency_threshold_ms: 900,
      });
      expect((row.created_at as Date).toISOString()).toBe(NOW.toISOString());
      expect((row.updated_at as Date).toISOString()).toBe(NOW.toISOString());
      expect(await readStatusVersion(conn)).toBe(before + 1);
    });

    it('lists only the organization\'s monitors with their status; the badge reads any monitor\'s status', async () => {
      const store = mysqlApiStore(pool, new FakeClock(NOW));
      const own = await store.createMonitor(orgA, { ...sample, name: 'API own' }, NOW);
      const other = await store.createMonitor(orgB, { ...sample, name: 'API other' }, NOW);
      await insertId(conn, "INSERT INTO incidents (monitor_id, started_at, cause) VALUES (?, ?, 'timeout')", [other, NOW]);

      const listed = await store.monitors(orgA, NOW);
      expect(listed.map((m) => m.id)).toContain(own);
      expect(listed.map((m) => m.id)).not.toContain(other);
      expect(listed.find((m) => m.id === own)).toEqual({ id: own, name: 'API own', url: 'https://api-created.example/', intervalMinutes: 10, status: 'nodata' });
      expect(await store.monitorStatus(own, NOW)).toBe('nodata');
      expect(await store.monitorStatus(other, NOW)).toBe('outage');
      expect(await store.monitorStatus(99999999, NOW)).toBeNull();
    });
  });

  describe('monthly reports (D-019, D-041)', () => {
    const NOW = new Date('2026-12-01T00:30:00.000Z');
    const MONTH = '2026-11';
    let pool: ReturnType<typeof createPool>;
    let orgId: number;
    let otherOrg: number;
    let monitor: number;

    beforeAll(async () => {
      pool = createPool(url!);
      orgId = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['rep-a', 'Școala Țară', T0, T0]);
      otherOrg = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['rep-b', 'Rep B', T0, T0]);
      const created = new Date('2026-10-01T00:00:00.000Z');
      monitor = await insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, 'Bibliotecă', 'https://biblioteca.example/', 10000, 1, ?, ?)`,
        [orgId, created, created],
      );
      const check = (at: string, kind: string, latency: number | null) =>
        conn.query(
          `INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, latency_ms) VALUES (?, ?, ?, ?, 'up', ?)`,
          [monitor, workerId, new Date(at), kind, latency],
        );
      await check('2026-10-20T00:00:00.000Z', 'scheduled', 5000); // October: not in the mean
      await check('2026-11-05T00:00:00.000Z', 'scheduled', 100);
      await check('2026-11-06T00:00:00.000Z', 'scheduled', 300);
      await check('2026-11-07T00:00:00.000Z', 'confirmation', 9999); // a confirmation: not in the mean
      await check('2026-11-08T00:00:00.000Z', 'scheduled', null); // no response: not in the mean
      await check('2026-12-01T00:10:00.000Z', 'scheduled', 7000); // December: not in the mean
      const incident = (start: string, end: string | null) =>
        conn.query("INSERT INTO incidents (monitor_id, started_at, resolved_at, cause) VALUES (?, ?, ?, 'timeout')",
          [monitor, new Date(start), end ? new Date(end) : null]);
      await incident('2026-10-10T00:00:00.000Z', '2026-10-10T01:00:00.000Z'); // October only
      await incident('2026-10-31T22:00:00.000Z', '2026-11-01T03:00:00.000Z'); // crosses into November
      await conn.query(
        "INSERT INTO maintenance_windows (monitor_id, starts_at, ends_at, source, created_at) VALUES (?, ?, ?, 'scheduled', ?)",
        [monitor, new Date('2026-11-10T00:00:00.000Z'), new Date('2026-11-10T02:00:00.000Z'), T0],
      );
      const user = (org: number | null, email: string, role: string) =>
        conn.query('INSERT INTO users (organization_id, email, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)', [org, email, email, role, T0]);
      await user(orgId, 'admin@rep-a.test', 'org_admin');
      await user(orgId, 'member@rep-a.test', 'member');
      await user(otherOrg, 'admin@rep-b.test', 'org_admin');
      await user(null, 'global@rep.test', 'global_admin');
    });

    afterAll(async () => {
      await pool?.end();
    });

    it('loads the month of one organization: its monitors, overlapping incidents, maintenance and mean latency of scheduled checks', async () => {
      const input = await mysqlReportStore(pool).loadMonth(orgId, 2026, 11, NOW);

      expect(input).toEqual({
        organization: 'Școala Țară',
        year: 2026,
        month: 11,
        monitors: [{
          name: 'Bibliotecă',
          url: 'https://biblioteca.example/',
          historyStart: new Date('2026-10-01T00:00:00.000Z'),
          incidents: [{ startedAt: new Date('2026-10-31T22:00:00.000Z'), resolvedAt: new Date('2026-11-01T03:00:00.000Z'), cause: 'timeout' }],
          maintenance: [{ startsAt: new Date('2026-11-10T00:00:00.000Z'), endsAt: new Date('2026-11-10T02:00:00.000Z') }],
          latency: { meanMs: 200, checks: 2 },
        }],
      });
      expect(await mysqlReportStore(pool).loadMonth(99999999, 2026, 11, NOW)).toBeNull();
    });

    it('loadMaintenance reads only the monitors it is given; none given, nothing read (D-041)', async () => {
      const other = await insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, 'Other org monitor', 'https://other.example/', 10000, 1, ?, ?)`,
        [otherOrg, T0, T0],
      );
      await conn.query(
        "INSERT INTO maintenance_windows (monitor_id, starts_at, ends_at, source, created_at) VALUES (?, ?, ?, 'scheduled', ?)",
        [other, new Date('2026-11-11T00:00:00.000Z'), new Date('2026-11-11T01:00:00.000Z'), T0],
      );
      const { from, to } = { from: new Date('2026-11-01T00:00:00.000Z'), to: new Date('2026-12-01T00:00:00.000Z') };

      expect([...(await loadMaintenance(pool, from, to, [monitor])).keys()]).toEqual([monitor]);
      expect([...(await loadMaintenance(pool, from, to, [monitor, other])).keys()].sort()).toEqual([monitor, other].sort());
      expect((await loadMaintenance(pool, from, to, [])).size).toBe(0);
      expect((await mysqlReportStore(pool).loadMonth(orgId, 2026, 11, NOW))!.monitors.map((m) => m.maintenance.length)).toEqual([1]);
    });

    it('the month\'s mean latency is read from the index alone (D-043)', async () => {
      await conn.query('ANALYZE TABLE checks');
      const [[plan]] = await conn.query<RowDataPacket[]>(
        `EXPLAIN SELECT monitor_id, AVG(latency_ms) AS mean_ms, COUNT(*) AS n FROM checks
         WHERE monitor_id IN (?) AND kind = 'scheduled' AND latency_ms IS NOT NULL AND checked_at >= ? AND checked_at < ?
         GROUP BY monitor_id`,
        [[monitor], new Date('2026-11-01T00:00:00.000Z'), new Date('2026-12-01T00:00:00.000Z')],
      );
      expect(plan.key).toBe('idx_checks_monitor_checked');
      expect(String(plan.Extra)).toContain('Using index');
      const [columns] = await conn.query<RowDataPacket[]>(
        "SELECT column_name AS c FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'checks' AND index_name = 'idx_checks_monitor_checked' ORDER BY seq_in_index",
      );
      expect(columns.map((r) => r.c)).toEqual(['monitor_id', 'checked_at', 'kind', 'latency_ms']);
    });

    it('lists only the organization\'s org admins as recipients', async () => {
      expect(await mysqlReportStore(pool).orgAdminEmails(orgId)).toEqual(['admin@rep-a.test']);
    });

    it('stores one report per organization and month; a second save is refused', async () => {
      const store = mysqlReportStore(pool);
      expect(await store.reportState(orgId, MONTH)).toBeNull();

      expect(await store.saveReport(orgId, MONTH, Buffer.from('%PDF-first'), NOW)).toBe(true);
      expect(await store.saveReport(orgId, MONTH, Buffer.from('%PDF-second'), NOW)).toBe(false);

      expect((await store.storedReport(orgId, MONTH))?.toString()).toBe('%PDF-first');
      expect(await store.reportState(orgId, MONTH)).toEqual({ emailed: false });
      expect(await store.storedReport(otherOrg, MONTH)).toBeNull();
      await expect(
        conn.query('INSERT INTO monthly_reports (organization_id, month, pdf, generated_at) VALUES (?, ?, ?, ?)', [orgId, MONTH, Buffer.from('x'), NOW]),
      ).rejects.toThrow(/Duplicate entry/);
    });

    it('only one claim to email a report wins; a failed send releases it, a sent one is never claimed again', async () => {
      const store = mysqlReportStore(pool);
      await store.saveReport(otherOrg, MONTH, Buffer.from('%PDF-b'), NOW);

      const claims = await Promise.all([store.claimEmail(otherOrg, MONTH, NOW), store.claimEmail(otherOrg, MONTH, NOW)]);
      expect(claims.filter((c) => c !== null).map((c) => c!.toString())).toEqual(['%PDF-b']);

      await store.releaseEmail(otherOrg, MONTH, 'SMTP 421');
      const [failed] = await rows<{ last_error: string; sending_at: Date | null }>(
        conn, 'SELECT last_error, sending_at FROM monthly_reports WHERE organization_id = ? AND month = ?', [otherOrg, MONTH]);
      expect(failed).toMatchObject({ last_error: 'SMTP 421', sending_at: null });

      expect(await store.claimEmail(otherOrg, MONTH, NOW)).not.toBeNull();
      await store.markEmailed(otherOrg, MONTH, NOW, 1);
      expect(await store.reportState(otherOrg, MONTH)).toEqual({ emailed: true });
      expect(await store.claimEmail(otherOrg, MONTH, new Date(NOW.getTime() + 2 * 60 * 60 * 1000))).toBeNull();
    });

    it('lists the organizations with their stored reports and how each was sent; an org admin sees only theirs', async () => {
      const store = mysqlReportStore(pool);
      const all = await store.list(null);
      const b = all.find((o) => o.id === otherOrg)!;

      expect(b).toMatchObject({ name: 'Rep B', createdAt: T0 });
      expect(b.reports).toEqual([{ month: MONTH, emailedAt: NOW, emailedTo: 1, lastError: null }]);
      expect((await store.list(orgId)).map((o) => o.id)).toEqual([orgId]);
    });

    it('a claim left by a crashed send is taken again after an hour', async () => {
      const store = mysqlReportStore(pool);
      const month = '2026-10';
      await store.saveReport(orgId, month, Buffer.from('%PDF-oct'), NOW);

      expect(await store.claimEmail(orgId, month, NOW)).not.toBeNull();
      expect(await store.claimEmail(orgId, month, new Date(NOW.getTime() + 59 * 60 * 1000))).toBeNull();
      expect(await store.claimEmail(orgId, month, new Date(NOW.getTime() + 60 * 60 * 1000))).not.toBeNull();
    });
  });

  describe('alerts (D-007, D-044)', () => {
    const NOW = new Date('2026-12-01T10:12:00.000Z');
    let pool: ReturnType<typeof createPool>;
    let orgId: number;
    let monitor: number;
    let incident: number;
    let ana: number;
    let ops: number;
    let bogdan: number;

    beforeAll(async () => {
      pool = createPool(url!);
      orgId = await insertId(conn, 'INSERT INTO organizations (slug, name, escalation_timeout_minutes, created_at, updated_at) VALUES (?, ?, 30, ?, ?)', ['alert-a', 'Alert A', T0, T0]);
      await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['alert-b', 'Alert B', T0, T0]);
      monitor = await insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, 'Alerted API', 'https://alerted.example/', 10000, 1, ?, ?)`,
        [orgId, T0, T0],
      );
      const check = (iso: string, outcome: string) =>
        conn.query('INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, latency_ms) VALUES (?, ?, ?, \'scheduled\', ?, 100)',
          [monitor, workerId, new Date(iso), outcome]);
      await check('2026-12-01T09:52:00.000Z', 'up');
      await check('2026-12-01T09:57:00.000Z', 'up');
      await check('2026-12-01T10:02:00.000Z', 'down');
      incident = await insertId(conn, "INSERT INTO incidents (monitor_id, started_at, cause, http_status) VALUES (?, ?, 'http_5xx', 503)",
        [monitor, new Date('2026-12-01T10:02:00.000Z')]);
      const clock = new FakeClock(T0);
      ana = await createContact(pool, clock, { organizationSlug: 'alert-a', name: 'Ana', channel: 'email', address: 'ana@alert-a.test', priority: 'primary' });
      ops = await createContact(pool, clock, { organizationSlug: 'alert-a', name: 'Ops', channel: 'telegram', address: '-1001', priority: 'primary' });
      bogdan = await createContact(pool, clock, { organizationSlug: 'alert-a', name: 'Bogdan', channel: 'email', address: 'bogdan@alert-a.test', priority: 'secondary' });
      await createContact(pool, clock, { organizationSlug: 'alert-b', name: 'Other', channel: 'email', address: 'x@alert-b.test', priority: 'primary' });
    });

    afterAll(async () => {
      await pool?.end();
    });

    it('creating a contact needs an existing organization', async () => {
      await expect(createContact(pool, new FakeClock(T0), { organizationSlug: 'no-such-org', name: 'X', channel: 'email', address: 'x@x.test', priority: 'primary' }))
        .rejects.toThrow(/No organization with the slug "no-such-org"/);
    });

    it('lists the open incident with what its alert says, and the organization\'s timeout', async () => {
      const [found] = (await mysqlAlertStore(pool).openIncidents()).filter((i) => i.id === incident);

      expect(found).toEqual({
        id: incident, organizationId: orgId, organization: 'Alert A', monitor: 'Alerted API', url: 'https://alerted.example/',
        cause: 'http_5xx', httpStatus: 503, startedAt: new Date('2026-12-01T10:02:00.000Z'), resolvedAt: null, acknowledgedAt: null,
        lastSuccessAt: new Date('2026-12-01T09:57:00.000Z'), openedSentAt: null, escalationMinutes: 30,
      });
    });

    it('lists contacts by organization and priority', async () => {
      const store = mysqlAlertStore(pool);

      expect((await store.contacts(orgId, 'primary')).map((c) => c.id)).toEqual([ana, ops]);
      expect(await store.contacts(orgId, 'secondary')).toEqual([{ id: bogdan, name: 'Bogdan', channel: 'email', address: 'bogdan@alert-a.test' }]);
    });

    it('one claim per alert wins; a release sets the next try; a sent alert is never claimed again; the first sent opened alert dates the escalation', async () => {
      const store = mysqlAlertStore(pool);

      const claims = await Promise.all([store.claim(incident, 'opened', ana, NOW), store.claim(incident, 'opened', ana, NOW)]);
      expect(claims.filter(Boolean)).toHaveLength(1);

      const retryAt = new Date(NOW.getTime() + 90_000);
      await store.release(incident, 'opened', ana, 'EENVELOPE 550 RCPT TO', retryAt);
      expect(await store.claim(incident, 'opened', ana, new Date(retryAt.getTime() - 1))).toBe(false);
      expect(await store.claim(incident, 'opened', ana, retryAt)).toBe(true);
      await store.markSent(incident, 'opened', ana, retryAt);
      expect(await store.claim(incident, 'opened', ana, new Date(retryAt.getTime() + 60 * 60_000))).toBe(false);

      const [found] = (await store.openIncidents()).filter((i) => i.id === incident);
      expect(found.openedSentAt).toEqual(retryAt);
      expect((await store.alertedContacts(incident)).map((c) => c.id)).toEqual([ana]);
    });

    it('a claim left by a crashed send is taken again after 10 minutes', async () => {
      const store = mysqlAlertStore(pool);

      expect(await store.claim(incident, 'opened', ops, NOW)).toBe(true);
      expect(await store.claim(incident, 'opened', ops, new Date(NOW.getTime() + 10 * 60_000 - 1))).toBe(false);
      expect(await store.claim(incident, 'opened', ops, new Date(NOW.getTime() + 10 * 60_000))).toBe(true);
    });

    it('stores only the hash of an acknowledge token', async () => {
      await mysqlAlertStore(pool).saveAckToken(incident, 'b'.repeat(64), NOW);
      const [row] = await rows<{ incident_id: number }>(conn, 'SELECT incident_id FROM incident_ack_tokens WHERE token_hash = ?', ['b'.repeat(64)]);
      expect(Number(row.incident_id)).toBe(incident);
    });

    it('finds the incident by a token hash and acknowledges it once; the admin store says who (D-044)', async () => {
      const ack = mysqlAckStore(pool);
      await mysqlAlertStore(pool).saveAckToken(incident, 'c'.repeat(64), NOW);

      expect(await ack.incidentByToken("' OR '1'='1")).toBeNull();
      expect(await ack.incidentByToken('c'.repeat(64))).toEqual({
        id: incident, organization: 'Alert A', monitor: 'Alerted API', cause: 'http_5xx',
        startedAt: new Date('2026-12-01T10:02:00.000Z'), resolvedAt: null, acknowledgedAt: null, acknowledgedBy: null,
      });
      expect(await ack.acknowledge(incident, NOW)).toBe(true);
      expect(await ack.acknowledge(incident, new Date(NOW.getTime() + 1000))).toBe(false);
      expect((await ack.incidentByToken('c'.repeat(64)))?.acknowledgedAt).toEqual(NOW);
      expect((await mysqlAlertStore(pool).openIncidents()).find((i) => i.id === incident)?.acknowledgedAt).toEqual(NOW);

      const admin = mysqlAdminStore(pool, new FakeClock(NOW));
      const listed = (await admin.incidents(orgId, NOW)).find((i) => i.id === incident);
      expect(listed?.acknowledged).toEqual({ at: NOW, byUserId: null, by: null });
      await conn.query('UPDATE incidents SET acknowledged_at = NULL WHERE id = ?', [incident]);
      const [[user]] = await conn.query<RowDataPacket[]>("SELECT id FROM users WHERE email = 'admin@rep-a.test'");
      expect(await admin.acknowledgeIncident(incident, Number(user.id), NOW)).toBe(true);
      expect((await admin.incidents(null, NOW)).find((i) => i.id === incident)?.acknowledged)
        .toEqual({ at: NOW, byUserId: Number(user.id), by: 'admin@rep-a.test' });
    });

    it('a resolved incident is listed for its resolved alert until everyone alerted has it', async () => {
      const store = mysqlAlertStore(pool);
      await conn.query('UPDATE incidents SET resolved_at = ? WHERE id = ?', [new Date('2026-12-01T11:00:00.000Z'), incident]);

      expect((await store.resolvedIncidents()).map((i) => i.id)).toContain(incident);
      expect(await store.claim(incident, 'resolved', ana, NOW)).toBe(true);
      await store.markSent(incident, 'resolved', ana, NOW);
      expect((await store.resolvedIncidents()).map((i) => i.id)).not.toContain(incident);
      expect((await store.openIncidents()).map((i) => i.id)).not.toContain(incident);
    });
  });

  describe('TLS warnings (D-010, D-050)', () => {
    const NOW = new Date('2026-12-16T12:00:00.000Z');
    const OLD = new Date('2026-12-20T12:00:00.000Z');
    const CURRENT = new Date('2027-01-15T12:00:00.000Z');
    let pool: ReturnType<typeof createPool>;
    let orgId: number;
    let tlsMonitor: number;
    let ana: number;

    beforeAll(async () => {
      pool = createPool(url!);
      orgId = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['tls-a', 'TLS A', T0, T0]);
      const monitor = (name: string, checkTls: number) => insertId(
        conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, ?, ?, 10000, ?, ?, ?)`,
        [orgId, name, `https://${name.toLowerCase().replace(/ /g, '-')}.example/`, checkTls, T0, T0],
      );
      tlsMonitor = await monitor('Cert API', 1);
      const noTls = await monitor('No TLS API', 0);
      const check = (m: number, iso: string, outcome: string, tls: Date | null) =>
        conn.query('INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, latency_ms, tls_expires_at) VALUES (?, ?, ?, \'scheduled\', ?, 100, ?)',
          [m, workerId, new Date(iso), outcome, tls]);
      await check(tlsMonitor, '2026-12-16T11:50:00.000Z', 'up', OLD);
      await check(tlsMonitor, '2026-12-16T11:55:00.000Z', 'up', CURRENT);
      // The latest check got no answer: the last known certificate still counts.
      await check(tlsMonitor, '2026-12-16T12:00:00.000Z', 'down', null);
      await check(noTls, '2026-12-16T12:00:00.000Z', 'up', OLD);
      const clock = new FakeClock(T0);
      ana = await createContact(pool, clock, { organizationSlug: 'tls-a', name: 'Ana', channel: 'email', address: 'ana@tls-a.test', priority: 'primary' });
      await createContact(pool, clock, { organizationSlug: 'tls-a', name: 'Bogdan', channel: 'email', address: 'bogdan@tls-a.test', priority: 'secondary' });
    });

    afterAll(async () => {
      await pool?.end();
    });

    it('lists monitors with check_tls by the certificate of their latest check that had one; none without check_tls', async () => {
      const listed = (await mysqlTlsWarningStore(pool).certificates()).filter((c) => c.organizationId === orgId);

      expect(listed).toEqual([{
        monitorId: tlsMonitor, organizationId: orgId, organization: 'TLS A', monitor: 'Cert API',
        url: 'https://cert-api.example/', expiresAt: CURRENT,
      }]);
    });

    it('warns the primary contacts only', async () => {
      expect(await mysqlTlsWarningStore(pool).contacts(orgId)).toEqual([{ id: ana, name: 'Ana', channel: 'email', address: 'ana@tls-a.test' }]);
    });

    it('one claim per warning wins; a release sets the next try; a sent warning is never claimed again; a new expiry date is a new warning', async () => {
      const store = mysqlTlsWarningStore(pool);
      const key = { monitorId: tlsMonitor, expiresAt: CURRENT, threshold: 30 as const };

      const claims = await Promise.all([store.claim(key, ana, NOW), store.claim(key, ana, NOW)]);
      expect(claims.filter(Boolean)).toHaveLength(1);

      const retryAt = new Date(NOW.getTime() + 90_000);
      await store.release(key, ana, 'EENVELOPE 550 RCPT TO', retryAt);
      expect(await store.claim(key, ana, new Date(retryAt.getTime() - 1))).toBe(false);
      expect(await store.claim(key, ana, retryAt)).toBe(true);
      await store.markSent(key, ana, retryAt);
      expect(await store.claim(key, ana, new Date(retryAt.getTime() + 60 * 60_000))).toBe(false);

      expect(await store.claim({ ...key, threshold: 7 }, ana, NOW)).toBe(true);
      expect(await store.claim({ ...key, expiresAt: new Date('2027-04-15T12:00:00.000Z') }, ana, NOW)).toBe(true);
    });

    it('the database refuses a second row for the same warning and a threshold other than 30 or 7', async () => {
      const insert = (threshold: number) => conn.query(
        'INSERT INTO tls_warnings (monitor_id, tls_expires_at, threshold_days, contact_id, created_at) VALUES (?, ?, ?, ?, ?)',
        [tlsMonitor, CURRENT, threshold, ana, NOW]);

      await expect(insert(30)).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
      await expect(insert(14)).rejects.toMatchObject({ code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
    });
  });

  // Last in the file: the job works on the whole checks table and deletes old raw checks.
  describe('check roll-ups and raw retention (D-011, D-045)', () => {
    const NOW = new Date('2026-12-20T00:10:00.000Z');
    /** The hours closed for 5 minutes at NOW, and the whole days before them. */
    const HOURLY_UNTIL = new Date('2026-12-20T00:00:00.000Z');
    const DAILY_UNTIL = HOURLY_UNTIL;
    /** NOW − 7 days: older raw checks go once their days are rolled. */
    const RAW_BEFORE = new Date('2026-12-13T00:10:00.000Z');
    /** The hour of NOW − 60 days: older hourly rows go. */
    const PRUNE_BEFORE = new Date('2026-10-21T00:00:00.000Z');
    const LATER = new Date('2027-01-20T00:10:00.000Z');
    let pool: ReturnType<typeof createPool>;
    let a: number;
    let b: number;
    let reportOrg: number;
    let expectedHourly: Rollup[];
    let expectedDaily: Rollup[];
    let monthBefore: unknown;
    let historyBefore: Date | null;

    interface Rollup { monitor: number; at: string; checks: number; failed: number; latencyCount: number; latencySum: number; latencyMax: number | null; first: string }

    const HOUR = 3_600_000;
    const DAY = 24 * HOUR;
    const floor = (d: Date, ms: number) => new Date(Math.floor(d.getTime() / ms) * ms);

    /** The roll-up rows as counted here from raw checks, independent of the job's SQL. */
    async function fromRaw(bucket: number, before: Date, notBefore: Date): Promise<Rollup[]> {
      const raw = await rows(conn, "SELECT monitor_id, checked_at, outcome, latency_ms FROM checks WHERE kind = 'scheduled' AND checked_at < ?", [before]);
      const byKey = new Map<string, Rollup>();
      for (const c of raw) {
        const start = floor(c.checked_at as Date, bucket);
        if (start < notBefore) continue;
        const key = `${c.monitor_id}/${start.toISOString()}`;
        const r = byKey.get(key) ?? { monitor: Number(c.monitor_id), at: start.toISOString(), checks: 0, failed: 0, latencyCount: 0, latencySum: 0, latencyMax: null, first: (c.checked_at as Date).toISOString() };
        r.checks++;
        if (c.outcome === 'down') r.failed++;
        if (c.latency_ms !== null) {
          r.latencyCount++;
          r.latencySum += Number(c.latency_ms);
          r.latencyMax = Math.max(r.latencyMax ?? 0, Number(c.latency_ms));
        }
        if ((c.checked_at as Date).toISOString() < r.first) r.first = (c.checked_at as Date).toISOString();
        byKey.set(key, r);
      }
      return [...byKey.values()].sort((x, y) => x.monitor - y.monitor || x.at.localeCompare(y.at));
    }

    async function stored(table: 'check_rollups_hourly' | 'check_rollups_daily'): Promise<Rollup[]> {
      const at = table === 'check_rollups_hourly' ? 'hour_start' : 'day';
      const found = await rows(conn,
        `SELECT monitor_id, ${at} AS at, checks, failed, latency_count, latency_sum_ms, latency_max_ms, first_checked_at FROM ${table} ORDER BY monitor_id, ${at}`);
      return found.map((r) => ({
        monitor: Number(r.monitor_id),
        at: (r.at as Date).toISOString(),
        checks: Number(r.checks),
        failed: Number(r.failed),
        latencyCount: Number(r.latency_count),
        latencySum: Number(r.latency_sum_ms),
        latencyMax: r.latency_max_ms === null ? null : Number(r.latency_max_ms),
        first: (r.first_checked_at as Date).toISOString(),
      }));
    }

    const snapshot = async () => ({
      hourly: await stored('check_rollups_hourly'),
      daily: await stored('check_rollups_daily'),
      state: await rows(conn, 'SELECT hourly_until, daily_until FROM rollup_state'),
      raw: (await rows(conn, 'SELECT COUNT(*) AS n FROM checks'))[0].n,
    });
    const job = (now: Date, store = mysqlRollupStore(pool)) => runRollups({ clock: new FakeClock(now), store, log: () => {} });
    const history = async (now: Date) =>
      (await loadStatusData(pool, now)).groups.flatMap((g) => g.monitors).find((m) => m.name === 'Bibliotecă')!.firstCheckAt;

    beforeAll(async () => {
      pool = createPool(url!);
      const org = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['roll', 'Roll', T0, T0]);
      const monitor = (name: string) => insertId(conn,
        `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, created_at, updated_at)
         VALUES (?, ?, 'https://roll.example/', 10000, 1, ?, ?)`, [org, name, T0, T0]);
      a = await monitor('Roll A');
      b = await monitor('Roll B');
      const check = (monitorId: number, iso: string, kind: string, outcome: string, latency: number | null) =>
        conn.query('INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, latency_ms) VALUES (?, ?, ?, ?, ?, ?)',
          [monitorId, workerId, new Date(iso), kind, outcome, latency]);
      await check(a, '2026-12-15T10:00:00.000Z', 'scheduled', 'up', 100);
      await check(a, '2026-12-15T10:30:00.000Z', 'confirmation', 'down', 9999); // a confirmation: not counted
      await check(a, '2026-12-15T10:59:59.999Z', 'scheduled', 'down', 500);
      await check(a, '2026-12-15T11:00:00.000Z', 'scheduled', 'down', null); // no response: no latency
      await check(b, '2026-12-15T10:15:00.000Z', 'scheduled', 'up', 50);
      await check(a, '2026-12-25T08:00:00.000Z', 'scheduled', 'up', 70); // after NOW's hours
      await check(a, '2026-12-25T09:00:00.000Z', 'scheduled', 'up', 90);

      reportOrg = Number((await rows(conn, "SELECT id FROM organizations WHERE slug = 'rep-a'"))[0].id);
      expectedHourly = await fromRaw(HOUR, HOURLY_UNTIL, PRUNE_BEFORE);
      expectedDaily = await fromRaw(DAY, DAILY_UNTIL, new Date(0));
      monthBefore = await mysqlReportStore(pool).loadMonth(reportOrg, 2026, 11, NOW);
      historyBefore = await history(NOW);
    });

    afterAll(async () => {
      await pool?.end();
    });

    it('a failed roll-up stores nothing and deletes nothing', async () => {
      const before = await snapshot();
      const failing = { ...mysqlRollupStore(pool), rollHours: async () => { throw new Error('lost the connection'); } };

      await expect(job(NOW, failing)).rejects.toThrow('lost the connection');

      const after = await snapshot();
      expect(after.raw).toBe(before.raw);
      expect(after.hourly).toEqual([]);
      expect(after.daily).toEqual([]);
    });

    it('the hourly and daily roll-ups equal the scheduled raw checks they count', async () => {
      await job(NOW);

      expect(await stored('check_rollups_hourly')).toEqual(expectedHourly);
      expect(await stored('check_rollups_daily')).toEqual(expectedDaily);
      expect((await stored('check_rollups_hourly')).filter((r) => r.monitor === a || r.monitor === b)).toEqual([
        { monitor: a, at: '2026-12-15T10:00:00.000Z', checks: 2, failed: 1, latencyCount: 2, latencySum: 600, latencyMax: 500, first: '2026-12-15T10:00:00.000Z' },
        { monitor: a, at: '2026-12-15T11:00:00.000Z', checks: 1, failed: 1, latencyCount: 0, latencySum: 0, latencyMax: null, first: '2026-12-15T11:00:00.000Z' },
        { monitor: b, at: '2026-12-15T10:00:00.000Z', checks: 1, failed: 0, latencyCount: 1, latencySum: 50, latencyMax: 50, first: '2026-12-15T10:15:00.000Z' },
      ]);
      expect((await stored('check_rollups_daily')).filter((r) => r.monitor === a)).toEqual([
        { monitor: a, at: '2026-12-15T00:00:00.000Z', checks: 3, failed: 2, latencyCount: 2, latencySum: 600, latencyMax: 500, first: '2026-12-15T10:00:00.000Z' },
      ]);
      expect(await rows(conn, 'SELECT hourly_until, daily_until FROM rollup_state')).toEqual([{ hourly_until: HOURLY_UNTIL, daily_until: DAILY_UNTIL }]);
      // Old confirmations deleted by cascade must not leave older raw checks behind.
      expect((await rows(conn, 'SELECT COUNT(*) AS n FROM checks WHERE checked_at < ?', [RAW_BEFORE]))[0].n).toBe(0);
    });

    it('a second run, in the same hour or a minute later, changes nothing', async () => {
      const before = await snapshot();

      await job(NOW);
      expect(await snapshot()).toEqual(before);
      await job(new Date(NOW.getTime() + 60_000));
      expect(await snapshot()).toEqual(before);
    });

    it('deletes the raw checks older than 7 days and keeps the newer ones', async () => {
      expect((await rows(conn, 'SELECT COUNT(*) AS n FROM checks WHERE checked_at < ?', [RAW_BEFORE]))[0].n).toBe(0);
      expect((await rows(conn, 'SELECT COUNT(*) AS n FROM checks WHERE monitor_id IN (?, ?)', [a, b]))[0].n).toBe(7);
    });

    it('the monthly report reads the same latency and history once the month\'s raw checks are gone (Q-023)', async () => {
      expect((await rows(conn, 'SELECT COUNT(*) AS n FROM checks c JOIN monitors m ON m.id = c.monitor_id WHERE m.organization_id = ?', [reportOrg]))[0].n).toBe(0);

      expect(await mysqlReportStore(pool).loadMonth(reportOrg, 2026, 11, NOW)).toEqual(monthBefore);
    });

    it('the status page keeps the monitor\'s history start once its raw checks are gone (D-023)', async () => {
      expect(historyBefore).toEqual(new Date('2026-10-20T00:00:00.000Z'));
      expect(await history(NOW)).toEqual(historyBefore);
    });

    it('never deletes a raw check whose day is not rolled; once rolled, it goes', async () => {
      const daysStuck = { ...mysqlRollupStore(pool), rollDays: async () => false };

      await job(LATER, daysStuck);
      expect((await rows(conn, "SELECT COUNT(*) AS n FROM checks WHERE monitor_id = ? AND checked_at >= '2026-12-25'", [a]))[0].n).toBe(2);

      await job(LATER);
      expect((await rows(conn, "SELECT COUNT(*) AS n FROM checks WHERE monitor_id = ? AND checked_at >= '2026-12-25'", [a]))[0].n).toBe(0);
      expect((await stored('check_rollups_daily')).filter((r) => r.monitor === a && r.at === '2026-12-25T00:00:00.000Z')).toEqual([
        { monitor: a, at: '2026-12-25T00:00:00.000Z', checks: 2, failed: 0, latencyCount: 2, latencySum: 160, latencyMax: 90, first: '2026-12-25T08:00:00.000Z' },
      ]);
    });
  });

  describe('retired monitors (D-056)', () => {
    const NOW = new Date('2026-12-03T12:00:00.000Z');
    const RETIRED = new Date('2026-11-15T00:00:00.000Z');
    const ARHIVAR = 'http://arhivar.swedencentral.cloudapp.azure.com/';
    const RETIRE = '0021_retire_arhivar.sql';
    const runRetire = async () => conn.query(await readFile(join(MIGRATIONS_DIR, RETIRE), 'utf8'));
    let pool: ReturnType<typeof createPool>;
    let org: number;
    let live: number;
    let old: number;
    let oldIncident: number;
    let resolvedIncident: number;

    beforeAll(async () => {
      pool = createPool(url!);
      org = await insertId(conn, 'INSERT INTO organizations (slug, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['retired-org', 'Retired Org', T0, T0]);
      const monitor = (name: string, siteUrl: string, retiredAt: Date | null) =>
        insertId(
          conn,
          `INSERT INTO monitors (organization_id, name, url, timeout_ms, check_tls, retired_at, created_at, updated_at)
           VALUES (?, ?, ?, 10000, 1, ?, ?, ?)`,
          [org, name, siteUrl, retiredAt, T0, T0],
        );
      live = await monitor('Live site', 'https://live.retired.example/', null);
      old = await monitor('Old site', 'https://old.retired.example/', RETIRED);
      for (const id of [live, old]) {
        await conn.query(
          "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome, latency_ms, tls_expires_at) VALUES (?, ?, ?, 'scheduled', 'up', 100, ?)",
          [id, workerId, new Date('2026-11-10T00:00:00.000Z'), new Date('2027-01-01T00:00:00.000Z')],
        );
      }
      const contact = await insertId(
        conn,
        "INSERT INTO alert_contacts (organization_id, name, channel, address, priority, created_at) VALUES (?, 'Owner', 'telegram', '300', 'primary', ?)",
        [org, T0],
      );
      oldIncident = await insertId(conn, "INSERT INTO incidents (monitor_id, started_at, cause) VALUES (?, ?, 'timeout')", [old, RETIRED]);
      resolvedIncident = await insertId(conn, "INSERT INTO incidents (monitor_id, started_at, resolved_at, cause) VALUES (?, ?, ?, 'timeout')", [
        old, new Date('2026-11-14T00:00:00.000Z'), RETIRED,
      ]);
      await conn.query("INSERT INTO incident_alerts (incident_id, kind, contact_id, created_at, sent_at) VALUES (?, 'opened', ?, ?, ?)", [
        resolvedIncident, contact, T0, T0,
      ]);
    });

    afterAll(async () => {
      await pool?.end();
    });

    it('the worker schedules only the monitors that are not retired', async () => {
      const ids = (await new MySqlStore(pool).listMonitors()).map((m) => m.id);
      expect(ids).toContain(live);
      expect(ids).not.toContain(old);
    });

    it('the status pages leave a retired monitor out', async () => {
      const page = await loadStatusData(pool, NOW, 'retired-org');
      expect(page?.groups.flatMap((g) => g.monitors.map((m) => m.name))).toEqual(['Live site']);
      const all = await loadStatusData(pool, NOW);
      expect(all?.groups.flatMap((g) => g.monitors.map((m) => m.name))).not.toContain('Old site');
    });

    it('the API lists only the monitors that are not retired, and the badge finds no retired one', async () => {
      const api = mysqlApiStore(pool, new FakeClock(NOW));
      expect((await api.monitors(org, NOW)).map((m) => m.name)).toEqual(['Live site']);
      expect(await api.monitorStatus(old, NOW)).toBeNull();
      expect(await api.monitorStatus(live, NOW)).not.toBeNull();
    });

    it('the admin still lists a retired monitor, marked retired', async () => {
      const admin = mysqlAdminStore(pool, new FakeClock(NOW));
      const [group] = await admin.monitors(org, NOW);
      expect(group.monitors.map((m) => [m.name, m.retired])).toEqual([['Live site', false], ['Old site', true]]);
      expect(await admin.monitor(old, org)).toEqual({ id: old, name: 'Old site', retired: true });
      expect(await admin.monitor(live, org)).toEqual({ id: live, name: 'Live site', retired: false });
    });

    it('sends no incident alert and no TLS warning for a retired monitor', async () => {
      const alerts = mysqlAlertStore(pool);
      expect((await alerts.openIncidents()).map((i) => i.id)).not.toContain(oldIncident);
      expect((await alerts.resolvedIncidents()).map((i) => i.id)).not.toContain(resolvedIncident);
      const certificates = (await mysqlTlsWarningStore(pool).certificates()).map((c) => c.monitorId);
      expect(certificates).toContain(live);
      expect(certificates).not.toContain(old);
    });

    it('a monthly report lists a retired monitor only for a month that starts before it was retired', async () => {
      const reports = mysqlReportStore(pool);
      expect((await reports.loadMonth(org, 2026, 11, NOW))?.monitors.map((m) => m.name)).toEqual(['Live site', 'Old site']);
      expect((await reports.loadMonth(org, 2026, 12, NOW))?.monitors.map((m) => m.name)).toEqual(['Live site']);
    });

    describe('Arhivar (0021)', () => {
      it('is retired, its organization is not public, and its history stays', async () => {
        const [arhivar] = await rows<{ id: number; retired_at: Date | null; is_public: number }>(
          conn,
          'SELECT m.id, m.retired_at, o.is_public FROM monitors m JOIN organizations o ON o.id = m.organization_id WHERE m.url = ?',
          [ARHIVAR],
        );
        expect(arhivar.retired_at).toBeInstanceOf(Date);
        expect(arhivar.is_public).toBe(0);
        expect(await loadStatusData(pool, NOW, 'arhivar')).toBeNull();
      });

      it('closes the open incident at the retirement with no resolved alert, keeps the history, and a second run changes nothing', async () => {
        const [[{ id }]] = await conn.query<RowDataPacket[]>('SELECT id FROM monitors WHERE url = ?', [ARHIVAR]);
        const arhivar = Number(id);
        const [[{ org_id: arhivarOrg }]] = await conn.query<RowDataPacket[]>('SELECT organization_id AS org_id FROM monitors WHERE id = ?', [arhivar]);
        await conn.query('UPDATE monitors SET retired_at = NULL WHERE id = ?', [arhivar]);
        await conn.query('UPDATE organizations SET is_public = TRUE WHERE id = ?', [arhivarOrg]);
        const contact = await insertId(
          conn,
          "INSERT INTO alert_contacts (organization_id, name, channel, address, priority, created_at) VALUES (?, 'Owner', 'telegram', '400', 'primary', ?)",
          [arhivarOrg, T0],
        );
        const check = await insertId(
          conn,
          "INSERT INTO checks (monitor_id, worker_id, checked_at, kind, outcome) VALUES (?, ?, ?, 'scheduled', 'down')",
          [arhivar, workerId, new Date('2026-11-30T10:00:00.000Z')],
        );
        const incident = await insertId(conn, "INSERT INTO incidents (monitor_id, started_at, cause) VALUES (?, ?, 'timeout')", [
          arhivar, new Date('2026-11-30T10:00:00.000Z'),
        ]);
        await conn.query("INSERT INTO incident_alerts (incident_id, kind, contact_id, created_at, sent_at) VALUES (?, 'opened', ?, ?, ?)", [
          incident, contact, T0, T0,
        ]);
        await conn.query(
          `INSERT INTO check_rollups_daily (monitor_id, day, checks, failed, latency_count, latency_sum_ms, latency_max_ms, first_checked_at)
           VALUES (?, '2026-12-02', 288, 0, 288, 28800, 200, '2026-12-02 00:00:00')`,
          [arhivar],
        );

        await runRetire();
        const [first] = await rows<{ retired_at: Date }>(conn, 'SELECT retired_at FROM monitors WHERE id = ?', [arhivar]);
        await runRetire();

        const [after] = await rows<{ retired_at: Date; is_public: number }>(
          conn,
          'SELECT m.retired_at, o.is_public FROM monitors m JOIN organizations o ON o.id = m.organization_id WHERE m.id = ?',
          [arhivar],
        );
        expect(first.retired_at).toBeInstanceOf(Date);
        expect(after).toEqual({ retired_at: first.retired_at, is_public: 0 });
        const [closed] = await rows<{ resolved_at: Date }>(conn, 'SELECT resolved_at FROM incidents WHERE id = ?', [incident]);
        expect(closed.resolved_at).toEqual(first.retired_at);
        const [[kept]] = await conn.query<RowDataPacket[]>(
          `SELECT (SELECT COUNT(*) FROM checks WHERE id = ?) AS checks,
                  (SELECT COUNT(*) FROM check_rollups_daily WHERE monitor_id = ?) AS rollups,
                  (SELECT COUNT(*) FROM incident_alerts WHERE incident_id = ? AND kind = 'opened') AS opened,
                  (SELECT COUNT(*) FROM incident_alerts WHERE incident_id = ? AND kind = 'resolved') AS resolved`,
          [check, arhivar, incident, incident],
        );
        expect(kept).toEqual({ checks: 1, rollups: 1, opened: 1, resolved: 0 });
        expect((await mysqlAlertStore(pool).resolvedIncidents()).map((i) => i.id)).not.toContain(incident);
      });
    });
  });
});
