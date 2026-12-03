import { afterEach, describe, expect, it } from 'vitest';
import { get, harness, type Harness } from './admin-fake.js';

// D-048: the public header links Status, API, Docs and Login, each to its own route that answers 200.

let h: Harness | undefined;
afterEach(async () => {
  await h?.app.close();
  h = undefined;
});

const PAGES = { Status: '/status', API: '/api', Documentație: '/docs', Autentificare: '/login' } as const;

/** The header's links, in the nav, the drawer and the account pill, as label → href (+ aria-current). */
function headerLinks(html: string) {
  const header = html.slice(html.indexOf('<header class="site-header"'), html.indexOf('</header>'));
  return [...header.matchAll(/<a class="(nav-link|drawer-link|pill)" href="([^"]*)"( aria-current="page")?>([^<]*)<\/a>/g)]
    .map(([, kind, href, current, label]) => ({ kind, href, current: Boolean(current), label }));
}

describe('the public header (D-048)', () => {
  for (const [page, url] of Object.entries(PAGES)) {
    it(`on ${url}: Status, API, Docs and Login each go to a different route that answers 200`, async () => {
      h = harness();
      const response = await get(h.app, url);
      expect(response.statusCode).toBe(200);

      const links = headerLinks(response.body);
      const nav = links.filter((l) => l.kind === 'nav-link');
      expect(nav.map((l) => [l.label, l.href])).toEqual([['Status', '/status'], ['API', '/api'], ['Documentație', '/docs']]);
      expect(links.filter((l) => l.kind === 'drawer-link').map((l) => [l.label, l.href])).toEqual(nav.map((l) => [l.label, l.href]));
      expect(links.filter((l) => l.kind === 'pill').map((l) => [l.label, l.href])).toEqual([['Autentificare', '/login'], ['Autentificare', '/login']]);

      const routes = new Set(links.map((l) => l.href));
      expect([...routes].sort()).toEqual(Object.values(PAGES).slice().sort());
      for (const href of routes) expect((await get(h.app, href)).statusCode, href).toBe(200);
    });

    it(`on ${url}: only the ${page} links carry aria-current="page"`, async () => {
      h = harness();
      const links = headerLinks((await get(h.app, url)).body);

      const current = links.filter((l) => l.current);
      expect(current.length).toBe(2);
      for (const l of current) expect(l.label).toBe(page);
    });

    it(`on ${url}: no "API docs" pill and no Dashboard link`, async () => {
      h = harness();
      const header = (await get(h.app, url)).body.split('</header>')[0];

      expect(header).not.toContain('API docs');
      expect(header).not.toContain('Panou');
    });
  }
});

describe('GET /api (DS-p26-api-docs, C-004)', () => {
  it('documents keys, levels, the monitors routes, errors, the rate limit and the badge', async () => {
    h = harness();
    const response = await get(h.app, '/api');

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    const body = response.body;
    expect(body).toContain('<h1 id="doc-title">API și badge de status</h1>');
    for (const id of ['auth', 'monitors', 'create', 'errors', 'limits', 'badge']) expect(body).toContain(`<section class="doc-section" id="${id}"`);
    expect(body).toContain('Authorization: Bearer &lt;public_id&gt;.&lt;secret&gt;');
    expect(body).toContain('<code>/api/v1/monitors</code>');
    expect(body).toContain('<code>/badge/:monitor_id.svg</code>');
    expect(body).toContain('60 de cereri în orice 60 de secunde');
    expect(body).toContain('npm run apikey:create');
  });

  it('shows nothing of the status route, which is not built (C-001)', async () => {
    h = harness();
    const body = (await get(h.app, '/api')).body;

    expect(body).not.toContain('/api/v1/status');
  });
});
