import {
  days, duration, hhmm, monitorStatus, monitorUptime, nextRender, pastIncidents, responseSeries, startOfUtcDay, worstOf,
  type IncidentUpdate, type MonitorData, type Period, type SeriesPoint, type Status, type StatusData,
} from './model.js';
import type { RenderedPage } from './cache.js';
import { STATUSES, css, publicFile, render, type HeaderView } from '../page.js';

const CSS = css('status.css');
const CHART_JS = publicFile('status-chart.js');
export const LABEL: Record<Status, string> = { ok: 'Operational', degraded: 'Degraded', outage: 'Down', maint: 'Maintenance', nodata: 'No data yet' };
const DAY_LABEL: Record<Status, string> = { ...LABEL, nodata: 'No data' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const longDay = (d: Date) => `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

/** An incident has no written title, so it is named after its monitor and the cause it opened with. */
const CAUSE_PHRASE: Record<string, string> = {
  timeout: 'timed out',
  http_5xx: 'returned server errors',
  unexpected_status: 'returned an unexpected status',
  keyword_missing: 'is missing its expected text',
  dns: 'could not be found in DNS',
  tls: 'has a TLS certificate problem',
  connection: 'could not be reached',
};
export const incidentTitle = (monitor: string, incident: Period) => `${monitor} ${CAUSE_PHRASE[incident.cause ?? ''] ?? 'is down'}`;
export const stageLabel = (stage: IncidentUpdate['stage']) => stage[0].toUpperCase() + stage.slice(1);

/** A time in UTC, with the day when it is not on the day of `today`. */
export function utcTime(at: Date, today: Date): { iso: string; text: string } {
  const sameDay = startOfUtcDay(at).getTime() === startOfUtcDay(today).getTime();
  return { iso: at.toISOString(), text: `${sameDay ? '' : `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} `}${hhmm(at)} UTC` };
}

export function timeline(updates: IncidentUpdate[], today: Date) {
  return updates.map((u) => ({ stage: stageLabel(u.stage), body: u.body, time: utcTime(u.createdAt, today) }));
}

/** Status goes to the top, API to the badge and API section in the footer. */
const HEADER: HeaderView = {
  brandHref: '#top',
  apiDocsHref: '#api-docs',
  links: [
    { label: 'Status', href: '#top', current: true },
    { label: 'Dashboard', href: '/admin', current: false },
    { label: 'API', href: '#api-docs', current: false },
    { label: 'Docs', href: '/docs', current: false },
  ],
};

function listNames(names: string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The main board (DS-p26-public-status): the worst status as a count, by name below it; the rest in the tally. */
function banner(monitors: { name: string; status: Status }[]): { worst: Status; headline: string; summary: string } {
  const worst = worstOf(monitors.map((m) => m.status));
  const named = (s: Status) => monitors.filter((m) => m.status === s).map((m) => m.name);
  if (monitors.length === 0) {
    return { worst, headline: 'No components yet', summary: 'Each component appears here after its first check.' };
  }
  if (worst === 'nodata') {
    return { worst, headline: 'No data yet', summary: 'Each component shows its status after its first check.' };
  }
  if (worst === 'ok') {
    return { worst, headline: 'All components operational', summary: 'Every component passed its last check.' };
  }
  const names = named(worst);
  const components = (n: number) => `${n} ${n === 1 ? 'component' : 'components'}`;
  const headline = {
    outage: `${components(names.length)} down`,
    degraded: `${components(names.length)} slow`,
    maint: 'Maintenance in progress',
  }[worst];
  const verb = { outage: 'down', degraded: 'slow', maint: 'in maintenance' }[worst];
  const summary = `${listNames(names)} ${names.length > 1 ? 'are' : 'is'} ${verb}. Everything else is working.`;
  return { worst, headline, summary };
}

const TALLY: [Status, string][] = [['outage', 'Down'], ['degraded', 'Slow'], ['maint', 'Maintenance'], ['ok', 'Operational']];

/** Active incidents, then slow components, then maintenance in progress, each with its time (D-047). */
function announcements(data: StatusData, now: Date) {
  const monitors = data.groups.flatMap((g) => g.monitors);
  const incidents = monitors.flatMap((m) => m.incidents.filter((i) => i.resolvedAt === null).map((i) => {
    const updates = i.updates ?? [];
    return {
      kind: 'incident', status: 'outage' as Status, at: utcTime(i.startedAt, now), clock: hhmm(i.startedAt),
      title: incidentTitle(m.name, i), affects: m.name,
      stage: updates.length ? stageLabel(updates[0].stage) : null,
      downFor: duration(now.getTime() - i.startedAt.getTime()),
      updates: timeline(updates, now),
    };
  }));
  const slow = monitors.filter((m) => monitorStatus(m, now) === 'degraded').map((m) => ({
    kind: 'slow', status: 'degraded' as Status, at: utcTime(m.lastCheck!.checkedAt, now), clock: hhmm(m.lastCheck!.checkedAt),
    title: `${m.name} is slow`, affects: m.name, latencyMs: m.lastCheck!.latencyMs,
  }));
  const maintenance = monitors.filter((m) => monitorStatus(m, now) === 'maint').map((m) => {
    const w = m.maintenance.find((x) => x.startsAt <= now && now < x.endsAt)!;
    return {
      kind: 'maint', status: 'maint' as Status, at: utcTime(w.startsAt, now), clock: hhmm(w.startsAt), until: utcTime(w.endsAt, now),
      title: `Planned maintenance on ${m.name}`, affects: m.name,
    };
  });
  return [...incidents, ...slow, ...maintenance];
}

/** JSON for a script element: no "<", ">" or "&" can end it or start markup. */
const scriptJson = (value: unknown) => JSON.stringify(value)
  .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const point = (p: SeriesPoint) => [p.meanMs, p.maxMs, p.checks];
const cell = (p: SeriesPoint) => (p.meanMs !== null ? `${p.meanMs} ms` : p.checks > 0 ? 'no answers' : 'no checks');

/** The response time chart (D-047): every monitor with data; the first one's 24 hours also as a table. */
function chart(monitors: MonitorData[], now: Date) {
  const series = monitors.map((m) => ({ name: m.name, series: responseSeries(m, now) })).filter((m) => m.series !== null);
  if (series.length === 0) return null;
  const first = series[0].series!;
  const answered = first.hours.filter((p) => p.meanMs !== null);
  return {
    json: scriptJson({
      hourStart: first.hours[0].start.toISOString(),
      dayStart: first.days[0].start.toISOString(),
      monitors: series.map((m) => ({ name: m.name, hours: m.series!.hours.map(point), days: m.series!.days.map(point) })),
    }),
    names: series.map((m) => m.name),
    mean: answered.length ? `${Math.round(answered.reduce((a, p) => a + p.meanMs!, 0) / answered.length)} ms` : '—',
    slowest: answered.length ? `${Math.max(...answered.map((p) => p.maxMs ?? 0))} ms` : '—',
    rows: first.hours.map((p) => ({ label: hhmm(p.start), value: cell(p) })),
  };
}

function page(view: Record<string, unknown>): string {
  return render('status.html', { css: CSS, header: HEADER, org: null, tally: [], chart: null, chartJs: '', defaultTheme: 'dark', ...view });
}

export function renderStatusPage(data: StatusData, now: Date): RenderedPage {
  const groups = data.groups.map((group) => ({
    name: group.name,
    count: `${group.monitors.length} ${group.monitors.length === 1 ? 'component' : 'components'}`,
    monitors: group.monitors.map((monitor) => {
      const status = monitorStatus(monitor, now);
      return {
        name: monitor.name,
        status,
        label: LABEL[status],
        uptime90: monitorUptime(monitor, now, 90),
        uptime30: monitorUptime(monitor, now, 30),
        days: days(monitor, now).map((day, i, all) => ({
          status: day.status,
          label: DAY_LABEL[day.status],
          detail: day.detail,
          date: `${longDay(day.date)}${i === all.length - 1 ? ' (today)' : ''}`,
          /* DESIGN.md mobile breakpoint: only the last 30 days show */
          older: i < all.length - 30,
          tabindex: i === all.length - 1 ? 0 : -1,
        })),
      };
    }),
  }));
  const flat = groups.flatMap((g) => g.monitors);
  const past = pastIncidents(data, now).map((day) => ({
    iso: day.date.toISOString().slice(0, 10),
    label: longDay(day.date),
    items: day.items.map(({ monitor, incident }) => {
      const updates = incident.updates ?? [];
      return {
        clock: hhmm(incident.startedAt),
        title: incidentTitle(monitor, incident),
        affects: monitor,
        lasted: duration(incident.resolvedAt!.getTime() - incident.startedAt.getTime()),
        summary: updates[0]?.body ?? null,
        updates: timeline(updates, day.date),
      };
    }),
  }));
  const html = page({
    error: false,
    groups,
    active: announcements(data, now),
    past,
    tally: TALLY.map(([status, label]) => ({ status, label, n: flat.filter((m) => m.status === status).length })),
    chart: chart(data.groups.flatMap((g) => g.monitors), now),
    chartJs: CHART_JS,
    // A day is never degraded (D-023), so the band's legend leaves it out.
    legend: STATUSES.filter((s) => s !== 'degraded').map((s) => ({ status: s, label: DAY_LABEL[s] })),
    updatedIso: now.toISOString(),
    updatedHhmm: hhmm(now),
    org: data.organization ?? null,
    ...banner(flat),
  });
  return { html, validUntil: nextRender(data, now) };
}

export function renderErrorPage(): string {
  return page({
    error: true,
    groups: [],
    active: [],
    past: [],
    legend: [],
    worst: 'nodata',
    headline: 'Status could not load',
    summary: 'This page could not reach the status service, so it cannot show current status, uptime or incidents. Try again in a moment.',
  });
}
