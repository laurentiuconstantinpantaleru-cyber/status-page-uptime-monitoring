import { css, render, type HeaderView } from '../page.js';
import { duration } from '../status/model.js';
import { LABEL, incidentTitle, shownTime, stageLabel, timeline } from '../status/render.js';
import { clockText, localDateValue, localDayText, localWeekday, sameLocalDay, shortDateText, timeText, zoneOf } from '../../shared/time.js';
import { occurrences, type MaintenanceSchedule } from '../../shared/maintenance.js';
import { WEEKDAY_FIELDS } from './maintenance.js';
import type { UpdateErrors } from './incidents.js';
import { STAGES } from './incidents.js';
import { monthTitle } from '../../shared/report.js';
import { nextFirst, reportMonths, type ReportOrg } from '../reports/months.js';
import type { AckIncident } from '../alerts/ack.js';
import type { AdminGroup, AdminIncident, AdminMaintenance } from './store.js';
import { text } from '../../shared/text.js';

const H = text.header;
const A = text.admin;

// The sign-in and admin pages (DS-p26-login, DS-p26-admin-monitors, DS-p26-admin-incidents, DS-p26-admin-reports,
// DS-p26-admin-maintenance).
// Eta escapes every value (autoEscape), so names, URLs and update texts stay text (XSS).

const ADMIN_CSS = css('admin.css');
const LOGIN_CSS = css('login.css');
const ACK_CSS = css('ack.css');

/** `admin`: the user may download reports (D-052), so Reports is linked; members never see it. */
function adminHeader(current: 'monitors' | 'incidents' | 'maintenance' | 'reports', admin: boolean): HeaderView {
  return {
    brandHref: '/status',
    links: [
      { label: H.status, href: '/status', current: false },
      { label: H.dashboard, href: '/admin/monitors', current: current === 'monitors' },
      { label: H.incidents, href: '/admin/incidents', current: current === 'incidents' },
      { label: H.maintenance, href: '/admin/maintenance', current: current === 'maintenance' },
      ...(admin ? [{ label: H.reports, href: '/admin/reports', current: current === 'reports' }] : []),
      { label: H.api, href: '/api', current: false },
      { label: H.docs, href: '/docs', current: false },
    ],
    account: 'signed-in',
  };
}

/** The public header (D-048); Login is the current page. */
const LOGIN_HEADER: HeaderView = {
  brandHref: '/status',
  links: [
    { label: H.status, href: '/status', current: false },
    { label: H.api, href: '/api', current: false },
    { label: H.docs, href: '/docs', current: false },
  ],
  account: 'login-current',
};

export interface LoginView {
  email: string;
  errors: { email?: string; password?: string };
  wrong: boolean;
}

export function renderLogin(view: LoginView): string {
  return render('login.html', { css: LOGIN_CSS, header: LOGIN_HEADER, title: text.login.title, ...view });
}

export interface MonitorsView {
  groups: AdminGroup[] | null;
  /** The organization line above the heading: its name, or all organizations. */
  org: string;
  everyOrg: boolean;
  admin: boolean;
  notice: string | null;
}

export function renderMonitors(view: MonitorsView): string {
  const groups = (view.groups ?? []).map((g) => ({
    organization: g.organization,
    monitors: g.monitors.map((m) => ({
      id: m.id,
      name: m.name,
      url: m.url,
      status: m.retired ? 'nodata' : m.status,
      label: m.retired ? A.monitors.retired : LABEL[m.status],
      retired: m.retired,
      interval: m.intervalMinutes,
      last: m.lastCheck ? { time: timeText(m.lastCheck.checkedAt), latency: m.lastCheck.latencyMs } : null,
    })),
  }));
  return render('admin/monitors.html', {
    css: ADMIN_CSS,
    header: adminHeader('monitors', view.admin),
    title: A.monitors.title,
    org: view.org,
    error: view.groups === null,
    groups,
    showGroups: view.everyOrg,
    admin: view.admin,
    notice: view.notice,
  });
}

/** Only org and global admins reach this page, so Reports is linked. */
export function renderDeleteConfirm(monitor: { id: number; name: string }): string {
  return render('admin/monitor-delete.html', { css: ADMIN_CSS, header: adminHeader('monitors', true), title: A.deleteMonitor.title, monitor });
}

/** What one incident's form shows: what was typed, its errors, or that it was posted. */
export interface FormState {
  stage?: string;
  body?: string;
  errors?: UpdateErrors;
  failed?: boolean;
  posted?: boolean;
}

export interface IncidentsView {
  incidents: AdminIncident[] | null;
  org: string;
  now: Date;
  forms: Map<number, FormState>;
  admin: boolean;
  /** The signed-in user, so their own acknowledgment reads "by you". */
  userId: number;
  /** The incident just acknowledged on this page, announced as a status. */
  ackedId: number | null;
}

