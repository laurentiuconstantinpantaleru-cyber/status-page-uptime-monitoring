import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { FakeClock } from '../../src/shared/clock.js';
import { buildApp } from '../../src/web/app.js';
import type { MonitorData, StatusData } from '../../src/web/status/model.js';

const NOW = new Date('2026-11-26T14:55:00.000Z');
const HOUR = 60 * 60 * 1000;

function monitor(name: string, overrides: Partial<MonitorData> = {}): MonitorData {
  return {
    name,
    createdAt: new Date('2026-11-20T00:00:00.000Z'),
    latencyThresholdMs: null,
    firstCheckAt: new Date('2026-11-25T10:00:00.000Z'),
    lastCheck: { checkedAt: new Date('2026-11-26T14:50:00.000Z'), latencyMs: 120 },
    incidents: [],
    maintenance: [],
    ...overrides,
  };
}

const NO_CHECKS: Partial<MonitorData> = { firstCheckAt: null, lastCheck: null };
const OPEN_INCIDENT: Partial<MonitorData> = { incidents: [{ startedAt: new Date('2026-11-26T14:02:00.000Z'), resolvedAt: null }] };
const IN_MAINTENANCE: Partial<MonitorData> = { maintenance: [{ startsAt: new Date(NOW.getTime() - HOUR), endsAt: new Date(NOW.getTime() + HOUR) }] };
const SLOW: Partial<MonitorData> = { latencyThresholdMs: 100 };

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function get(data: StatusData | (() => Promise<StatusData>)) {
  const load = typeof data === 'function' ? data : async () => data;
  app = buildApp({}, { clock: new FakeClock(NOW), status: { load, readVersion: async () => 1 } });
  return app.inject({ method: 'GET', url: '/status' });
}

const count = (html: string, needle: string) => html.split(needle).length - 1;
const h1 = (html: string) => /<h1 id="overall-title">([^<]*)<\/h1>/.exec(html)?.[1];

