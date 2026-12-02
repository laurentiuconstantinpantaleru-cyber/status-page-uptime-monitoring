import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyReply, type FastifyServerOptions } from 'fastify';
import { type Clock, systemClock } from '../shared/clock.js';
import { PageGone, StatusCache } from './status/cache.js';
import type { StatusData } from './status/model.js';
import { renderErrorPage, renderStatusPage } from './status/render.js';
import { renderDocsPage } from './docs/render.js';
import { renderApiDocsPage } from './api-docs/render.js';
import { registerAdminRoutes, type AdminDeps } from './admin/routes.js';
import { registerApiRoutes, type ApiDeps } from './api/routes.js';

/** Where the public status page reads from: MySQL in production, a fake in tests. */
export interface StatusSource {
  /** Every public organization; with a slug, that one only, or null when there is none (D-046). */
  load(now: Date, slug?: string): Promise<StatusData | null>;
  readVersion(): Promise<number>;
}

/** An organization's slug as the URL may carry it (`organizations.slug`, at most 64). */
const SLUG = /^[a-z0-9-]{1,64}$/;

export interface AppDeps {
  clock?: Clock;
  /** Without one, `GET /status` is not registered. */
  status?: StatusSource;
  /** Without them, the sign-in and admin routes are not registered. */
  admin?: AdminDeps;
  /** Without it, `/api/v1` and `/badge` are not registered. */
  api?: ApiDeps;
}

export function buildApp(options: FastifyServerOptions = {}, deps: AppDeps = {}): FastifyInstance {
  const app = Fastify(options);
  const clock = deps.clock ?? systemClock;

  app.get('/health', async () => ({ status: 'ok' }));

  /* DS-p26-docs: static text, filtered by ?q= on the server. */
  app.get<{ Querystring: { q?: string | string[] } }>('/docs', async (request, reply) => {
    const q = request.query.q;
    reply.type('text/html; charset=utf-8');
    return renderDocsPage(typeof q === 'string' ? q : '');
  });

  /* DS-p26-api-docs (D-048): the API and badge docs; static, so rendered once. */
  const apiDocs = renderApiDocsPage();
  app.get('/api', async (_request, reply) => reply.type('text/html; charset=utf-8').send(apiDocs));

  const source = deps.status;
  if (source) {
    // One cached page for /status and one per organization's slug (D-020, D-046).
    const cacheFor = (slug?: string) => new StatusCache({
      clock,
      readVersion: () => source.readVersion(),
      render: async () => {
        const now = clock.now();
        const data = await source.load(now, slug);
        if (data === null) throw new PageGone();
        return renderStatusPage(data, now);
      },
    });
    const combined = cacheFor();
    // Only slugs that exist stay here: a 404 removes its entry, so made-up slugs fill nothing.
    const bySlug = new Map<string, StatusCache>();

    const serve = async (cache: StatusCache, reply: FastifyReply, log: FastifyBaseLogger, onGone: () => void) => {
      try {
        const html = await cache.get();
        return reply.type('text/html; charset=utf-8').send(html);
      } catch (error) {
        if (error instanceof PageGone) {
          onGone();
          return reply.code(404).type('text/plain; charset=utf-8').send(error.message);
        }
        log.error(error, 'status page could not load');
        return reply.code(503).type('text/html; charset=utf-8').send(renderErrorPage());
      }
    };

    app.get('/status', async (request, reply) => serve(combined, reply, request.log, () => {}));

    app.get<{ Params: { slug: string } }>('/status/:slug', async (request, reply) => {
      const { slug } = request.params;
      if (!SLUG.test(slug)) return reply.code(404).type('text/plain; charset=utf-8').send(new PageGone().message);
      let cache = bySlug.get(slug);
      if (!cache) {
        cache = cacheFor(slug);
        bySlug.set(slug, cache);
      }
      return serve(cache, reply, request.log, () => bySlug.delete(slug));
    });
  }

  if (deps.admin) registerAdminRoutes(app, deps.admin, clock);
  if (deps.api) registerApiRoutes(app, deps.api, clock);

  return app;
}
