import type { FastifyInstance } from 'fastify';
import { FakeClock } from '../../src/shared/clock.js';
import { buildApp } from '../../src/web/app.js';
import type { AdminGroup, AdminIncident, AdminMaintenance, AdminStore, NewIncidentUpdate } from '../../src/web/admin/store.js';
import { hashPassword } from '../../src/web/auth/password.js';
import type { AuthStore, SessionRow, UserCredentials } from '../../src/web/auth/store.js';
import type { ReportDownloads } from '../../src/web/reports/job.js';
import type { ReportOrg } from '../../src/web/reports/months.js';
import type { AckIncident, AckStore } from '../../src/web/alerts/ack.js';
import { hashToken } from '../../src/web/auth/session.js';
import type { StatusData } from '../../src/web/status/model.js';

// In-memory stores for the admin routes (D-034–D-038): what the routes ask and write, without MySQL.

export const NOW = new Date('2026-11-26T14:55:00.000Z');
export const HOST = 'status.example';
export const ORIGIN = `https://${HOST}`;
export const PASSWORD = 'correct-horse-battery';
const HASH = await hashPassword(PASSWORD);

export const ORG_A = 1;
export const ORG_B = 2;
export const MONITOR_A = 10;
/** A retired monitor of ORG_A (D-056), only in `withRetired()`. */
export const MONITOR_RETIRED = 12;
export const INCIDENT_A = 20;
/** Maintenance of MONITOR_A: a one-off window that has not started, a quick one in progress, a daily rule. */
export const WINDOW_UPCOMING = 30;
export const WINDOW_IN_PROGRESS = 31;
/** A window of organization B's monitor. */
export const WINDOW_OTHER_ORG = 32;
export const SCHEDULE_A = 40;

export const USERS = {
  member: { id: 1, email: 'member@a.test', displayName: 'Mara Member', role: 'member', organizationId: ORG_A },
  orgAdmin: { id: 2, email: 'admin@a.test', displayName: 'Andrei Admin', role: 'org_admin', organizationId: ORG_A },
  otherAdmin: { id: 3, email: 'admin@b.test', displayName: 'Bianca Admin', role: 'org_admin', organizationId: ORG_B },
  global: { id: 4, email: 'global@ops.test', displayName: 'Gabi Global', role: 'global_admin', organizationId: null },
} as const;
export type Who = keyof typeof USERS | 'visitor';

export interface FakeAuth extends AuthStore {
  sessions: Map<string, SessionRow & { userId: number }>;
}

export function fakeAuth(): FakeAuth {
  const users: (UserCredentials & { email: string })[] = [
    ...Object.values(USERS).map((u) => ({ ...u, passwordHash: HASH })),
    { id: 5, email: 'nopassword@a.test', displayName: 'No Password', role: 'member', organizationId: ORG_A, passwordHash: null },
  ];
  const sessions = new Map<string, SessionRow & { userId: number }>();
  return {
    sessions,
    async userByEmail(email) {
      const u = users.find((x) => x.email === email);
      return u ? { id: u.id, displayName: u.displayName, role: u.role, organizationId: u.organizationId, passwordHash: u.passwordHash } : null;
    },
    async createSession(tokenHash, userId, now) {
      const u = users.find((x) => x.id === userId)!;
      const user = { id: u.id, displayName: u.displayName, role: u.role, organizationId: u.organizationId };
      sessions.set(tokenHash, { userId, createdAt: now, lastSeenAt: now, user });
    },
    async session(tokenHash) {
      return sessions.get(tokenHash) ?? null;
    },
    async touchSession(tokenHash, now) {
      const s = sessions.get(tokenHash);
      if (s) s.lastSeenAt = now;
    },
    async deleteSession(tokenHash) {
      sessions.delete(tokenHash);
    },
  };
}

export interface FakeAdmin extends AdminStore {
  maintenance: { monitorId: number; minutes: number; userId: number }[];
  acks: { incidentId: number; userId: number; at: Date }[];
  deleted: number[];
  updates: (NewIncidentUpdate & { at: Date })[];
  fail: { monitors?: boolean; incidents?: boolean; addUpdate?: boolean; maintenance?: boolean; saveMaintenance?: boolean };
  windows: (AdminMaintenance['windows'][number] & { monitorId: number; userId: number | null })[];
  schedules: (AdminMaintenance['schedules'][number] & { monitorId: number; userId: number | null })[];
  deletedWindows: number[];
  endedSchedules: number[];
}

