import { afterEach, describe, expect, it } from 'vitest';
import { parseSchedule, parseWindow } from '../../src/web/admin/maintenance.js';
import { occurrences } from '../../src/shared/maintenance.js';
import { uptime } from '../../src/shared/uptime.js';
import {
  HOST, MONITOR_A, MONITOR_RETIRED, NOW, SCHEDULE_A, WINDOW_IN_PROGRESS, WINDOW_OTHER_ORG, WINDOW_UPCOMING, fakeAdmin, form, get, harness, post, signIn, withRetired,
  type Harness,
} from './admin-fake.js';

// DS-p26-admin-maintenance (D-051, D-052, D-053): scheduled maintenance in Romania time, stored in UTC.

let h: Harness | undefined;
afterEach(async () => {
  await h?.app.close();
  h = undefined;
});

const ONE_OFF = { monitor_id: String(MONITOR_A), start_date: '2026-12-06', start_time: '02:00', end_date: '2026-12-06', end_time: '04:00' };
const DAILY = {
  monitor_id: String(MONITOR_A), frequency: 'daily', start_time: '03:00', duration_hours: '2', duration_minutes: '0', starts_on: '2026-12-04',
};

describe('parseWindow (D-051)', () => {
  it('turns Romania time into UTC', () => {
    expect(parseWindow(ONE_OFF)).toEqual({
      ok: true, monitorId: MONITOR_A, startsAt: new Date('2026-12-06T00:00:00.000Z'), endsAt: new Date('2026-12-06T02:00:00.000Z'),
    });
  });

  it('accepts a window that runs past midnight, from 1 hour to just under 24 hours', () => {
    expect(parseWindow({ ...ONE_OFF, start_time: '23:00', end_date: '2026-12-07', end_time: '00:00' })).toMatchObject({ ok: true });
    expect(parseWindow({ ...ONE_OFF, start_time: '02:00', end_date: '2026-12-07', end_time: '01:59' })).toMatchObject({ ok: true });
  });

  it.each([
    [{ ...ONE_OFF, end_time: '01:30' }, { end: 'Sfârșitul trebuie să fie după început. Alege o oră de sfârșit mai târzie.' }],
    [{ ...ONE_OFF, end_time: '02:00' }, { end: 'Sfârșitul trebuie să fie după început. Alege o oră de sfârșit mai târzie.' }],
    [{ ...ONE_OFF, end_time: '02:59' }, { end: 'O fereastră durează cel puțin 1 oră și mai puțin de 24 de ore. Schimbă ora de sfârșit.' }],
    [{ ...ONE_OFF, end_date: '2026-12-07', end_time: '02:00' }, { end: 'O fereastră durează cel puțin 1 oră și mai puțin de 24 de ore. Schimbă ora de sfârșit.' }],
    [{ ...ONE_OFF, monitor_id: '' }, { monitor: 'Alege monitorul pentru care e mentenanța.' }],
    [{ ...ONE_OFF, monitor_id: '10 OR 1=1' }, { monitor: 'Alege monitorul pentru care e mentenanța.' }],
    [{ ...ONE_OFF, start_date: '' }, { start: 'Scrie data și ora de început.' }],
    [{ ...ONE_OFF, start_date: '2026-02-30' }, { start: 'Scrie data și ora de început.' }],
    [{ ...ONE_OFF, start_time: '25:00' }, { start: 'Scrie data și ora de început.' }],
    [{ ...ONE_OFF, end_time: '' }, { end: 'Scrie data și ora de sfârșit.' }],
    [{ ...ONE_OFF, start_date: '2026-03-29', start_time: '03:30', end_date: '2026-03-29', end_time: '05:00' },
      { start: 'Ora aceasta nu există în România: în acea noapte ceasul trece de la 03:00 la 04:00. Alege altă oră.' }],
  ])('refuses %j', (fields, errors) => {
    expect(parseWindow(fields)).toEqual({ ok: false, errors });
  });
});

