import { afterEach, describe, expect, it } from 'vitest';
import { get, harness, signIn, type Harness } from './admin-fake.js';

// DESIGN.md → Signal board (every page): one theme, one layout (header, background, footer), no page restyles it.

let h: Harness | undefined;
afterEach(async () => {
  await h?.app.close();
  h = undefined;
});

const PUBLIC = ['/status', '/api', '/docs', '/login'];
const ADMIN = ['/admin/monitors', '/admin/incidents', '/admin/reports'];

async function pages() {
  h = harness();
  const cookie = await signIn(h.app, 'orgAdmin');
  const out: [string, string][] = [];
  for (const url of PUBLIC) out.push([url, (await get(h.app, url)).body]);
  for (const url of ADMIN) out.push([url, (await get(h.app, url, cookie)).body]);
  return out;
}
const count = (text: string, part: string) => text.split(part).length - 1;

describe('one theme on every page', () => {
  it('every page has the board background: dots over the brand wash over --board-bg', async () => {
    for (const [url, body] of await pages()) {
      expect(body, url).toContain('background: var(--bg-board-dots), var(--bg-board-wash) no-repeat, var(--board-bg);');
      expect(body, url).toContain('--bg-board-dot: color-mix(in srgb, var(--board-rule) 50%, var(--board-bg));');
      expect(body, url).not.toContain('--gradient-brand-soft');
    }
  });

  it('the header, the background and the footer are styled once, by the shared layout', async () => {
    for (const [url, body] of await pages()) {
      const css = body.slice(body.indexOf('<style>'), body.indexOf('</style>'));
      expect(count(css, '\nbody {'), url).toBe(1);
      expect(count(css, '\n.site-header {'), url).toBe(1);
      expect(count(css, '\n.site-footer {'), url).toBe(1);
      expect(count(css, '\n.nav-link {'), url).toBe(1);
    }
  });

  it('every page shows the signal board logo', async () => {
    for (const [url, body] of await pages()) {
      expect(body, url).toMatch(/<a class="brand"[^>]*><svg viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="6"[^>]*\/><circle cx="16" cy="9"/);
    }
  });
});

describe('images (hand-drawn SVG, inlined)', () => {
  it('the status page shows the signal board drawing beside the overall status, as a decorative image', async () => {
    h = harness();
    const body = (await get(h.app, '/status')).body;

    expect(body).toMatch(/<img class="board-art" src="data:image\/svg\+xml,[^"]+" alt="" width="240" height="132">/);
  });

  it('each docs section heading has its feature icon, decorative', async () => {
    h = harness();
    const body = (await get(h.app, '/docs')).body;

    for (const id of ['checks', 'incidents', 'maintenance', 'uptime', 'alerts']) {
      expect(body).toMatch(new RegExp(`<h2 id="${id}-title"><img class="feat-icon" src="data:image/svg\\+xml,[^"]+" alt="" width="32" height="32">`));
    }
  });
});