type FakeWindow = FakeAdmin['windows'][number];
type FakeSchedule = FakeAdmin['schedules'][number];

export function fakeAdmin(opts: {
  groups?: AdminGroup[];
  incidents?: (AdminIncident & { organizationId: number })[];
  windows?: FakeWindow[];
  schedules?: FakeSchedule[];
} = {}): FakeAdmin {
  const groups: (AdminGroup & { organizationId: number })[] = (opts.groups as (AdminGroup & { organizationId: number })[]) ?? [
    {
      organizationId: ORG_A,
      organization: 'Campus projects',
      monitors: [{
        id: MONITOR_A, name: 'Bookings API', url: 'https://api.bookings.example/health', intervalMinutes: 1, status: 'outage',
        lastCheck: { checkedAt: new Date('2026-11-26T14:54:00.000Z'), latencyMs: null }, retired: false,
      }],
    },
    {
      organizationId: ORG_B,
      organization: 'Local businesses',
      monitors: [{
        id: 11, name: 'Hug The Mug', url: 'https://hugthemug.ro/', intervalMinutes: 5, status: 'ok',
        lastCheck: { checkedAt: new Date('2026-11-26T14:50:00.000Z'), latencyMs: 182 }, retired: false,
      }],
    },
  ];
  const incidents = opts.incidents ?? [{
    id: INCIDENT_A, organizationId: ORG_A, monitor: 'Bookings API', cause: 'timeout',
    startedAt: new Date('2026-11-26T14:02:00.000Z'), resolvedAt: null,
    updates: [{ stage: 'investigating', body: 'The bookings API does not answer.', createdAt: new Date('2026-11-26T14:10:00.000Z') }],
  }];
  const windows: FakeWindow[] = opts.windows ?? [
    { id: WINDOW_UPCOMING, monitorId: MONITOR_A, source: 'scheduled', userId: 2,
      startsAt: new Date('2026-11-28T00:00:00.000Z'), endsAt: new Date('2026-11-28T02:00:00.000Z') },
    { id: WINDOW_IN_PROGRESS, monitorId: MONITOR_A, source: 'quick', userId: 1,
      startsAt: new Date('2026-11-26T14:50:00.000Z'), endsAt: new Date('2026-11-26T15:10:00.000Z') },
    { id: WINDOW_OTHER_ORG, monitorId: 11, source: 'scheduled', userId: 3,
      startsAt: new Date('2026-11-29T00:00:00.000Z'), endsAt: new Date('2026-11-29T01:00:00.000Z') },
  ];
  /** Every day 01:00–03:00 UTC (03:00–05:00 EET) since 20 Nov 2026. */
  const schedules: FakeSchedule[] = opts.schedules ?? [
    { id: SCHEDULE_A, monitorId: MONITOR_A, userId: 2, frequency: 'daily', weekdays: [], startMinute: 60, durationMinutes: 120,
      startsOn: new Date('2026-11-20T00:00:00.000Z'), endedAt: null },
  ];
  const orgOf = (monitorId: number) => groups.find((g) => g.monitors.some((m) => m.id === monitorId))!;
  const inScope = (monitorId: number, orgId: number | null) => orgId === null || orgOf(monitorId).organizationId === orgId;
  const monitorName = (monitorId: number) => orgOf(monitorId).monitors.find((m) => m.id === monitorId)!.name;
  let nextId = 100;
  const store: FakeAdmin = {
    windows,
    schedules,
    deletedWindows: [],
    endedSchedules: [],
    maintenance: [],
    acks: [],
    deleted: [],
    updates: [],
    fail: {},
    async organizationName(id) {
      return groups.find((g) => g.organizationId === id)?.organization ?? null;
    },
    async monitors(orgId) {
      if (store.fail.monitors) throw new Error('database down');
      return groups.filter((g) => orgId === null || g.organizationId === orgId).map(({ organization, monitors }) => ({ organization, monitors }));
    },
    async monitor(id, orgId) {
      for (const g of groups) {
        const m = g.monitors.find((x) => x.id === id);
        if (m && (orgId === null || g.organizationId === orgId)) return { id: m.id, name: m.name, retired: m.retired };
      }
      return null;
    },
    async startQuickMaintenance(monitorId, minutes, userId) {
      store.maintenance.push({ monitorId, minutes, userId });
    },
    async deleteMonitor(id) {
      store.deleted.push(id);
    },
    async incidents(orgId) {
      if (store.fail.incidents) throw new Error('database down');
      return incidents.filter((i) => orgId === null || i.organizationId === orgId).map(({ organizationId: _, ...i }) => i);
    },
    async incident(id, orgId) {
      const i = incidents.find((x) => x.id === id && (orgId === null || x.organizationId === orgId));
      return i ? { id: i.id } : null;
    },
    async acknowledgeIncident(id, userId, now) {
      const i = incidents.find((x) => x.id === id);
      if (!i || i.resolvedAt !== null || i.acknowledged) return false;
      i.acknowledged = { at: now, byUserId: userId, by: Object.values(USERS).find((u) => u.id === userId)?.displayName ?? null };
      store.acks.push({ incidentId: id, userId, at: now });
      return true;
    },
    async addIncidentUpdate(u, now) {
      if (store.fail.addUpdate) throw new Error('database down');
      store.updates.push({ ...u, at: now });
    },
    async maintenanceList(orgId, now) {
      if (store.fail.maintenance) throw new Error('database down');
      const result: AdminMaintenance[] = [];
      for (const g of groups) {
        if (orgId !== null && g.organizationId !== orgId) continue;
        for (const m of g.monitors) {
          const w = windows.filter((x) => x.monitorId === m.id && x.endsAt > now)
            .map(({ id, startsAt, endsAt, source }) => ({ id, startsAt, endsAt, source }));
          const s = schedules.filter((x) => x.monitorId === m.id && x.endedAt === null)
            .map(({ monitorId: _, userId: __, ...rule }) => rule);
          if (w.length || s.length) result.push({ organization: g.organization, monitorId: m.id, monitor: m.name, windows: w, schedules: s });
        }
      }
      return result;
    },
    async scheduleMaintenance(w) {
      if (store.fail.saveMaintenance) throw new Error('database down');
      const id = nextId++;
      windows.push({ id, monitorId: w.monitorId, startsAt: w.startsAt, endsAt: w.endsAt, source: 'scheduled', userId: w.userId });
      return id;
    },
    async addMaintenanceSchedule(rule) {
      if (store.fail.saveMaintenance) throw new Error('database down');
      const id = nextId++;
      schedules.push({ ...rule, id, endedAt: null });
      return id;
    },
    async maintenanceWindow(id, orgId) {
      const w = windows.find((x) => x.id === id && inScope(x.monitorId, orgId));
      return w ? { id: w.id, monitor: monitorName(w.monitorId), startsAt: w.startsAt, source: w.source } : null;
    },
    async deleteUpcomingMaintenance(id, now) {
      const i = windows.findIndex((x) => x.id === id && x.source === 'scheduled' && x.startsAt > now);
      if (i < 0) return false;
      windows.splice(i, 1);
      store.deletedWindows.push(id);
      return true;
    },
    async maintenanceSchedule(id, orgId) {
      const s = schedules.find((x) => x.id === id && x.endedAt === null && inScope(x.monitorId, orgId));
      return s ? { id: s.id, monitor: monitorName(s.monitorId) } : null;
    },
    async endMaintenanceSchedule(id, now) {
      const s = schedules.find((x) => x.id === id)!;
      s.endedAt = now;
      store.endedSchedules.push(id);
    },
  };
  return store;
}