describe('parseSchedule (D-031, D-053)', () => {
  it('stores a daily rule set at 03:00 EET as 01:00 UTC', () => {
    expect(parseSchedule(DAILY)).toEqual({
      ok: true,
      monitorId: MONITOR_A,
      schedule: { frequency: 'daily', weekdays: [], startMinute: 60, durationMinutes: 120, startsOn: new Date('2026-12-04T00:00:00.000Z') },
    });
  });

  it('uses the offset of the first day: a rule first set in summer is three hours behind', () => {
    expect(parseSchedule({ ...DAILY, starts_on: '2026-07-01' })).toMatchObject({
      ok: true, schedule: { startMinute: 0, startsOn: new Date('2026-07-01T00:00:00.000Z') },
    });
  });

  it('moves the weekdays and the first day back when the start falls on the UTC day before', () => {
    const fields = { ...DAILY, frequency: 'weekly', day_mon: 'on', day_thu: 'on', start_time: '01:00', starts_on: '2026-12-07' };
    expect(parseSchedule(fields)).toMatchObject({
      ok: true, schedule: { weekdays: [0, 3], startMinute: 23 * 60, startsOn: new Date('2026-12-06T00:00:00.000Z') },
    });
  });

  it('keeps the weekdays of a weekly rule that stays on the same UTC day, and ignores them for a daily one', () => {
    expect(parseSchedule({ ...DAILY, frequency: 'weekly', day_sat: 'on', day_sun: 'on' })).toMatchObject({ ok: true, schedule: { weekdays: [0, 6] } });
    expect(parseSchedule({ ...DAILY, day_sat: 'on' })).toMatchObject({ ok: true, schedule: { weekdays: [] } });
  });

  it('accepts 1 hour to 23 hours 59 minutes; empty minutes are 0', () => {
    expect(parseSchedule({ ...DAILY, duration_hours: '1', duration_minutes: '' })).toMatchObject({ ok: true, schedule: { durationMinutes: 60 } });
    expect(parseSchedule({ ...DAILY, duration_hours: '23', duration_minutes: '59' })).toMatchObject({ ok: true, schedule: { durationMinutes: 1439 } });
  });

  const DURATION = 'O fereastră durează cel puțin 1 oră și mai puțin de 24 de ore.';
  it.each([
    [{ ...DAILY, duration_hours: '0', duration_minutes: '59' }, { duration: DURATION }],
    [{ ...DAILY, duration_hours: '24', duration_minutes: '0' }, { duration: DURATION }],
    [{ ...DAILY, duration_hours: '30' }, { duration: DURATION }],
    [{ ...DAILY, duration_hours: '' }, { duration: DURATION }],
    [{ ...DAILY, duration_hours: 'two' }, { duration: DURATION }],
    [{ ...DAILY, duration_hours: '2', duration_minutes: '60' }, { duration: DURATION }],
    [{ ...DAILY, duration_hours: '1.5' }, { duration: DURATION }],
    [{ ...DAILY, frequency: '' }, { frequency: 'Alege cât de des se repetă.' }],
    [{ ...DAILY, frequency: 'monthly' }, { frequency: 'Alege cât de des se repetă.' }],
    [{ ...DAILY, frequency: 'weekly' }, { weekdays: 'Alege cel puțin o zi a săptămânii.' }],
    [{ ...DAILY, start_time: '' }, { start: 'Scrie ora de început.' }],
    [{ ...DAILY, starts_on: '' }, { startsOn: 'Scrie prima zi.' }],
    [{ ...DAILY, monitor_id: '' }, { monitor: 'Alege monitorul pentru care e mentenanța.' }],
    [{ ...DAILY, starts_on: '2026-03-29', start_time: '03:15' },
      { start: 'Ora aceasta nu există în România în prima zi: în acea noapte ceasul trece de la 03:00 la 04:00. Alege altă oră sau altă zi.' }],
  ])('refuses %j', (fields, errors) => {
    expect(parseSchedule(fields)).toEqual({ ok: false, errors });
  });
});

