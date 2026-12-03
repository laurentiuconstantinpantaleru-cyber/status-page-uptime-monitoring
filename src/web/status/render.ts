import {
  days, duration, monitorStatus, monitorUptime, nextRender, pastIncidents, responseSeries, worstOf,
  type IncidentUpdate, type MonitorData, type Period, type SeriesPoint, type Status, type StatusData,
} from './model.js';
import type { RenderedPage } from './cache.js';
import { STATUSES, css, publicFile, render, type HeaderView } from '../page.js';
import {
  clockText, dayMonthText, sameLocalDay, timeText, utcDayMonthText, utcDayText, zoneOf,
} from '../../shared/time.js';
import { text } from '../../shared/text.js';

const CSS = css('status.css');
const CHART_JS = publicFile('status-chart.js');
export const LABEL: Record<Status, string> = text.status;
const DAY_LABEL: Record<Status, string> = text.dayStatus;
const T = text.statusPage;

/** An incident has no written title, so it is named after its monitor and the cause it opened with. */
export const incidentTitle = (monitor: string, incident: Period) => `${monitor} ${text.causePhrase[incident.cause ?? ''] ?? text.causeFallback}`;
export const stageLabel = (stage: IncidentUpdate['stage']) => text.stage[stage];

/** A time in Romania time (D-049), with the day when it is not on the Romania day of `today`. */
export function shownTime(at: Date, today: Date): { iso: string; text: string } {
  return { iso: at.toISOString(), text: `${sameLocalDay(at, today) ? '' : `${dayMonthText(at)} `}${timeText(at)}` };
}

export function timeline(updates: IncidentUpdate[], today: Date) {
  return updates.map((u) => ({ stage: stageLabel(u.stage), body: u.body, time: shownTime(u.createdAt, today) }));
}

/** The public header (D-048): each link to its own route; the product name goes to the top. */
const HEADER: HeaderView = {
  brandHref: '#top',
  links: [
    { label: text.header.status, href: '/status', current: true },
    { label: text.header.api, href: '/api', current: false },
    { label: text.header.docs, href: '/docs', current: false },
  ],
};

/** The main board (DS-p26-public-status): the worst status as a count, by name below it; the rest in the tally. */
function banner(monitors: { name: string; status: Status }[]): { worst: Status; headline: string; summary: string } {
  const worst = worstOf(monitors.map((m) => m.status));
  const named = (s: Status) => monitors.filter((m) => m.status === s).map((m) => m.name);
  if (monitors.length === 0) {
    return { worst, ...T.noComponents };
  }
  if (worst === 'nodata') {
    return { worst, ...T.noData };
  }
  if (worst === 'ok') {
    return { worst, ...T.allOk };
  }
  const names = named(worst);
  return { worst, headline: T.worstHeadline[worst](names.length), summary: T.worstSummary[worst](names) };
}

const TALLY: [Status, string][] = (['outage', 'degraded', 'maint', 'ok'] as Status[]).map((s) => [s, T.tally[s]]);

/** Active incidents, then slow components, then maintenance in progress, each with its time (D-047). */
function announcements(data: StatusData, now: Date) {
  const monitors = data.groups.flatMap((g) => g.monitors);
  const incidents = monitors.flatMap((m) => m.incidents.filter((i) => i.resolvedAt === null).map((i) => {
    const updates = i.updates ?? [];
    return {
      kind: 'incident', status: 'outage' as Status, at: shownTime(i.startedAt, now), clock: clockText(i.startedAt), zone: zoneOf(i.startedAt),
      title: incidentTitle(m.name, i), affects: m.name,
      stage: updates.length ? stageLabel(updates[0].stage) : null,
      downFor: duration(now.getTime() - i.startedAt.getTime()),
      updates: timeline(updates, now),
    };
  }));
  const slow = monitors.filter((m) => monitorStatus(m, now) === 'degraded').map((m) => ({
    kind: 'slow', status: 'degraded' as Status, at: shownTime(m.lastCheck!.checkedAt, now), clock: clockText(m.lastCheck!.checkedAt), zone: zoneOf(m.lastCheck!.checkedAt),
    title: T.slowTitle(m.name), affects: m.name, latencyMs: m.lastCheck!.latencyMs,
  }));
  const maintenance = monitors.filter((m) => monitorStatus(m, now) === 'maint').map((m) => {
    const w = m.maintenance.find((x) => x.startsAt <= now && now < x.endsAt)!;
    return {
      kind: 'maint', status: 'maint' as Status, at: shownTime(w.startsAt, now), clock: clockText(w.startsAt), zone: zoneOf(w.startsAt), until: shownTime(w.endsAt, now),
      title: T.maintTitle(m.name), affects: m.name,
    };
  });
  return [...incidents, ...slow, ...maintenance];
}

/** JSON for a script element: no "<", ">" or "&" can end it or start markup. */
const scriptJson = (value: unknown) => JSON.stringify(value)
  .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const point = (p: SeriesPoint) => [p.meanMs, p.maxMs, p.checks];
const cell = (p: SeriesPoint) => (p.meanMs !== null ? `${p.meanMs} ms` : p.checks > 0 ? T.chart.noAnswers : T.chart.noChecks);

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
      // The labels come from the one formatter (D-049): hours in Romania time, days as their UTC date.
      hourLabels: first.hours.map((p) => clockText(p.start)),
      dayLabels: first.days.map((p) => utcDayMonthText(p.start)),
      monitors: series.map((m) => ({ name: m.name, hours: m.series!.hours.map(point), days: m.series!.days.map(point) })),
      // The script's own words (D-055).
      text: T.chart,
    }),
    names: series.map((m) => m.name),
    mean: answered.length ? `${Math.round(answered.reduce((a, p) => a + p.meanMs!, 0) / answered.length)} ms` : '—',
    slowest: answered.length ? `${Math.max(...answered.map((p) => p.maxMs ?? 0))} ms` : '—',
    rows: first.hours.map((p) => ({ label: clockText(p.start), value: cell(p) })),
  };
}

function page(view: Record<string, unknown>): string {
  return render('status.html', { css: CSS, header: HEADER, org: null, tally: [], chart: null, chartJs: '', defaultTheme: 'dark', ...view });
}

export function renderStatusPage(data: StatusData, now: Date): RenderedPage {
  const groups = data.groups.map((group) => ({
    name: group.name,
    count: T.groupCount(group.monitors.length),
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
          date: `${utcDayText(day.date)}${i === all.length - 1 ? T.todaySuffix : ''}`,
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
    label: utcDayText(day.date),
    items: day.items.map(({ monitor, incident }) => {
      const updates = incident.updates ?? [];
      return {
        clock: clockText(incident.startedAt),
        zone: zoneOf(incident.startedAt),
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
    updatedHhmm: clockText(now),
    updatedZone: zoneOf(now),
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
    ...T.error,
  });
}
