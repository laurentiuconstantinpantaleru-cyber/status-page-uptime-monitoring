import { describe, expect, it } from 'vitest';
import { quickWindow } from '../../src/shared/maintenance.js';
import { days, monitorStatus, monitorUptime, nextChange, nextRender, pastIncidents, responseSeries, worstOf, type MonitorData } from '../../src/web/status/model.js';

const NOW = new Date('2026-11-26T14:55:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function monitor(overrides: Partial<MonitorData> = {}): MonitorData {
  return {
    name: 'Corner bakery website',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    latencyThresholdMs: null,
    firstCheckAt: new Date('2026-11-25T10:00:00.000Z'),
    lastCheck: { checkedAt: new Date('2026-11-26T14:50:00.000Z'), latencyMs: 120 },
    incidents: [],
    maintenance: [],
    ...overrides,
  };
}

describe('monitorStatus', () => {
  it('is no data when the monitor has no checks yet', () => {
    expect(monitorStatus(monitor({ firstCheckAt: null, lastCheck: null }), NOW)).toBe('nodata');
  });

  it('is operational when the last check passed', () => {
    expect(monitorStatus(monitor(), NOW)).toBe('ok');
  });

  it('stays operational when the last check failed without an open incident (not confirmed yet, D-006)', () => {
    expect(monitorStatus(monitor({ lastCheck: { checkedAt: NOW, latencyMs: null } }), NOW)).toBe('ok');
  });

  it('is down while an incident is open', () => {
    const m = monitor({ incidents: [{ startedAt: new Date('2026-11-26T14:02:00.000Z'), resolvedAt: null }] });
    expect(monitorStatus(m, NOW)).toBe('outage');
  });

  it('is not down for a resolved incident', () => {
    const m = monitor({ incidents: [{ startedAt: new Date(NOW.getTime() - 2 * HOUR), resolvedAt: new Date(NOW.getTime() - HOUR) }] });
    expect(monitorStatus(m, NOW)).toBe('ok');
  });

  it('is in maintenance inside a window, and not after it ends', () => {
    const window = { startsAt: new Date('2026-11-26T14:30:00.000Z'), endsAt: new Date('2026-11-26T16:00:00.000Z') };
    expect(monitorStatus(monitor({ maintenance: [window] }), NOW)).toBe('maint');
    expect(monitorStatus(monitor({ maintenance: [window] }), new Date('2026-11-26T16:00:00.000Z'))).toBe('ok');
  });

  it('is degraded when the last check is slower than the threshold', () => {
    expect(monitorStatus(monitor({ latencyThresholdMs: 100 }), NOW)).toBe('degraded');
    expect(monitorStatus(monitor({ latencyThresholdMs: 120 }), NOW)).toBe('ok');
  });

  it('is never degraded without a threshold (Q-010)', () => {
    expect(monitorStatus(monitor({ lastCheck: { checkedAt: NOW, latencyMs: 9000 } }), NOW)).toBe('ok');
  });

  it('puts an open incident above maintenance', () => {
    const m = monitor({
      incidents: [{ startedAt: new Date(NOW.getTime() - HOUR), resolvedAt: null }],
      maintenance: [{ startsAt: new Date(NOW.getTime() - HOUR), endsAt: new Date(NOW.getTime() + HOUR) }],
    });
    expect(monitorStatus(m, NOW)).toBe('outage');
  });
});

describe('worstOf', () => {
  it('orders down, degraded, maintenance, operational (Q-015)', () => {
    expect(worstOf(['ok', 'maint', 'degraded', 'outage'])).toBe('outage');
    expect(worstOf(['ok', 'maint', 'degraded'])).toBe('degraded');
    expect(worstOf(['ok', 'maint'])).toBe('maint');
    expect(worstOf(['ok'])).toBe('ok');
  });

  it('counts no data only when nothing else has data', () => {
    expect(worstOf(['nodata', 'ok'])).toBe('ok');
    expect(worstOf(['nodata'])).toBe('nodata');
    expect(worstOf([])).toBe('nodata');
  });
});

