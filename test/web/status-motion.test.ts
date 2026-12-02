import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { FakeClock } from '../../src/shared/clock.js';
import { buildApp } from '../../src/web/app.js';
import type { MonitorData, StatusData } from '../../src/web/status/model.js';

// DESIGN.md → Tokens → Motion: discreet motion on DS-p26-public-status, once per tab, none with reduced motion.

const NOW = new Date('2026-11-26T14:55:00.000Z');
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const monitor = (name: string, overrides: Partial<MonitorData> = {}): MonitorData => ({
  name,
  createdAt: new Date('2026-08-20T00:00:00.000Z'),
  latencyThresholdMs: null,
  firstCheckAt: new Date('2026-08-25T10:00:00.000Z'),
  lastCheck: { checkedAt: new Date('2026-11-26T14:50:00.000Z'), latencyMs: 120 },
  incidents: [],
  maintenance: [],
  ...overrides,
});
const DOWN: Partial<MonitorData> = { incidents: [{ startedAt: new Date('2026-11-26T14:02:00.000Z'), resolvedAt: null }] };

async function page(data: StatusData = { groups: [{ name: 'Campus', monitors: [monitor('Bookings API', DOWN), monitor('Library')] }] }) {
  app = buildApp({}, { clock: new FakeClock(NOW), status: { load: async () => data, readVersion: async () => 1 } });
  return (await app.inject({ method: 'GET', url: '/status' })).body;
}
const css = (body: string) => body.slice(body.indexOf('<style>'), body.indexOf('</style>'));

describe('motion tokens (DESIGN.md → Motion)', () => {
  it('are in the tokens, with the approved values', async () => {
    const style = css(await page());

    for (const token of ['--motion-fast: 120ms', '--motion-base: 200ms', '--motion-reveal: 640ms', '--motion-count: 600ms',
      '--motion-pulse-calm: 2400ms', '--motion-pulse-alert: 1200ms', '--ease-out: cubic-bezier(0.2, 0, 0, 1)',
      '--ease-in-out: cubic-bezier(0.4, 0, 0.2, 1)', '--motion-shift: var(--space-2)', '--motion-grow: 1.4']) {
      expect(style).toContain(token);
    }
    expect(style).not.toContain('150ms ease');
  });
});

describe('the status page intro', () => {
  it('runs once per browser tab and never with reduced motion, decided before the page paints', async () => {
    const body = await page();
    const head = body.slice(0, body.indexOf('</head>'));

    expect(head).toContain("matchMedia('(prefers-reduced-motion: reduce)').matches");
    expect(head).toContain("sessionStorage.getItem('intro-seen')");
    expect(head).toContain("sessionStorage.setItem('intro-seen', '1')");
    expect(head).toContain("document.documentElement.classList.add('intro')");
  });

  it('animates only under prefers-reduced-motion: no-preference, and the pulse stops within 5 s', async () => {
    const style = css(await page());
    const motion = style.slice(style.indexOf('@media (prefers-reduced-motion: no-preference) {\n  /* Motion'));

    expect(motion).toContain('.intro .lamp-lg.s-ok::after { animation: lamp-pulse var(--motion-pulse-calm) var(--ease-in-out) 2; }');
    expect(motion).toContain('.intro .lamp-lg.s-outage::after { animation: lamp-pulse var(--motion-pulse-alert) var(--ease-in-out) 4; }');
    expect(motion).toContain('.intro .bars li { animation: seg-in');
    expect(motion).toContain('.intro .notices-now { animation: slide-in var(--motion-base) var(--ease-out); }');
    expect(style).toContain('@keyframes seg-in { from { opacity: 0.35; }');
    expect(style).toContain('@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }');
  });

  it('numbers each day of a band, oldest first, for the left-to-right sweep', async () => {
    const body = await page();
    const firstBand = body.slice(body.indexOf('<ol class="bars"'), body.indexOf('</ol>', body.indexOf('<ol class="bars"')));
    const steps = [...firstBand.matchAll(/<li class="d-[^"]*" style="--i:(\d+)"/g)].map((m) => Number(m[1]));

    expect(steps).toEqual([...Array(90).keys()]);
  });

  it('marks the active incident banner for its slide', async () => {
    const body = await page();

    expect(body).toContain('<section class="section notices-now" aria-labelledby="notices-title">');
  });

  it('counts the uptime figures up, hidden from screen readers while counting, and ends on the value even without frames', async () => {
    const body = await page();

    expect(body).toContain("root.classList.contains('intro')");
    expect(body).toContain("document.querySelectorAll('.c-uptime .num')");
    expect(body).toContain("setAttribute('aria-hidden', 'true')");
    expect(body).toMatch(/setTimeout\(finish, ms \+ 50\)/);
  });
});