describe('GET /status', () => {
  it('renders the empty state with no monitors', async () => {
    const response = await get({ groups: [] });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(h1(response.body)).toBe('Nicio componentă încă');
    expect(response.body).toContain('Componentele apar aici după prima verificare');
    expect(count(response.body, 'class="component"')).toBe(0);
  });

  it('renders one monitor with its status badge and 90 daily bars', async () => {
    const response = await get({ groups: [{ name: 'Hug The Mug', monitors: [monitor('Hug The Mug')] }] });

    expect(h1(response.body)).toBe('Toate componentele funcționează');
    expect(count(response.body, 'class="component"')).toBe(1);
    expect(response.body).toContain('<span>Funcțional</span>');
    expect(count(response.body, '<li class="d-')).toBe(90);
    expect(response.body).toContain('1 componentă<');
    expect(response.body).toContain('Actualizat la <time datetime="2026-11-26T14:55:00.000Z">16:55 EET</time>');
  });

  it('renders several monitors in one card per organization, in order', async () => {
    const response = await get({
      groups: [
        { name: 'Hug The Mug', monitors: [monitor('Hug The Mug')] },
        { name: 'Cafe Wien Sibiu', monitors: [monitor('Cafe Wien Sibiu'), monitor('Cafe Wien bookings')] },
      ],
    });
    const body = response.body;

    expect(count(body, 'class="component"')).toBe(3);
    expect(count(body, '<li class="d-')).toBe(270);
    expect(body.indexOf('Hug The Mug')).toBeLessThan(body.indexOf('Cafe Wien Sibiu'));
    expect(body).toContain('2 componente<');
  });

  it('shows "No data yet" and grey bars for a monitor without checks', async () => {
    const response = await get({ groups: [{ name: 'Campus', monitors: [monitor('Library seat map', NO_CHECKS)] }] });

    expect(response.body).toContain('<span>Fără date încă</span>');
    expect(count(response.body, '<li class="d-nodata')).toBe(90);
    expect(h1(response.body)).toBe('Fără date încă');
  });

  it.each([
    ['operational', {}, 'Funcțional', 'Toate componentele funcționează'],
    ['degraded', SLOW, 'Lent', '1 componentă lentă'],
    ['down', OPEN_INCIDENT, 'Căzut', '1 componentă căzută'],
    ['maintenance', IN_MAINTENANCE, 'Mentenanță', 'Mentenanță în desfășurare'],
  ] as const)('shows the %s state on the badge and in the banner', async (_name, overrides, badge, headline) => {
    const response = await get({ groups: [{ name: 'Campus', monitors: [monitor('Bookings API', overrides)] }] });

    expect(response.body).toContain(`<span>${badge}</span>`);
    expect(h1(response.body)).toBe(headline);
  });

  it('puts the worst status in the banner and names the down component', async () => {
    const response = await get({
      groups: [{ name: 'Campus', monitors: [
        monitor('Corner bakery website'),
        monitor('Bookings API', OPEN_INCIDENT),
        monitor('Campus events app', SLOW),
        monitor('Bistro table bookings', IN_MAINTENANCE),
      ] }],
    });

    expect(h1(response.body)).toBe('1 componentă căzută');
    expect(response.body).toContain('Componentă căzută: Bookings API. Restul funcționează.');
  });

  it('shows the 90- and 30-day uptime of each component, and "—" without checks', async () => {
    const response = await get({ groups: [{ name: 'Campus', monitors: [
      monitor('Corner bakery website', {
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        firstCheckAt: new Date('2026-11-19T00:00:00.000Z'),
        incidents: [{ startedAt: new Date('2026-10-10T11:08:00.000Z'), resolvedAt: new Date('2026-10-10T11:46:00.000Z') }],
      }),
      monitor('Library seat map', NO_CHECKS),
    ] }] });
    const uptimes = [...response.body.matchAll(/<span class="num">([^<]*)<\/span><span class="label">disponibilitate, (\d+) de zile<\/span>/g)]
      .map((m) => `${m[2]}:${m[1]}`);

    expect(uptimes).toEqual(['90:99,97%', '30:100,00%', '90:—', '30:—']);
    expect(response.body).not.toContain('uptime over 90 days');
  });

  describe('incidents (D-014)', () => {
    const at = (iso: string) => new Date(`${iso}Z`);
    const active = (updates: { stage: 'investigating' | 'identified' | 'monitoring' | 'resolved'; body: string; createdAt: Date }[]) =>
      monitor('Bookings API', { incidents: [{ startedAt: at('2026-11-26T14:02:00'), resolvedAt: null, cause: 'timeout', updates }] });

    it('shows an active incident with its updates, newest first, and the newest stage on top', async () => {
      const response = await get({ groups: [{ name: 'Campus', monitors: [active([
        { stage: 'identified', body: 'The hosting provider confirmed a failed storage volume.', createdAt: at('2026-11-26T14:31:00') },
        { stage: 'investigating', body: 'Requests to the Bookings API time out.', createdAt: at('2026-11-26T14:09:00') },
      ])] }] });
      const body = response.body;

      expect(body).toContain('<h2 id="notices-title">Anunțuri</h2>');
      expect(body).toContain('<span class="n-stage">Cauză identificată</span>');
      expect(body).toContain('<h2 id="active-title-0">Bookings API nu a răspuns la timp</h2>');
      expect(body).toContain('Afectează Bookings API · din <time datetime="2026-11-26T14:02:00.000Z">16:02 EET</time> · căzut de <span class="num">53 min</span>');
      expect(body).toContain('Actualizări (2)');
      expect(body.indexOf('failed storage volume')).toBeLessThan(body.indexOf('Requests to the Bookings API time out'));
      expect(body).toContain('<time datetime="2026-11-26T14:31:00.000Z">16:31 EET</time>');
    });

    it('shows an active incident without updates as such, with no written text', async () => {
      const body = (await get({ groups: [{ name: 'Campus', monitors: [active([])] }] })).body;

      expect(body).toContain('<h2 id="notices-title">Anunțuri</h2>');
      expect(body).not.toContain('class="n-stage"');
      expect(body).toContain('Nicio actualizare încă.');
      expect(body).not.toContain('class="timeline"');
    });

    it('lists past incidents by day, newest first, with how long they lasted and their latest update', async () => {
      const response = await get({ groups: [{ name: 'Campus', monitors: [monitor('Corner bakery website', { incidents: [
        { startedAt: at('2026-11-18T11:08:00'), resolvedAt: at('2026-11-18T11:46:00'), cause: 'http_5xx', updates: [
          { stage: 'resolved', body: 'The site is back.', createdAt: at('2026-11-18T11:46:00') },
          { stage: 'investigating', body: 'The website does not load.', createdAt: at('2026-11-18T11:08:00') },
        ] },
        { startedAt: at('2026-11-24T09:12:00'), resolvedAt: at('2026-11-24T09:37:00'), cause: 'timeout', updates: [] },
      ] })] }] });
      const body = response.body;

      expect(body).toContain('<h2 id="past-title">Anunțuri anterioare</h2>');
      expect(body).toContain('Ultimele 90 de zile, cele mai noi primele');
      const past = body.slice(body.indexOf('id="past-title"'));
      expect(past.indexOf('mar., 24 nov. 2026')).toBeLessThan(past.indexOf('mie., 18 nov. 2026'));
      expect(body).toContain('Rezolvat · a durat <span class="num">38 min</span> · afectează Corner bakery website');
      expect(body).toContain('<p>The site is back.</p>');
      expect(body).toContain('Arată toate cele 2 actualizări');
      expect(count(body, 'class="past"')).toBe(2);
    });

    it('says so when there were no incidents in the last 90 days', async () => {
      const body = (await get({ groups: [{ name: 'Campus', monitors: [monitor('Corner bakery website')] }] })).body;

      expect(body).toContain('Niciun incident în ultimele 90 de zile.');
      expect(body).not.toContain('Active incident');
    });

    it('escapes the text of an update', async () => {
      const body = (await get({ groups: [{ name: 'Campus', monitors: [active([
        { stage: 'investigating', body: '<img src=x onerror=alert(1)>', createdAt: at('2026-11-26T14:09:00') },
      ])] }] })).body;

      expect(body).not.toContain('<img src=x');
      expect(body).toContain('&lt;img src=x onerror=alert(1)&gt;');
    });
  });

  it('shows a new incident update within 30 seconds of a status version bump, and not before (Q-007)', async () => {
    const clock = new FakeClock(NOW);
    let version = 1;
    const updates: { stage: 'investigating'; body: string; createdAt: Date }[] = [];
    const load = async (): Promise<StatusData> => ({ groups: [{ name: 'Campus', monitors: [monitor('Bookings API', {
      incidents: [{ startedAt: new Date('2026-11-26T14:02:00.000Z'), resolvedAt: null, cause: 'timeout', updates: [...updates] }],
    })] }] });
    app = buildApp({}, { clock, status: { load, readVersion: async () => version } });
    const page = async () => (await app!.inject({ method: 'GET', url: '/status' })).body;

    expect(await page()).toContain('Nicio actualizare încă.');
    updates.push({ stage: 'investigating', body: 'We are looking at the API.', createdAt: NOW });
    clock.advance(30_000);
    expect(await page()).not.toContain('We are looking at the API.');
    version += 1;
    clock.advance(30_000);
    expect(await page()).toContain('We are looking at the API.');
  });

  it('serves a cached page without loading the data again, in under 100 ms', async () => {
    let loads = 0;
    const data: StatusData = { groups: [{ name: 'Campus', monitors: [monitor('Bookings API')] }] };
    await get(async () => { loads += 1; return data; });

    const started = performance.now();
    const response = await app!.inject({ method: 'GET', url: '/status' });
    const elapsedMs = performance.now() - started;

    expect(response.statusCode).toBe(200);
    expect(loads).toBe(1);
    expect(elapsedMs).toBeLessThan(100);
  });

  it('escapes text from the database', async () => {
    const response = await get({ groups: [{ name: '<b>Org</b>', monitors: [monitor('<script>alert(1)</script>')] }] });

    expect(response.body).not.toContain('<script>alert(1)</script>');
    expect(response.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(response.body).not.toContain('<b>Org</b>');
  });

  it('answers 503 with the error state when the database fails and nothing is cached', async () => {
    const response = await get(async () => { throw new Error('connect ECONNREFUSED'); });

    expect(response.statusCode).toBe(503);
    expect(h1(response.body)).toBe('Statusul nu s-a putut încărca');
    expect(response.body).not.toContain('ECONNREFUSED');
  });

  it('has a theme toggle next to the product name that saves the choice (D-024)', async () => {
    const response = await get({ groups: [] });
    const body = response.body;

    expect(body).toMatch(/<div class="brand-group">\s*<a class="brand" href="#top"[^>]*>[\s\S]*?<\/a>\s*<button class="icon-btn theme-btn" type="button" id="theme-btn" aria-label="Treci la tema întunecată"[^>]*>/);
    expect(body).toContain("localStorage.getItem('theme')");
    expect(body).toContain("localStorage.setItem('theme'");
    expect(body).toContain("matchMedia('(prefers-color-scheme: dark)')");
  });

  it('links Status to /status and API to /api, with no API docs pill; the footer links the API page (D-048)', async () => {
    const body = (await get({ groups: [] })).body;

    expect(body).toContain('<a class="nav-link" href="/status" aria-current="page">Status</a>');
    expect(body).toContain('<a class="nav-link" href="/api">API</a>');
    expect(body.split('</header>')[0]).not.toContain('API docs');
    expect(body).toMatch(/<footer class="site-footer"[^>]*>[\s\S]*?<a href="\/api">Badge de status și documentația API<\/a>/);
  });

  it('keeps the header and theme toggle on the error page', async () => {
    const body = (await get(async () => { throw new Error('down'); })).body;

    expect(body).toContain('id="theme-btn"');
    expect(body).toContain('<a class="nav-link" href="/api">API</a>');
  });

  it('is not registered without a status source', async () => {
    app = buildApp();

    const response = await app.inject({ method: 'GET', url: '/status' });

    expect(response.statusCode).toBe(404);
  });
});

describe('GET /status/:slug (D-046)', () => {
  const campus = (name = 'Bookings API'): StatusData => ({ organization: 'Student projects', groups: [{ name: 'Student projects', monitors: [monitor(name)] }] });

  function appWith(load: (now: Date, slug?: string) => Promise<StatusData | null>, clock = new FakeClock(NOW), version = () => 1) {
    app = buildApp({}, { clock, status: { load, readVersion: async () => version() } });
    return (url: string) => app!.inject({ method: 'GET', url });
  }

  it('shows one organization\'s monitors with its name in the header', async () => {
    const asked: (string | undefined)[] = [];
    const get = appWith(async (_now, slug) => { asked.push(slug); return campus(); });

    const response = await get('/status/student-projects');

    expect(response.statusCode).toBe(200);
    expect(asked).toEqual(['student-projects']);
    expect(response.body).toContain('<p class="org">Student projects</p>');
    expect(count(response.body, 'class="component"')).toBe(1);
  });

  it('still shows the organization\'s name when it has no monitors', async () => {
    const get = appWith(async () => ({ organization: 'Student projects', groups: [] }));

    const response = await get('/status/student-projects');

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('<p class="org">Student projects</p>');
    expect(h1(response.body)).toBe('Nicio componentă încă');
  });

  it('the combined /status page has no organization in the header', async () => {
    const asked: (string | undefined)[] = [];
    const get = appWith(async (_now, slug) => { asked.push(slug); return { groups: [] }; });

    const response = await get('/status');

    expect(response.statusCode).toBe(200);
    expect(asked).toEqual([undefined]);
    expect(response.body).not.toContain('<p class="org">');
  });

  it('answers 404 for an unknown or internal organization and keeps nothing for it', async () => {
    let loads = 0;
    const get = appWith(async () => { loads += 1; return null; });

    const first = await get('/status/uptime-test');
    const second = await get('/status/uptime-test');

    expect(first.statusCode).toBe(404);
    expect(first.headers['content-type']).toMatch(/^text\/plain/);
    expect(second.statusCode).toBe(404);
    expect(loads).toBe(2);
  });

  it('answers 404 for a malformed slug without loading anything', async () => {
    let loads = 0;
    const get = appWith(async () => { loads += 1; return campus(); });

    for (const url of ['/status/Student_Projects', '/status/a%20b', `/status/${'a'.repeat(65)}`]) {
      expect((await get(url)).statusCode).toBe(404);
    }
    expect(loads).toBe(0);
  });

  it('caches each organization\'s page apart, and shows a change within 30 seconds of a version bump', async () => {
    const clock = new FakeClock(NOW);
    let version = 1;
    let name = 'Bookings API';
    const loads: (string | undefined)[] = [];
    const get = appWith(async (_now, slug) => { loads.push(slug); return campus(slug === 'student-projects' ? name : 'Other'); }, clock, () => version);

    await get('/status/student-projects');
    await get('/status/hug-the-mug');
    await get('/status/student-projects');
    expect(loads).toEqual(['student-projects', 'hug-the-mug']);

    name = 'Renamed API';
    version += 1;
    clock.advance(30_000);
    expect((await get('/status/student-projects')).body).toContain('Renamed API');
  });
});

describe('signal board (DS-p26-public-status, D-047)', () => {
  const at = (iso: string) => new Date(`${iso}Z`);
  const slot = (start: string, checks: number, answered: number, sumMs: number, maxMs: number | null) => ({ start: at(start), checks, answered, sumMs, maxMs });
  const WITH_TIMES: Partial<MonitorData> = {
    responseTimes: {
      hourly: [slot('2026-11-26T13:00:00', 12, 12, 1440, 180), slot('2026-11-26T14:00:00', 11, 0, 0, null)],
      daily: [slot('2026-11-25T00:00:00', 288, 288, 34560, 400)],
    },
  };

  it('counts the components by status on the board, and names the worst in the headline', async () => {
    const body = (await get({ groups: [{ name: 'Campus', monitors: [
      monitor('A', OPEN_INCIDENT), monitor('B', OPEN_INCIDENT), monitor('C', SLOW), monitor('D'),
    ] }] })).body;
    const tally = [...body.matchAll(/<b class="num">(\d+)<\/b> (Căzute|Lente|În mentenanță|Funcționale)</g)].map((m) => `${m[2]}:${m[1]}`);

    expect(h1(body)).toBe('2 componente căzute');
    expect(tally).toEqual(['Căzute:2', 'Lente:1', 'În mentenanță:0', 'Funcționale:1']);
  });

  it('announces active maintenance with its window, and a slow component with its last check, never a "since"', async () => {
    const body = (await get({ groups: [{ name: 'Campus', monitors: [
      monitor('Bistro table bookings', { maintenance: [{ startsAt: at('2026-11-26T14:00:00'), endsAt: at('2026-11-26T15:30:00') }] }),
      monitor('Campus events app', { latencyThresholdMs: 300, lastCheck: { checkedAt: at('2026-11-26T14:50:00'), latencyMs: 1240 } }),
    ] }] })).body;

    expect(body).toContain('Mentenanță planificată pentru Bistro table bookings');
    expect(body).toContain('Afectează Bistro table bookings · de la <time datetime="2026-11-26T14:00:00.000Z">16:00 EET</time> până la <time datetime="2026-11-26T15:30:00.000Z">17:30 EET</time>');
    expect(body).toContain('Lucrări planificate. Verificările continuă; nu se socotește indisponibilitate.');
    expect(body).toContain('Campus events app răspunde lent');
    expect(body).toContain('Afectează Campus events app · ultima verificare <time datetime="2026-11-26T14:50:00.000Z">16:50 EET</time>, <span class="num">1240 ms</span>');
    const slow = body.slice(body.indexOf('Campus events app răspunde lent'));
    expect(slow.slice(0, slow.indexOf('</li>'))).not.toContain(' din ');
  });

  it('draws each day of the band with its status, and the legend has no degraded day (D-023)', async () => {
    const body = (await get({ groups: [{ name: 'Campus', monitors: [monitor('Bookings API', OPEN_INCIDENT)] }] })).body;
    const legend = body.slice(body.indexOf('<ul class="legend"'), body.indexOf('</ul>', body.indexOf('<ul class="legend"')));

    expect(count(body, '<li class="d-outage')).toBeGreaterThan(0);
    expect(legend).toContain('Funcțional');
    expect(legend).toContain('Fără date');
    expect(legend).not.toContain('Lent');
  });

  it('labels the chart with Romania hours and UTC days from the server, and says what the times are in (D-049)', async () => {
    const body = (await get({ groups: [{ name: 'Campus', monitors: [monitor('Bookings API', WITH_TIMES)] }] })).body;
    const json = JSON.parse(/<script type="application\/json" id="chart-data">([^<]*)<\/script>/.exec(body)![1]);

    expect(json.hourLabels).toHaveLength(24);
    expect(json.hourLabels.slice(-2)).toEqual(['15:00', '16:00']);
    expect(json.dayLabels.slice(-1)).toEqual(['26 nov.']);
    expect(body).toContain('<p>Orele sunt în ora României (EET, EEST vara).</p>');
    expect(body).toContain('O zi începe la 02:00 (03:00 vara) ora României.');
    expect(body).not.toContain('All times are in UTC.');
  });

  it('sends the response times of the monitors with data as JSON, and a table of the first one for no script', async () => {
    const body = (await get({ groups: [{ name: 'Campus', monitors: [
      monitor('Library seat map', NO_CHECKS),
      monitor('Bookings </script><script>alert(1)</script>', WITH_TIMES),
    ] }] })).body;
    const raw = /<script type="application\/json" id="chart-data">([^<]*)<\/script>/.exec(body)?.[1];
    const json = JSON.parse(raw!);

    expect(body).not.toContain('</script><script>alert(1)');
    expect(json.monitors.map((m: { name: string }) => m.name)).toEqual(['Bookings </script><script>alert(1)</script>']);
    expect(json.monitors[0].hours).toHaveLength(24);
    expect(json.monitors[0].days).toHaveLength(30);
    expect(json.monitors[0].hours.slice(-2)).toEqual([[120, 180, 12], [null, null, 11]]);
    expect(body).toContain('<th scope="col">Ora (ora României)</th>');
    expect(body).toContain('<td>15:00</td><td>120 ms</td>');
    expect(body).toContain('<td>16:00</td><td>fără răspuns</td>');
  });

  it('has no chart when no monitor has response times', async () => {
    const body = (await get({ groups: [{ name: 'Campus', monitors: [monitor('Bookings API')] }] })).body;

    expect(body).not.toContain('id="chart-data"');
    expect(body).not.toContain('Timpi de răspuns');
  });

  it('opens in the dark theme unless the visitor chose one, like every other page', async () => {
    const body = (await get({ groups: [] })).body;
    const docs = (await app!.inject({ method: 'GET', url: '/docs' })).body;

    expect(body).toContain('<html lang="ro" class="board-page">');
    expect(body).toContain("var fallback = 'dark';");
    expect(docs).toContain('<html lang="ro">');
    expect(docs).toContain("var fallback = 'dark';");
  });
});