export function renderIncidents(view: IncidentsView): string {
  const { now } = view;
  const form = (id: number) => {
    const f = view.forms.get(id) ?? {};
    return {
      stage: f.stage ?? null,
      body: f.body ?? '',
      errors: f.errors ?? {},
      failed: f.failed ?? false,
      posted: f.posted ?? false,
      open: Boolean(view.forms.get(id)),
    };
  };
  const all = view.incidents ?? [];
  const ackLine = (i: AdminIncident) => {
    const a = i.acknowledged;
    if (!a) return null;
    const who = a.byUserId === null ? A.incidents.byLink : a.byUserId === view.userId ? A.incidents.byYou : A.incidents.by(a.by);
    return { text: A.incidents.acked(who, shownTime(a.at, now).text), status: view.ackedId === i.id };
  };
  const open = all.filter((i) => i.resolvedAt === null).map((i) => ({
    id: i.id,
    ack: ackLine(i),
    title: incidentTitle(i.monitor, i),
    stage: i.updates.length ? stageLabel(i.updates[0].stage) : null,
    started: shownTime(i.startedAt, now).text,
    downFor: duration(now.getTime() - i.startedAt.getTime()),
    updates: timeline(i.updates, now),
    form: form(i.id),
  }));
  const past = all.filter((i) => i.resolvedAt !== null).map((i) => ({
    id: i.id,
    title: incidentTitle(i.monitor, i),
    day: localDayText(i.startedAt),
    lasted: duration(i.resolvedAt!.getTime() - i.startedAt.getTime()),
    updates: timeline(i.updates, now),
    form: form(i.id),
  }));
  return render('admin/incidents.html', {
    css: ADMIN_CSS,
    header: adminHeader('incidents', view.admin),
    title: A.incidents.title,
    org: view.org,
    error: view.incidents === null,
    open,
    past,
    stages: STAGES.map((s) => ({ value: s, label: stageLabel(s) })),
  });
}

export interface ReportsView {
  /** Null when they could not load. */
  orgs: ReportOrg[] | null;
  org: string;
  everyOrg: boolean;
  now: Date;
}

/** Months shown at once; the older ones are folded under a <details>. */
const RECENT_MONTHS = 12;

/* DS-p26-admin-reports (D-041): how each closed month's report was sent, and its download. */
export function renderReports(view: ReportsView): string {
  const sent = (state: ReturnType<typeof reportMonths>[number]['state']) => {
    switch (state.kind) {
      case 'emailed': {
        const d = state.at;
        return { icon: 'ok', text: A.reports.emailed(state.to, shortDateText(d), timeText(d)) };
      }
      case 'failed':
        return { icon: 'degraded', text: A.reports.failed };
      case 'waiting':
        return { icon: 'degraded', text: A.reports.waiting };
      default:
        return { icon: 'nodata', text: A.reports.onDemand };
    }
  };
  const first = nextFirst(view.now);
  const orgs = (view.orgs ?? []).map((o) => {
    const months = reportMonths(o, view.now).map((m) => ({ title: m.title, href: m.href, ...sent(m.state) }));
    return { name: o.name, recent: months.slice(0, RECENT_MONTHS), older: months.slice(RECENT_MONTHS) };
  });
  return render('admin/reports.html', {
    css: ADMIN_CSS,
    header: adminHeader('reports', true),
    title: A.reports.title,
    org: view.org,
    error: view.orgs === null,
    orgs,
    showOrgs: view.everyOrg,
    firstReport: `1 ${monthTitle(first.getUTCFullYear(), first.getUTCMonth() + 1)}`,
  });
}

const ACK_HEADER: HeaderView = { ...LOGIN_HEADER, account: 'login' };

export interface AckView {
  /** Null: the link does not work (unknown or malformed token). */
  incident: AckIncident | null;
  token: string;
  /** Just acknowledged through this page's form. */
  done: boolean;
  now: Date;
}

/* DS-p26-ack (D-044): an alert's acknowledge link. GET shows; only the form's POST acknowledges. */
export function renderAck(view: AckView): string {
  const { incident: i, now } = view;
  const base = { css: ACK_CSS, header: ACK_HEADER, title: text.ack.title };
  if (!i) return render('ack.html', { ...base, invalid: true });
  const at = (d: Date) => shownTime(d, now).text;
  const state = i.resolvedAt !== null ? 'resolved' : i.acknowledgedAt === null ? 'open' : view.done ? 'done' : 'already';
  const by = i.acknowledgedBy ? text.ack.by(i.acknowledgedBy) : text.ack.byLink;
  return render('ack.html', {
    ...base,
    invalid: false,
    state,
    token: view.token,
    title: incidentTitle(i.monitor, i),
    organization: i.organization,
    since: at(i.startedAt),
    downFor: duration(now.getTime() - i.startedAt.getTime()),
    resolvedFrom: at(i.startedAt),
    resolvedTo: i.resolvedAt ? at(i.resolvedAt) : '',
    ackedAt: i.acknowledgedAt ? at(i.acknowledgedAt) : '',
    by,
  });
}


/* ---------- Maintenance (DS-p26-admin-maintenance, D-051) ---------- */