describe('a recurring window counts in uptime (D-030)', () => {
  it('leaves an outage inside the rule out of the downtime', () => {
    const parsed = parseSchedule(DAILY);
    if (!parsed.ok) throw new Error('rule refused');
    const from = new Date('2026-12-05T00:00:00.000Z');
    const to = new Date('2026-12-06T00:00:00.000Z');
    const maintenance = occurrences({ ...parsed.schedule, endedAt: null }, from, to);
    // 03:15–04:15 EET is inside 03:00–05:00 EET; 12:00–12:30 UTC is not.
    const incidents = [
      { startedAt: new Date('2026-12-05T01:15:00.000Z'), resolvedAt: new Date('2026-12-05T02:15:00.000Z') },
      { startedAt: new Date('2026-12-05T12:00:00.000Z'), resolvedAt: new Date('2026-12-05T12:30:00.000Z') },
    ];

    expect(maintenance).toEqual([{ startsAt: new Date('2026-12-05T01:00:00.000Z'), endsAt: new Date('2026-12-05T03:00:00.000Z') }]);
    const result = uptime({ incidents, maintenance, from, to, now: to, historyStart: from });
    expect(result?.ratio).toBeCloseTo((1320 - 30) / 1320, 10);
  });
});

describe('GET /admin/maintenance (DS-p26-admin-maintenance)', () => {
  it('shows a member the maintenance of their organization in Romania time, without forms or actions', async () => {
    h = harness();
    const response = await get(h.app, '/admin/maintenance', await signIn(h.app, 'member'));

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('<h1>Mentenanță</h1>');
    expect(response.body).toContain('<a class="nav-link" href="/admin/maintenance" aria-current="page">Mentenanță</a>');
    expect(response.body).toContain('Zilnic, 03:00–05:00 EET');
    expect(response.body).toContain('Zilnic · 2 h · din 20 nov. 2026');
    expect(response.body).toContain('sâm., 28 nov. 2026, 02:00 – 04:00 EET');
    expect(response.body).toContain('Acum, până la 17:10 EET');
    expect(response.body).toContain('Doar un admin de organizație poate programa sau elimina mentenanța.');
    expect(response.body).not.toContain('Hug The Mug');
    expect(response.body).not.toContain('action="/admin/maintenance/windows"');
    expect(response.body).not.toContain('action="/admin/maintenance/schedules"');
    expect(response.body).not.toContain('/delete"');
    expect(response.body).not.toContain('/end"');
  });

  it('gives an org admin both forms, Delete on a window that has not started and End rule on a rule', async () => {
    h = harness();
    const response = await get(h.app, '/admin/maintenance', await signIn(h.app, 'orgAdmin'));

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('action="/admin/maintenance/windows"');
    expect(response.body).toContain('action="/admin/maintenance/schedules"');
    expect(response.body).toContain(`action="/admin/maintenance/windows/${WINDOW_UPCOMING}/delete"`);
    expect(response.body).toContain(`action="/admin/maintenance/schedules/${SCHEDULE_A}/end"`);
    expect(response.body).not.toContain(`action="/admin/maintenance/windows/${WINDOW_IN_PROGRESS}/delete"`);
    expect(response.body).toContain(`<option value="${MONITOR_A}">Bookings API</option>`);
    expect(response.body).not.toContain('Hug The Mug');
    expect(response.body).toContain('name="day_mon"');
    expect(response.body).toContain('value="2026-11-26"');
  });

  it('offers no retired monitor in the forms (D-056)', async () => {
    h = harness({ admin: withRetired() });
    const response = await get(h.app, '/admin/maintenance', await signIn(h.app, 'orgAdmin'));

    expect(response.body).toContain(`<option value="${MONITOR_A}">Bookings API</option>`);
    expect(response.body).not.toContain('Old archive');
  });

  it('shows a global admin every organization, the monitors grouped by organization', async () => {
    h = harness();
    const response = await get(h.app, '/admin/maintenance', await signIn(h.app, 'global'));

    expect(response.body).toContain('<optgroup label="Campus projects">');
    expect(response.body).toContain('<optgroup label="Local businesses">');
    expect(response.body).toContain(`action="/admin/maintenance/windows/${WINDOW_OTHER_ORG}/delete"`);
  });

  it('says when nothing is scheduled', async () => {
    h = harness({ admin: fakeAdmin({ windows: [], schedules: [] }) });
    const response = await get(h.app, '/admin/maintenance', await signIn(h.app, 'member'));

    expect(response.body).toContain('Nicio mentenanță programată.');
  });

  it('answers 503 with a plain message when the maintenance cannot load', async () => {
    const admin = fakeAdmin();
    admin.fail.maintenance = true;
    h = harness({ admin });
    const response = await get(h.app, '/admin/maintenance', await signIn(h.app, 'member'));

    expect(response.statusCode).toBe(503);
    expect(response.body).toContain('Mentenanța nu s-a putut încărca.');
  });
});