/** Acknowledge links (D-044): token → incident, as the alert dispatcher stores them (hashed). */
export const ACK_TOKEN = 'a'.repeat(43);
export const ACK_TOKEN_RESOLVED = 'r'.repeat(43);

export interface FakeAck extends AckStore {
  incidents: Map<string, AckIncident>;
  acks: { incidentId: number; at: Date }[];
}

export function fakeAck(): FakeAck {
  const incidents = new Map<string, AckIncident>([
    [hashToken(ACK_TOKEN), {
      id: INCIDENT_A, organization: 'Campus projects', monitor: 'Bookings API', cause: 'timeout',
      startedAt: new Date('2026-11-26T14:02:00.000Z'), resolvedAt: null, acknowledgedAt: null, acknowledgedBy: null,
    }],
    [hashToken(ACK_TOKEN_RESOLVED), {
      id: 37, organization: 'Campus projects', monitor: 'Hug The Mug', cause: 'connection',
      startedAt: new Date('2026-11-24T09:08:00.000Z'), resolvedAt: new Date('2026-11-24T09:20:00.000Z'), acknowledgedAt: null, acknowledgedBy: null,
    }],
  ]);
  const ack: FakeAck = {
    incidents,
    acks: [],
    async incidentByToken(tokenHash) {
      return incidents.get(tokenHash) ?? null;
    },
    async acknowledge(incidentId, now) {
      const i = [...incidents.values()].find((x) => x.id === incidentId)!;
      if (i.resolvedAt !== null || i.acknowledgedAt !== null) return false;
      i.acknowledgedAt = now;
      ack.acks.push({ incidentId, at: now });
      return true;
    },
  };
  return ack;
}

