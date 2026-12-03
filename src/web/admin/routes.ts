import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Clock } from '../../shared/clock.js';
import { can, sameOrigin, scopeOf, type Permission, type SignedInUser } from '../auth/access.js';
import { verifyPassword } from '../auth/password.js';
import {
  SESSION_COOKIE, clearedSessionCookie, hashToken, newSessionToken, readCookie, sessionAlive, sessionCookie,
} from '../auth/session.js';
import type { AuthStore } from '../auth/store.js';
import { parseUpdate } from './incidents.js';
import { WEEKDAY_FIELDS, parseSchedule, parseWindow } from './maintenance.js';
import {
  renderAck, renderDeleteConfirm, renderIncidents, renderLogin, renderMaintenance, renderMonitors, renderReports, ruleText, windowText,
  type FormState, type MaintenanceFormState,
} from './render.js';
import type { AckStore } from '../alerts/ack.js';
import type { ReportDownloads } from '../reports/job.js';
import type { AdminStore } from './store.js';

// Sign-in and the admin pages (D-034, D-036–D-038, D-040, D-051). Every check runs on the server: the role (D-042)
// in `guard`, the organization in the store's queries, the form fields here.

export interface AdminDeps {
  auth: AuthStore;
  store: AdminStore;
  /** `Secure` on the session cookie; true in production (D-040). */
  secureCookies: boolean;
  /** Without it, the monthly report download is not registered. */
  reports?: ReportDownloads;
  /** Without it, the acknowledge links of the alerts (/ack/:token) are not registered. */
  ack?: AckStore;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const QUICK_MINUTES = ['15', '30', '60'];
/** Only digits: anything else in an id is a page that does not exist. */
const ID = /^[1-9][0-9]{0,15}$/;
/** An acknowledge link's token: 32 random bytes, base64url (D-044). */
const ACK_TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** A monthly report file: `YYYY-MM.pdf`. */
const REPORT_FILE = /^([0-9]{4})-(0[1-9]|1[0-2])\.pdf$/;
/** What the maintenance forms send, kept to show again after a refused post. */
const WINDOW_FIELDS = ['monitor_id', 'start_date', 'start_time', 'end_date', 'end_time'];
const SCHEDULE_FIELDS = ['monitor_id', 'frequency', 'start_time', 'duration_hours', 'duration_minutes', 'starts_on', ...WEEKDAY_FIELDS.map((d) => d.name)];

type Fields = Record<string, string>;

declare module 'fastify' {
  interface FastifyRequest {
    user: SignedInUser | null;
  }
}

const fieldsOf = (request: FastifyRequest): Fields => (request.body ?? {}) as Fields;
const idOf = (request: FastifyRequest) => {
  const raw = (request.params as { id?: string }).id ?? '';
  return ID.test(raw) ? Number(raw) : null;
};

function plain(reply: FastifyReply, code: number, text: string) {
  return reply.code(code).type('text/plain; charset=utf-8').send(text);
}
const notFound = (reply: FastifyReply) => plain(reply, 404, 'This page does not exist, or it belongs to another organization.');
const html = (reply: FastifyReply, code: number, body: string) => reply.code(code).type('text/html; charset=utf-8').send(body);

export function registerAdminRoutes(app: FastifyInstance, deps: AdminDeps, clock: Clock): void {
  const { auth, store, secureCookies, reports, ack } = deps;

  // Forms arrive URL-encoded; repeated names keep the last value.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 64 * 1024 }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.decorateRequest('user', null);

  // D-040: a POST must come from a page of this site, except under /api/, where only the
  // Bearer key counts (a script sends no Origin, and no cookie is read there).
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'POST' && !request.url.startsWith('/api/') && !sameOrigin(request.headers.origin, request.headers.host)) {
      return plain(reply, 403, 'This form was sent from another site, so it was refused.');
    }
  });

  /** The signed-in user, if any. An ended session is deleted; a live one moves its idle limit. */
  const signedIn = async (request: FastifyRequest): Promise<SignedInUser | null> => {
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (!token) return null;
    const tokenHash = hashToken(token);
    const session = await auth.session(tokenHash);
    if (!session) return null;
    const now = clock.now();
    if (!sessionAlive(session, now)) {
      await auth.deleteSession(tokenHash);
      return null;
    }
    await auth.touchSession(tokenHash, now);
    return session.user;
  };

  /** D-036: no session → 303 to /login; a role without the permission → 403. Only admin routes
   *  look the session up, so the cached status page never waits on MySQL. */
  const guard = (permission: Permission) => async (request: FastifyRequest, reply: FastifyReply) => {
    request.user = await signedIn(request);
    if (!request.user) return reply.redirect('/login', 303);
    if (!can(request.user, permission)) return plain(reply, 403, 'Only an org admin can do this. Ask one in your organization.');
  };
  const user = (request: FastifyRequest) => request.user!;
  const orgLine = async (u: SignedInUser) =>
    u.organizationId === null ? 'All organizations' : ((await store.organizationName(u.organizationId)) ?? '');

  /* ---------- Sign-in ---------- */

  app.get('/login', async (_request, reply) => html(reply, 200, renderLogin({ email: '', errors: {}, wrong: false })));

  app.post('/login', async (request, reply) => {
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') {
      return plain(reply, 400, 'Send the login form.');
    }
    const fields = fieldsOf(request);
    const email = typeof fields.email === 'string' ? fields.email.trim() : '';
    const password = typeof fields.password === 'string' ? fields.password : '';
    const errors: { email?: string; password?: string } = {};
    if (!email) errors.email = 'Enter your email address.';
    else if (email.length > 255 || !EMAIL.test(email)) errors.email = 'Enter an email address like name@example.test.';
    if (!password) errors.password = 'Enter your password.';
    if (errors.email || errors.password) return html(reply, 400, renderLogin({ email, errors, wrong: false }));

    const found = await auth.userByEmail(email);
    const ok = found?.passwordHash ? await verifyPassword(password, found.passwordHash) : false;
    if (!found || !ok) return html(reply, 401, renderLogin({ email, errors: {}, wrong: true }));

    const token = newSessionToken();
    await auth.createSession(hashToken(token), found.id, clock.now());
    reply.header('set-cookie', sessionCookie(token, secureCookies));
    return reply.redirect('/admin/monitors', 303);
  });

  app.post('/logout', async (request, reply) => {
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (token) await auth.deleteSession(hashToken(token));
    reply.header('set-cookie', clearedSessionCookie(secureCookies));
    return reply.redirect('/login', 303);
  });

  /* ---------- Monitors (DS-p26-admin-monitors, D-037) ---------- */

  app.get('/admin', { preHandler: guard('view') }, async (_request, reply) => reply.redirect('/admin/monitors', 303));

  app.get<{ Querystring: { started?: string; minutes?: string; deleted?: string } }>(
    '/admin/monitors',
    { preHandler: guard('view') },
    async (request, reply) => {
      const u = user(request);
      const scope = scopeOf(u);
      const view = { org: await orgLine(u), everyOrg: scope === null, admin: can(u, 'manage_monitors') };
      let groups;
      try {
        groups = await store.monitors(scope, clock.now());
      } catch (error) {
        request.log.error(error, 'monitors could not load');
        return html(reply, 503, renderMonitors({ ...view, groups: null, notice: null }));
      }
      const { started, minutes, deleted } = request.query;
      let notice: string | null = null;
      const startedOn = typeof started === 'string' && ID.test(started)
        ? groups.flatMap((g) => g.monitors).find((m) => m.id === Number(started))
        : undefined;
      if (startedOn && typeof minutes === 'string' && QUICK_MINUTES.includes(minutes)) {
        notice = `Maintenance started for ${startedOn.name}: alerts paused for ${minutes} minutes.`;
      } else if (typeof deleted === 'string' && deleted) {
        notice = `${deleted} was deleted.`;
      }
      return html(reply, 200, renderMonitors({ ...view, groups, notice }));
    },
  );

  app.post('/admin/monitors/:id/maintenance', { preHandler: guard('maintenance') }, async (request, reply) => {
    const id = idOf(request);
    const monitor = id === null ? null : await store.monitor(id, scopeOf(user(request)));
    if (!monitor) return notFound(reply);
    const minutes = fieldsOf(request).minutes;
    if (!QUICK_MINUTES.includes(minutes)) return plain(reply, 400, 'Choose 15, 30 or 60 minutes.');
    await store.startQuickMaintenance(monitor.id, Number(minutes), user(request).id);
    return reply.redirect(`/admin/monitors?started=${monitor.id}&minutes=${minutes}`, 303);
  });

  app.get('/admin/monitors/:id/delete', { preHandler: guard('manage_monitors') }, async (request, reply) => {
    const id = idOf(request);
    const monitor = id === null ? null : await store.monitor(id, scopeOf(user(request)));
    if (!monitor) return notFound(reply);
    return html(reply, 200, renderDeleteConfirm(monitor));
  });

  app.post('/admin/monitors/:id/delete', { preHandler: guard('manage_monitors') }, async (request, reply) => {
    const id = idOf(request);
    const monitor = id === null ? null : await store.monitor(id, scopeOf(user(request)));
    if (!monitor) return notFound(reply);
    await store.deleteMonitor(monitor.id);
    return reply.redirect(`/admin/monitors?${new URLSearchParams({ deleted: monitor.name })}`, 303);
  });

  /* ---------- Scheduled maintenance (DS-p26-admin-maintenance, D-051) ---------- */

  const maintenancePage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    code: number,
    forms: { oneOff?: MaintenanceFormState; recurring?: MaintenanceFormState },
    notice: (items: Awaited<ReturnType<AdminStore['maintenanceList']>>) => string | null = () => null,
  ) => {
    const u = user(request);
    const scope = scopeOf(u);
    const now = clock.now();
    const view = { org: await orgLine(u), everyOrg: scope === null, admin: can(u, 'manage_maintenance'), now, ...forms };
    try {
      const [items, monitors] = await Promise.all([store.maintenanceList(scope, now), store.monitors(scope, now)]);
      return html(reply, code, renderMaintenance({ ...view, items, monitors, notice: notice(items) }));
    } catch (error) {
      request.log.error(error, 'maintenance could not load');
      return html(reply, 503, renderMaintenance({ ...view, items: null, monitors: [], notice: null }));
    }
  };
  const typedOf = (fields: Fields, names: string[]) =>
    Object.fromEntries(names.map((n) => [n, typeof fields[n] === 'string' ? fields[n] : '']));
  /** The monitor a form names, in the user's organization; null when it names none (a field error). */
  const formMonitor = async (fields: Fields, u: SignedInUser) => {
    const raw = typeof fields.monitor_id === 'string' ? fields.monitor_id.trim() : '';
    if (!ID.test(raw)) return null;
    return (await store.monitor(Number(raw), scopeOf(u))) ?? 'not-found';
  };

  app.get<{ Querystring: { scheduled?: string; added?: string; deleted?: string; ended?: string } }>(
    '/admin/maintenance',
    { preHandler: guard('view') },
    async (request, reply) => {
      const { scheduled, added, deleted, ended } = request.query;
      return maintenancePage(request, reply, 200, {}, (items) => {
        const now = clock.now();
        if (typeof scheduled === 'string' && ID.test(scheduled)) {
          const m = items.find((x) => x.windows.some((w) => w.id === Number(scheduled)));
          const w = m?.windows.find((x) => x.id === Number(scheduled));
          if (m && w) return `Maintenance scheduled for ${m.monitor}: ${windowText(w)}.`;
        }
        if (typeof added === 'string' && ID.test(added)) {
          const m = items.find((x) => x.schedules.some((r) => r.id === Number(added)));
          const r = m?.schedules.find((x) => x.id === Number(added));
          if (m && r) {
            const text = ruleText(r, now);
            return `Recurring maintenance added for ${m.monitor}: ${text.charAt(0).toLowerCase()}${text.slice(1)}.`;
          }
        }
        if (deleted === '1') return 'The maintenance window was deleted.';
        if (ended === '1') return 'The recurring maintenance was ended. Its past windows stay in the uptime history.';
        return null;
      });
    },
  );

  app.post('/admin/maintenance/windows', { preHandler: guard('manage_maintenance') }, async (request, reply) => {
    const u = user(request);
    const fields = fieldsOf(request);
    const monitor = await formMonitor(fields, u);
    if (monitor === 'not-found') return notFound(reply);
    const values = typedOf(fields, WINDOW_FIELDS);
    const parsed = parseWindow(fields);
    if (!parsed.ok) return maintenancePage(request, reply, 400, { oneOff: { values, errors: parsed.errors } });
    let id: number;
    try {
      id = await store.scheduleMaintenance({ monitorId: parsed.monitorId, startsAt: parsed.startsAt, endsAt: parsed.endsAt, userId: u.id });
    } catch (error) {
      request.log.error(error, 'maintenance window could not be saved');
      return maintenancePage(request, reply, 503, { oneOff: { values, errors: {}, failed: true } });
    }
    return reply.redirect(`/admin/maintenance?scheduled=${id}`, 303);
  });

  app.post('/admin/maintenance/schedules', { preHandler: guard('manage_maintenance') }, async (request, reply) => {
    const u = user(request);
    const fields = fieldsOf(request);
    const monitor = await formMonitor(fields, u);
    if (monitor === 'not-found') return notFound(reply);
    const values = typedOf(fields, SCHEDULE_FIELDS);
    const parsed = parseSchedule(fields);
    if (!parsed.ok) return maintenancePage(request, reply, 400, { recurring: { values, errors: parsed.errors } });
    let id: number;
    try {
      id = await store.addMaintenanceSchedule({ monitorId: parsed.monitorId, ...parsed.schedule, userId: u.id });
    } catch (error) {
      request.log.error(error, 'maintenance rule could not be saved');
      return maintenancePage(request, reply, 503, { recurring: { values, errors: {}, failed: true } });
    }
    return reply.redirect(`/admin/maintenance?added=${id}`, 303);
  });

  // D-051: only a scheduled window that has not started; a started one is part of the uptime history.
  app.post('/admin/maintenance/windows/:id/delete', { preHandler: guard('manage_maintenance') }, async (request, reply) => {
    const id = idOf(request);
    const w = id === null ? null : await store.maintenanceWindow(id, scopeOf(user(request)));
    if (!w) return notFound(reply);
    if (w.source !== 'scheduled' || !(await store.deleteUpcomingMaintenance(w.id, clock.now()))) {
      return plain(reply, 409, 'This window has already started, so it stays in the uptime history.');
    }
    return reply.redirect('/admin/maintenance?deleted=1', 303);
  });

  // D-031: a rule is ended, never deleted, so past uptime and reports stay the same.
  app.post('/admin/maintenance/schedules/:id/end', { preHandler: guard('manage_maintenance') }, async (request, reply) => {
    const id = idOf(request);
    const rule = id === null ? null : await store.maintenanceSchedule(id, scopeOf(user(request)));
    if (!rule) return notFound(reply);
    await store.endMaintenanceSchedule(rule.id, clock.now());
    return reply.redirect('/admin/maintenance?ended=1', 303);
  });

  /* ---------- Monthly reports (D-019, D-041) ---------- */

  if (reports) {
    app.get('/admin/reports', { preHandler: guard('manage_monitors') }, async (request, reply) => {
      const u = user(request);
      const scope = scopeOf(u);
      const view = { org: await orgLine(u), everyOrg: scope === null, now: clock.now() };
      try {
        return html(reply, 200, renderReports({ ...view, orgs: await reports.list(scope) }));
      } catch (error) {
        request.log.error(error, 'reports could not load');
        return html(reply, 503, renderReports({ ...view, orgs: null }));
      }
    });

    app.get<{ Params: { orgId: string; file: string } }>(
      '/admin/reports/:orgId/:file',
      { preHandler: guard('manage_monitors') },
      async (request, reply) => {
        const { orgId: rawOrg, file } = request.params;
        const match = REPORT_FILE.exec(file);
        const scope = scopeOf(user(request));
        if (!ID.test(rawOrg) || !match || (scope !== null && scope !== Number(rawOrg))) return notFound(reply);
        const year = Number(match[1]);
        const month = Number(match[2]);
        const now = clock.now();
        // Closed months only: the month must start before the current UTC month does.
        if (Date.UTC(year, month - 1, 1) >= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) return notFound(reply);
        const pdf = await reports.pdf(Number(rawOrg), year, month, now);
        if (!pdf) return notFound(reply);
        return reply
          .type('application/pdf')
          .header('content-disposition', `attachment; filename="uptime-report-${match[1]}-${match[2]}.pdf"`)
          .header('cache-control', 'private, no-store')
          .send(pdf);
      },
    );
  }

  /* ---------- Incidents (DS-p26-admin-incidents, D-038) ---------- */

  const incidentsPage = async (
    request: FastifyRequest, reply: FastifyReply, code: number, forms: Map<number, FormState>, ackedId: number | null = null,
  ) => {
    const u = user(request);
    const now = clock.now();
    const org = await orgLine(u);
    const view = { org, now, forms, admin: can(u, 'manage_monitors'), userId: u.id, ackedId };
    try {
      const incidents = await store.incidents(scopeOf(u), now);
      return html(reply, code, renderIncidents({ ...view, incidents }));
    } catch (error) {
      request.log.error(error, 'incidents could not load');
      return html(reply, 503, renderIncidents({ ...view, incidents: null }));
    }
  };

  app.get<{ Querystring: { posted?: string; acked?: string } }>('/admin/incidents', { preHandler: guard('view') }, async (request, reply) => {
    const { posted, acked } = request.query;
    const forms = new Map<number, FormState>();
    if (typeof posted === 'string' && ID.test(posted)) forms.set(Number(posted), { posted: true });
    const ackedId = typeof acked === 'string' && ID.test(acked) ? Number(acked) : null;
    return incidentsPage(request, reply, 200, forms, ackedId);
  });

  // D-007, D-044: any signed-in user of the organization; an incident already acknowledged or
  // resolved is left as it is, and the page says so.
  app.post('/admin/incidents/:id/ack', { preHandler: guard('view') }, async (request, reply) => {
    const id = idOf(request);
    const now = clock.now();
    const incident = id === null ? null : await store.incident(id, scopeOf(user(request)), now);
    if (!incident) return notFound(reply);
    await store.acknowledgeIncident(incident.id, user(request).id, now);
    return reply.redirect(`/admin/incidents?acked=${incident.id}#incident-${incident.id}`, 303);
  });

  /* ---------- Acknowledge links (DS-p26-ack, D-044): no session; the token is the key ---------- */

  if (ack) {
    const ackPage = (reply: FastifyReply, code: number, body: string) =>
      reply.code(code).header('cache-control', 'no-store').header('x-robots-tag', 'noindex').type('text/html; charset=utf-8').send(body);
    const byToken = async (token: string) => (ACK_TOKEN.test(token) ? ack.incidentByToken(hashToken(token)) : null);

    app.get<{ Params: { token: string }; Querystring: { done?: string } }>('/ack/:token', async (request, reply) => {
      const { token } = request.params;
      const incident = await byToken(token);
      const now = clock.now();
      if (!incident) return ackPage(reply, 404, renderAck({ incident: null, token: '', done: false, now }));
      return ackPage(reply, 200, renderAck({ incident, token, done: request.query.done === '1', now }));
    });

    app.post<{ Params: { token: string } }>('/ack/:token', async (request, reply) => {
      const { token } = request.params;
      const incident = await byToken(token);
      const now = clock.now();
      if (!incident) return ackPage(reply, 404, renderAck({ incident: null, token: '', done: false, now }));
      const acknowledged = await ack.acknowledge(incident.id, now);
      return reply.redirect(`/ack/${token}${acknowledged ? '?done=1' : ''}`, 303);
    });
  }

  app.post('/admin/incidents/:id/updates', { preHandler: guard('write_update') }, async (request, reply) => {
    const id = idOf(request);
    const now = clock.now();
    const incident = id === null ? null : await store.incident(id, scopeOf(user(request)), now);
    if (!incident) return notFound(reply);
    const fields = fieldsOf(request);
    const typed = { stage: fields.stage, body: typeof fields.body === 'string' ? fields.body : '' };
    const parsed = parseUpdate(fields);
    if (!parsed.ok) return incidentsPage(request, reply, 400, new Map([[incident.id, { ...typed, errors: parsed.errors }]]));
    try {
      await store.addIncidentUpdate({ incidentId: incident.id, userId: user(request).id, stage: parsed.stage, body: parsed.body }, now);
    } catch (error) {
      request.log.error(error, 'incident update could not be saved');
      return incidentsPage(request, reply, 503, new Map([[incident.id, { ...typed, failed: true }]]));
    }
    return reply.redirect(`/admin/incidents?posted=${incident.id}#incident-${incident.id}`, 303);
  });
}