const DAY_MS = 24 * 60 * 60 * 1000;

/** `dum., 6 dec. 2026, 02:00 – 04:00 EET`; the end's day and zone are written when they differ. */
export function windowText(w: { startsAt: Date; endsAt: Date }): string {
  const { startsAt: s, endsAt: e } = w;
  const start = `${localDayText(s)}, ${clockText(s)}`;
  if (!sameLocalDay(s, e)) return `${start} ${zoneOf(s)} – ${localDayText(e)}, ${timeText(e)}`;
  return zoneOf(s) === zoneOf(e) ? `${start} – ${timeText(e)}` : `${start} ${zoneOf(s)} – ${timeText(e)}`;
}

/**
 * `Săptămânal, Lun și Joi, 03:00–05:00 EET`: the rule as its next window falls on the Romania clock, so a
 * rule set in winter reads an hour later in summer (D-053).
 */
export function ruleText(rule: MaintenanceSchedule, now: Date): string {
  const from = new Date(Math.max(now.getTime(), rule.startsOn.getTime()));
  const next = occurrences(rule, from, new Date(from.getTime() + 8 * DAY_MS))[0];
  if (!next) return A.maintenance.noMoreWindows;
  const end = new Date(next.startsAt.getTime() + rule.durationMinutes * 60_000);
  const times = `${clockText(next.startsAt)}–${clockText(end)} ${zoneOf(next.startsAt)}`;
  if (rule.frequency === 'daily') return A.maintenance.everyDay(times);
  const week = occurrences(rule, next.startsAt, new Date(next.startsAt.getTime() + 7 * DAY_MS));
  const days = new Set(week.map((w) => localWeekday(w.startsAt)));
  return A.maintenance.everyWeek(WEEKDAY_FIELDS.filter((d) => days.has(d.day)).map((d) => d.label), times);
}

/** What a maintenance form shows again after a refused or failed post. */
export interface MaintenanceFormState {
  values: Record<string, string>;
  errors: Record<string, string | undefined>;
  failed?: boolean;
}

export interface MaintenanceView {
  /** Null when they could not load. */
  items: AdminMaintenance[] | null;
  /** The monitors the forms offer. */
  monitors: AdminGroup[];
  org: string;
  everyOrg: boolean;
  /** Org or global admin: the forms, Delete and End rule (D-052); Reports in the header. */
  admin: boolean;
  now: Date;
  oneOff?: MaintenanceFormState;
  recurring?: MaintenanceFormState;
  notice: string | null;
}

export function renderMaintenance(view: MaintenanceView): string {
  const { now } = view;
  const today = localDateValue(now);
  const oneOff = view.oneOff ?? { values: { start_date: today, end_date: today }, errors: {} };
  const recurring = view.recurring ?? { values: { frequency: 'daily', duration_minutes: '0', starts_on: today }, errors: {} };
  const organizations: { name: string; monitors: object[] }[] = [];
  for (const m of view.items ?? []) {
    if (organizations.at(-1)?.name !== m.organization) organizations.push({ name: m.organization, monitors: [] });
    const rules = m.schedules.map((r) => ({
      kind: 'recurring',
      id: r.id,
      when: ruleText(r, now),
      meta: A.maintenance.ruleMeta(r.frequency === 'daily', duration(r.durationMinutes * 60_000), shortDateText(new Date(r.startsOn.getTime() + r.startMinute * 60_000))),
      action: view.admin ? { href: `/admin/maintenance/schedules/${r.id}/end`, label: A.maintenance.endRule } : null,
    }));
    const windows = m.windows.map((w) => {
      const started = w.startsAt <= now;
      return {
        kind: started ? 'progress' : 'once',
        id: w.id,
        when: started ? A.maintenance.nowUntil(sameLocalDay(now, w.endsAt) ? timeText(w.endsAt) : `${localDayText(w.endsAt)}, ${timeText(w.endsAt)}`) : windowText(w),
        meta: w.source === 'quick' ? A.maintenance.quick : A.maintenance.onceMeta(duration(w.endsAt.getTime() - w.startsAt.getTime())),
        action: view.admin && !started && w.source === 'scheduled' ? { href: `/admin/maintenance/windows/${w.id}/delete`, label: A.maintenance.delete } : null,
      };
    });
    organizations.at(-1)!.monitors.push({ name: m.monitor, items: [...rules, ...windows] });
  }
  return render('admin/maintenance.html', {
    css: ADMIN_CSS,
    header: adminHeader('maintenance', view.admin),
    title: A.maintenance.title,
    org: view.org,
    admin: view.admin,
    error: view.items === null,
    organizations,
    showGroups: view.everyOrg,
    monitors: view.monitors.map((g) => ({ organization: g.organization, monitors: g.monitors.map((m) => ({ id: String(m.id), name: m.name })) })),
    weekdays: WEEKDAY_FIELDS,
    oneOff: { ...oneOff, failed: oneOff.failed ?? false },
    recurring: { ...recurring, failed: recurring.failed ?? false },
    notice: view.notice,
  });
}