/** Monthly report PDFs (D-019): one fake file per organization and month asked for. */
export interface FakeReports extends ReportDownloads {
  asked: { orgId: number; year: number; month: number }[];
  orgs: ReportOrg[];
  fail: boolean;
}

export function fakeReports(): FakeReports {
  const reports: FakeReports = {
    asked: [],
    fail: false,
    orgs: [
      {
        id: ORG_A, name: 'Campus projects', createdAt: new Date('2026-08-15T09:00:00.000Z'),
        reports: [
          { month: '2026-10', emailedAt: null, emailedTo: null, lastError: 'SMTP 421 try again later' },
          { month: '2026-09', emailedAt: new Date('2026-10-01T00:00:04.000Z'), emailedTo: 2, lastError: null },
        ],
      },
      { id: ORG_B, name: 'Local businesses', createdAt: new Date('2026-09-01T00:00:00.000Z'), reports: [] },
    ],
    async list(orgId) {
      if (reports.fail) throw new Error('database down');
      return reports.orgs.filter((o) => orgId === null || o.id === orgId);
    },
    async pdf(orgId, year, month) {
      if (orgId !== ORG_A && orgId !== ORG_B) return null;
      reports.asked.push({ orgId, year, month });
      return Buffer.from(`%PDF-fake ${orgId} ${year}-${month}`);
    },
  };
  return reports;
}

export interface Harness {
  app: FastifyInstance;
  clock: FakeClock;
  auth: FakeAuth;
  admin: FakeAdmin;
  reports: FakeReports;
  ack: FakeAck;
}

/** The default admin store with a retired monitor in ORG_A (D-056). */
export function withRetired(): FakeAdmin {
  return fakeAdmin({
    groups: [{
      organizationId: ORG_A,
      organization: 'Campus projects',
      monitors: [
        {
          id: MONITOR_A, name: 'Bookings API', url: 'https://api.bookings.example/health', intervalMinutes: 1, status: 'outage',
          lastCheck: { checkedAt: new Date('2026-11-26T14:54:00.000Z'), latencyMs: null }, retired: false,
        },
        {
          id: MONITOR_RETIRED, name: 'Old archive', url: 'http://archive.example/', intervalMinutes: 5, status: 'nodata',
          lastCheck: { checkedAt: new Date('2026-11-20T10:00:00.000Z'), latencyMs: 90 }, retired: true,
        },
      ],
    } as AdminGroup],
  });
}

export function harness(opts: { admin?: FakeAdmin; secureCookies?: boolean; status?: StatusData } = {}): Harness {
  const clock = new FakeClock(NOW);
  const auth = fakeAuth();
  const admin = opts.admin ?? fakeAdmin();
  const reports = fakeReports();
  const ack = fakeAck();
  const status = opts.status ?? { groups: [] };
  const app = buildApp({}, {
    clock,
    status: { load: async () => status, readVersion: async () => 1 },
    admin: { auth, store: admin, secureCookies: opts.secureCookies ?? false, reports, ack },
  });
  return { app, clock, auth, admin, reports, ack };
}

export const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();

/** A POST as a browser on this site sends it: same Origin, form-encoded. */
export function post(app: FastifyInstance, url: string, fields: Record<string, string>, cookie?: string) {
  return app.inject({
    method: 'POST',
    url,
    headers: {
      host: HOST,
      origin: ORIGIN,
      'content-type': 'application/x-www-form-urlencoded',
      ...(cookie ? { cookie } : {}),
    },
    payload: form(fields),
  });
}

export function get(app: FastifyInstance, url: string, cookie?: string) {
  return app.inject({ method: 'GET', url, headers: { host: HOST, ...(cookie ? { cookie } : {}) } });
}

/** Signs in and returns the `sid=…` pair to send back. */
export async function signIn(app: FastifyInstance, who: Exclude<Who, 'visitor'>): Promise<string> {
  const response = await post(app, '/login', { email: USERS[who].email, password: PASSWORD });
  if (response.statusCode !== 303) throw new Error(`sign-in failed: ${response.statusCode}`);
  const setCookie = String(response.headers['set-cookie']);
  return setCookie.split(';')[0];
}