describe('POST /admin/maintenance/windows', () => {
  it('saves the window in UTC with its author, then says what was scheduled', async () => {
    h = harness();
    const cookie = await signIn(h.app, 'orgAdmin');
    const response = await post(h.app, '/admin/maintenance/windows', ONE_OFF, cookie);

    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe('/admin/maintenance?scheduled=100');
    expect(h.admin.windows.at(-1)).toEqual({
      id: 100, monitorId: MONITOR_A, source: 'scheduled', userId: 2,
      startsAt: new Date('2026-12-06T00:00:00.000Z'), endsAt: new Date('2026-12-06T02:00:00.000Z'),
    });
    const page = await get(h.app, response.headers.location as string, cookie);
    expect(page.body).toContain('Mentenanță programată pentru Bookings API: dum., 6 dec. 2026, 02:00 – 04:00 EET.');
  });

  it('answers 400 with the message next to the field and the typed values, and saves nothing', async () => {
    h = harness();
    const response = await post(h.app, '/admin/maintenance/windows', { ...ONE_OFF, end_time: '01:30' }, await signIn(h.app, 'orgAdmin'));

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('Sfârșitul trebuie să fie după început. Alege o oră de sfârșit mai târzie.');
    expect(response.body).toContain('aria-invalid="true"');
    expect(response.body).toContain('value="01:30"');
    expect(response.body).toContain(`<option value="${MONITOR_A}" selected>Bookings API</option>`);
    expect(h.admin.windows).toHaveLength(3);
  });

  it("answers 404 for another organization's monitor", async () => {
    h = harness();
    const response = await post(h.app, '/admin/maintenance/windows', { ...ONE_OFF, monitor_id: '11' }, await signIn(h.app, 'orgAdmin'));

    expect(response.statusCode).toBe(404);
    expect(h.admin.windows).toHaveLength(3);
  });

  it('answers 404 for a retired monitor and saves nothing (D-056)', async () => {
    h = harness({ admin: withRetired() });
    const response = await post(h.app, '/admin/maintenance/windows', { ...ONE_OFF, monitor_id: String(MONITOR_RETIRED) }, await signIn(h.app, 'orgAdmin'));

    expect(response.statusCode).toBe(404);
    expect(h.admin.windows).toHaveLength(3);
  });

  it('answers 503 and keeps the typed values when the save fails', async () => {
    const admin = fakeAdmin();
    admin.fail.saveMaintenance = true;
    h = harness({ admin });
    const response = await post(h.app, '/admin/maintenance/windows', ONE_OFF, await signIn(h.app, 'orgAdmin'));

    expect(response.statusCode).toBe(503);
    expect(response.body).toContain('Mentenanța nu a fost salvată pentru că serverul nu a răspuns. Încearcă din nou peste câteva momente.');
    expect(response.body).toContain('value="2026-12-06"');
  });

  it('refuses a form sent from another site (D-040)', async () => {
    h = harness();
    const cookie = await signIn(h.app, 'orgAdmin');
    const response = await h.app.inject({
      method: 'POST', url: '/admin/maintenance/windows', payload: form(ONE_OFF),
      headers: { host: HOST, origin: 'https://evil.example', cookie, 'content-type': 'application/x-www-form-urlencoded' },
    });

    expect(response.statusCode).toBe(403);
    expect(h.admin.windows).toHaveLength(3);
  });
});