describe('days', () => {
  it('returns 90 UTC days, oldest first, ending today', () => {
    const result = days(monitor(), NOW);

    expect(result).toHaveLength(90);
    expect(result[89].date.toISOString()).toBe('2026-11-26T00:00:00.000Z');
    expect(result[0].date.toISOString()).toBe('2026-08-29T00:00:00.000Z');
  });

  it('is all no data for a monitor without checks', () => {
    const result = days(monitor({ firstCheckAt: null, lastCheck: null }), NOW);

    expect(new Set(result.map((d) => d.status))).toEqual(new Set(['nodata']));
    expect(result[89].detail).toBe('Nicio verificare încă');
  });

  it('shows no data before the first check and operational from its day on', () => {
    const result = days(monitor(), NOW);

    expect(result[87]).toMatchObject({ status: 'nodata', detail: 'Nicio verificare în această zi' });
    expect(result[88]).toMatchObject({ status: 'ok', detail: 'Niciun incident' });
    expect(result[89].status).toBe('ok');
  });

  it('uses the creation date once raw checks older than the retention are gone (D-011)', () => {
    const m = monitor({ createdAt: new Date('2026-10-01T09:00:00.000Z'), firstCheckAt: new Date(NOW.getTime() - 7 * DAY + HOUR) });
    const result = days(m, NOW);
    const firstWithData = result.findIndex((d) => d.status !== 'nodata');

    expect(result[firstWithData].date.toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });

  it('marks a day with an incident as down, with its duration that day', () => {
    const m = monitor({
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      firstCheckAt: new Date(NOW.getTime() - 7 * DAY + HOUR),
      incidents: [{ startedAt: new Date('2026-11-18T11:08:00.000Z'), resolvedAt: new Date('2026-11-18T11:46:00.000Z') }],
    });
    const result = days(m, NOW);

    expect(result[81]).toMatchObject({ status: 'outage', detail: 'Căzut timp de 38 min' });
  });

  it('splits an incident across midnight between the two days', () => {
    const m = monitor({
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      firstCheckAt: new Date(NOW.getTime() - 7 * DAY + HOUR),
      incidents: [{ startedAt: new Date('2026-11-20T23:00:00.000Z'), resolvedAt: new Date('2026-11-21T02:00:00.000Z') }],
    });
    const result = days(m, NOW);

    expect(result[83].detail).toBe('Căzut timp de 1 h');
    expect(result[84].detail).toBe('Căzut timp de 2 h');
  });

  it('says since when an incident still open today began', () => {
    const m = monitor({ incidents: [{ startedAt: new Date('2026-11-26T14:02:00.000Z'), resolvedAt: null }] });

    expect(days(m, NOW)[89]).toMatchObject({ status: 'outage', detail: 'Căzut de la 16:02 EET' });
  });

  it('marks a maintenance day, and a down day wins over it', () => {
    const m = monitor({
      maintenance: [{ startsAt: new Date('2026-11-25T12:00:00.000Z'), endsAt: new Date('2026-11-25T13:00:00.000Z') },
        { startsAt: new Date('2026-11-26T09:00:00.000Z'), endsAt: new Date('2026-11-26T10:00:00.000Z') }],
      incidents: [{ startedAt: new Date('2026-11-26T12:00:00.000Z'), resolvedAt: new Date('2026-11-26T12:10:00.000Z') }],
    });
    const result = days(m, NOW);

    expect(result[88]).toMatchObject({ status: 'maint', detail: 'Mentenanță timp de 1 h' });
    expect(result[89]).toMatchObject({ status: 'outage', detail: 'Căzut timp de 10 min' });
  });
});

describe('nextChange', () => {
  it('is the next UTC midnight when nothing is scheduled sooner', () => {
    expect(nextChange({ groups: [{ name: 'A', monitors: [monitor()] }] }, NOW).toISOString()).toBe('2026-11-27T00:00:00.000Z');
  });

  it('is the next maintenance start or end before midnight', () => {
    const m = monitor({ maintenance: [{ startsAt: new Date('2026-11-26T15:30:00.000Z'), endsAt: new Date('2026-11-26T16:00:00.000Z') }] });

    expect(nextChange({ groups: [{ name: 'A', monitors: [m] }] }, NOW).toISOString()).toBe('2026-11-26T15:30:00.000Z');
  });
});

describe('quick maintenance (D-012)', () => {
  it('shows maintenance until the window expires, then operational, and re-renders when it expires', () => {
    const m = monitor({ maintenance: [quickWindow(NOW, 15, [])] });
    const expires = new Date(NOW.getTime() + 15 * 60_000);

    expect(monitorStatus(m, NOW)).toBe('maint');
    expect(monitorStatus(m, new Date(expires.getTime() - 1000))).toBe('maint');
    expect(monitorStatus(m, expires)).toBe('ok');
    expect(nextChange({ groups: [{ name: 'A', monitors: [m] }] }, NOW)).toEqual(expires);
  });
});

describe('monitorUptime (D-030)', () => {
  const MIN = 60_000;
  /** History since August: the first kept check is older than the raw retention (D-023). */
  const long = (overrides: Partial<MonitorData> = {}) => monitor({ firstCheckAt: new Date('2026-11-19T00:00:00.000Z'), ...overrides });
  const incident = (start: string, minutes: number) => ({
    startedAt: new Date(start), resolvedAt: new Date(new Date(start).getTime() + minutes * MIN),
  });

  it('is "—" for a monitor without checks', () => {
    expect(monitorUptime(monitor({ firstCheckAt: null, lastCheck: null }), NOW, 90)).toBe('—');
  });

  it('is 100.00% without incidents', () => {
    expect(monitorUptime(long(), NOW, 90)).toBe('100,00%');
    expect(monitorUptime(long(), NOW, 30)).toBe('100,00%');
  });

  it('counts an incident in the 90 days, and leaves it out of the 30 days when it is older', () => {
    const m = long({ incidents: [incident('2026-10-10T11:08:00.000Z', 38)] });

    expect(monitorUptime(m, NOW, 90)).toBe('99,97%');
    expect(monitorUptime(m, NOW, 30)).toBe('100,00%');
  });

  it('truncates, so one minute down never shows as 100.00%', () => {
    expect(monitorUptime(long({ incidents: [incident('2026-11-20T10:00:00.000Z', 1)] }), NOW, 90)).toBe('99,99%');
  });

  it('does not count downtime inside maintenance', () => {
    const m = long({
      incidents: [incident('2026-11-20T10:15:00.000Z', 30)],
      maintenance: [{ startsAt: new Date('2026-11-20T10:00:00.000Z'), endsAt: new Date('2026-11-20T11:00:00.000Z') }],
    });

    expect(monitorUptime(m, NOW, 90)).toBe('100,00%');
  });

  it("measures from the monitor's history start", () => {
    const m = monitor({
      createdAt: new Date(NOW.getTime() - 10 * DAY),
      firstCheckAt: new Date('2026-11-19T00:00:00.000Z'),
      incidents: [incident('2026-11-20T10:00:00.000Z', 60)],
    });

    // 1 h down in 240 h.
    expect(monitorUptime(m, NOW, 90)).toBe('99,58%');
    expect(monitorUptime(m, NOW, 30)).toBe('99,58%');
  });
});

describe('pastIncidents (Q-013)', () => {
  const resolved = (start: string, end: string) => ({ startedAt: new Date(start), resolvedAt: new Date(end), cause: 'timeout', updates: [] });

  it('lists resolved incidents of the last 90 days by UTC day, newest first, without open or older ones', () => {
    const data = { groups: [{ name: 'A', monitors: [
      monitor({ name: 'Bakery', incidents: [
        resolved('2026-11-18T11:08:00.000Z', '2026-11-18T11:46:00.000Z'),
        resolved('2026-08-01T10:00:00.000Z', '2026-08-01T11:00:00.000Z'),
        { startedAt: new Date('2026-11-26T14:02:00.000Z'), resolvedAt: null },
      ] }),
      monitor({ name: 'Bookings API', incidents: [
        resolved('2026-11-18T07:03:00.000Z', '2026-11-18T07:15:00.000Z'),
        resolved('2026-11-24T09:12:00.000Z', '2026-11-24T09:37:00.000Z'),
      ] }),
    ] }] };

    const result = pastIncidents(data, NOW);

    expect(result.map((d) => [d.date.toISOString(), d.items.map((i) => [i.monitor, i.incident.startedAt.toISOString()])])).toEqual([
      ['2026-11-24T00:00:00.000Z', [['Bookings API', '2026-11-24T09:12:00.000Z']]],
      ['2026-11-18T00:00:00.000Z', [['Bakery', '2026-11-18T11:08:00.000Z'], ['Bookings API', '2026-11-18T07:03:00.000Z']]],
    ]);
  });

  it('is empty without resolved incidents', () => {
    expect(pastIncidents({ groups: [{ name: 'A', monitors: [monitor()] }] }, NOW)).toEqual([]);
  });
});

describe('nextRender (D-047)', () => {
  it('is the start of the next hour, so the response times stay at most an hour old', () => {
    expect(nextRender({ groups: [{ name: 'A', monitors: [monitor()] }] }, NOW).toISOString()).toBe('2026-11-26T15:00:00.000Z');
  });

  it('is a maintenance boundary when that comes first', () => {
    const m = monitor({ maintenance: [{ startsAt: new Date('2026-11-26T14:58:00.000Z'), endsAt: new Date('2026-11-26T16:00:00.000Z') }] });

    expect(nextRender({ groups: [{ name: 'A', monitors: [m] }] }, NOW).toISOString()).toBe('2026-11-26T14:58:00.000Z');
  });
});

describe('responseSeries (D-047)', () => {
  const slot = (iso: string, checks: number, answered: number, sumMs: number, maxMs: number | null) => ({ start: new Date(iso), checks, answered, sumMs, maxMs });

  it('fills the last 24 UTC hours and the last 30 UTC days, oldest first, with the mean and slowest of each', () => {
    const series = responseSeries(monitor({ responseTimes: {
      hourly: [slot('2026-11-25T15:00:00.000Z', 12, 10, 1500, 300), slot('2026-11-26T14:00:00.000Z', 11, 11, 1100, 150)],
      daily: [slot('2026-10-28T00:00:00.000Z', 288, 288, 28800, 900), slot('2026-11-26T00:00:00.000Z', 178, 178, 21360, 210)],
    } }), NOW)!;

    expect(series.hours).toHaveLength(24);
    expect(series.hours[0]).toEqual({ start: new Date('2026-11-25T15:00:00.000Z'), meanMs: 150, maxMs: 300, checks: 12 });
    expect(series.hours[23]).toEqual({ start: new Date('2026-11-26T14:00:00.000Z'), meanMs: 100, maxMs: 150, checks: 11 });
    expect(series.hours[12]).toEqual({ start: new Date('2026-11-26T03:00:00.000Z'), meanMs: null, maxMs: null, checks: 0 });
    expect(series.days).toHaveLength(30);
    expect(series.days[0]).toEqual({ start: new Date('2026-10-28T00:00:00.000Z'), meanMs: 100, maxMs: 900, checks: 288 });
    expect(series.days[29]).toEqual({ start: new Date('2026-11-26T00:00:00.000Z'), meanMs: 120, maxMs: 210, checks: 178 });
  });

  it('keeps an hour with checks but no answer apart from one without checks', () => {
    const series = responseSeries(monitor({ responseTimes: { hourly: [slot('2026-11-26T13:00:00.000Z', 12, 0, 0, null), slot('2026-11-26T14:00:00.000Z', 1, 1, 90, 90)], daily: [] } }), NOW)!;

    expect(series.hours[22]).toEqual({ start: new Date('2026-11-26T13:00:00.000Z'), meanMs: null, maxMs: null, checks: 12 });
    expect(series.hours[21].checks).toBe(0);
  });

  it('is null for a monitor without any answered check in either period', () => {
    expect(responseSeries(monitor(), NOW)).toBeNull();
    expect(responseSeries(monitor({ responseTimes: { hourly: [slot('2026-11-26T13:00:00.000Z', 12, 0, 0, null)], daily: [] } }), NOW)).toBeNull();
  });
});