describe('POST /admin/maintenance/schedules', () => {
  it('saves the rule in UTC, then says what was added', async () => {
    h = harness();
    const cookie = await signIn(h.app, 'orgAdmin');
    const fields = { ...DAILY, frequency: 'weekly', day_mon: 'on', day_thu: 'on', start_time: '01:00', starts_on: '2026-12-07' };
    const response = await post(h.app, '/admin/maintenance/schedules', fields, cookie);

    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe('/admin/maintenance?added=100');
    expect(h.admin.schedules.at(-1)).toEqual({
      id: 100, monitorId: MONITOR_A, userId: 2, frequency: 'weekly', weekdays: [0, 3], startMinute: 23 * 60, durationMinutes: 120,
      startsOn: new Date('2026-12-06T00:00:00.000Z'), endedAt: null,
    });
    const page = await get(h.app, response.headers.location as string, cookie);
    expect(page.body).toContain('Mentenanță recurentă adăugată pentru Bookings API: săptămânal, Lun și Joi, 01:00–03:00 EET.');
  });

  it('answers 400 for a duration of 24 hours and keeps the typed values', async () => {
    h = harness();
    const response = await post(h.app, '/admin/maintenance/schedules', { ...DAILY, duration_hours: '24' }, await signIn(h.app, 'orgAdmin'));

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('O fereastră durează cel puțin 1 oră și mai puțin de 24 de ore.');
    expect(response.body).toContain('value="24"');
    expect(h.admin.schedules).toHaveLength(1);
  });

  it('answers 400 for a weekly rule without weekdays', async () => {
    h = harness();
    const response = await post(h.app, '/admin/maintenance/schedules', { ...DAILY, frequency: 'weekly' }, await signIn(h.app, 'orgAdmin'));

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('Alege cel puțin o zi a săptămânii.');
    expect(h.admin.schedules).toHaveLength(1);
  });
});

describe('deleting a window and ending a rule (D-031, D-051)', () => {
  it('deletes a window that has not started', async () => {
    h = harness();
    const cookie = await signIn(h.app, 'orgAdmin');
    const response = await post(h.app, `/admin/maintenance/windows/${WINDOW_UPCOMING}/delete`, {}, cookie);

    expect(response.statusCode).toBe(303);
    expect(h.admin.deletedWindows).toEqual([WINDOW_UPCOMING]);
    expect((await get(h.app, '/admin/maintenance?deleted=1', cookie)).body).toContain('Fereastra de mentenanță a fost ștearsă.');
  });

  it('keeps a window that has started: it is part of the uptime history', async () => {
    h = harness();
    h.clock.advance(new Date('2026-11-28T00:30:00.000Z').getTime() - NOW.getTime());
    const cookie = await signIn(h.app, 'orgAdmin');
    const started = await post(h.app, `/admin/maintenance/windows/${WINDOW_UPCOMING}/delete`, {}, cookie);
    const quick = await post(h.app, `/admin/maintenance/windows/${WINDOW_IN_PROGRESS}/delete`, {}, cookie);

    expect(started.statusCode).toBe(409);
    expect(started.body).toContain('Fereastra a început deja, așa că rămâne în istoricul disponibilității.');
    expect(quick.statusCode).toBe(409);
    expect(h.admin.deletedWindows).toEqual([]);
  });

  it("answers 404 for another organization's window or rule", async () => {
    h = harness();
    const cookie = await signIn(h.app, 'otherAdmin');

    expect((await post(h.app, `/admin/maintenance/windows/${WINDOW_UPCOMING}/delete`, {}, cookie)).statusCode).toBe(404);
    expect((await post(h.app, `/admin/maintenance/schedules/${SCHEDULE_A}/end`, {}, cookie)).statusCode).toBe(404);
  });

  it('ends a rule instead of deleting it, and an ended rule is gone from the page', async () => {
    h = harness();
    const cookie = await signIn(h.app, 'orgAdmin');
    const response = await post(h.app, `/admin/maintenance/schedules/${SCHEDULE_A}/end`, {}, cookie);

    expect(response.statusCode).toBe(303);
    expect(h.admin.endedSchedules).toEqual([SCHEDULE_A]);
    expect(h.admin.schedules[0].endedAt).toEqual(NOW);
    const page = await get(h.app, '/admin/maintenance?ended=1', cookie);
    expect(page.body).toContain('Mentenanța recurentă a fost oprită. Ferestrele trecute rămân în istoricul disponibilității.');
    expect(page.body).not.toContain('Zilnic, 03:00–05:00 EET');
    expect((await post(h.app, `/admin/maintenance/schedules/${SCHEDULE_A}/end`, {}, cookie)).statusCode).toBe(404);
  });
});
