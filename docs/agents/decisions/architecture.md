# Architecture Decisions

## D-001 · Node.js + TypeScript with Fastify for web API, SSR status page, and workers
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** Use Node.js and TypeScript with Fastify across the codebase: for the HTTP REST API, the server-rendered public status page, and background check workers running as separate processes from the same codebase.
- **Why:** Delivers high I/O throughput for concurrent network probing, unified type definitions between web and workers, and sub-100ms response times for cached status endpoints.
- **Rejected:** Go or Python (user selected Node.js + TypeScript ecosystem); NestJS / Express (Fastify is faster and has low overhead).
- **Evidence:** docs/brief.md:19
- **Source:** user · confidence high
- **Confirmed:** 2026-11-19

## D-002 · Server-rendered frontend with minimal vanilla JS for charts
- **Status:** superseded-by D-024
- **Date:** 2026-11-19
- **Rule:** Render public status pages and admin interfaces server-side using Fastify templates with minimal client-side vanilla JavaScript strictly for rendering uptime/latency charts; do not introduce React or heavy SPA frameworks.
- **Why:** Maximizes page load speed, achieves sub-100ms TTFB for public status pages, keeps build pipeline simple, and avoids frontend hydration overhead.
- **Rejected:** React, Next.js, Vue SPA (rejected by user in favor of SSR with minimal JS).
- **Evidence:** docs/brief.md:14, docs/brief.md:22
- **Source:** user · confidence high

## D-024 · Server-rendered frontend with minimal vanilla JS for charts and the theme toggle
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** Render public status pages and admin interfaces on the server with templates, with minimal client-side vanilla JavaScript only for the uptime and latency charts (including the daily bar tooltips) and for the light/dark theme toggle (saved in localStorage, the system preference on first load). Menus use `<details>`, without JavaScript. Do not introduce React or heavy SPA frameworks.
- **Why:** Keeps D-002's speed and simplicity; the user asked for a theme toggle on DS-p26-public-status, which needs a few lines of script.
- **Rejected:** React, Next.js, Vue SPA (as in D-002); a theme toggle without memory (the choice would reset on every visit).
- **Evidence:** src/web/views/status.html, docs/design/mocks/DS-p26-public-status.html
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-003 · PostgreSQL with versioned migrations and in-memory cache for status page
- **Status:** superseded-by D-020
- **Date:** 2026-11-19
- **Rule:** Use PostgreSQL as the relational datastore with versioned migrations. Do not use Redis; use an in-process in-memory cache with immediate invalidation on monitor state transition to serve public status page data.
- **Why:** Reliable ACID transactions for incidents, maintenance windows, and roll-ups, while in-memory caching keeps operational complexity low without external caching services.
- **Rejected:** Redis (unnecessary complexity for single-host setup), MongoDB (weak relational consistency for incident tracking).
- **Evidence:** docs/brief.md:21, docs/brief.md:22
- **Source:** user · confidence high

## D-020 · MySQL 8 with versioned migrations and in-memory cache for status page
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** Use MySQL 8 as the relational datastore with versioned migrations. All timestamps are stored in UTC as `DATETIME(3)`, and every connection sets `time_zone = '+00:00'`. Do not use Redis; use an in-process in-memory cache in the web process. Workers increment a version number in the database on every monitor state change; the web process reads it every 30 seconds (Q-007) and invalidates the cache when it changes.
- **Why:** The user knows MySQL better.
- **Rejected:** PostgreSQL (the user knows MySQL better); Redis (unnecessary complexity for single-host setup, as in D-003); MongoDB (weak relational consistency for incident tracking, as in D-003); LISTEN/NOTIFY for invalidation (not available in MySQL).
- **Evidence:** docs/brief.md:21, docs/brief.md:22
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-021 · Plain SQL migrations applied forward-only by an own runner
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** Schema changes are numbered SQL files in `db/migrations/` (`NNNN_name.sql`), applied in order and forward only by `src/db/migrate.ts` (`npm run db:migrate`, driver `mysql2`) and recorded in `schema_migrations`. An applied migration is never edited; a mistake is fixed by a new migration. Time columns have no database default (`CURRENT_TIMESTAMP`); the application supplies every time from its `Clock`.
- **Why:** The smallest tool that gives versioned migrations (D-020); the only new dependency is the MySQL driver the app needs anyway. Times from the `Clock` keep simulated-time tests in control of every stored timestamp (D-004).
- **Rejected:** knex migrations (adds a query builder nobody asked for); dbmate (an external binary to install locally and in CI); database time defaults (bypass the simulated clock).
- **Evidence:** src/db/migrate.ts, db/migrations/0001_initial_schema.sql
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-004 · Vitest with injectable clock for simulated-time tests
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** Use Vitest as the testing framework. All time-dependent routines (scheduler drift prevention, maintenance overlap, multi-month uptime calculations across month boundaries) must be tested using an injectable simulated clock and never real-world timers or `sleep()`.
- **Why:** Core requirement of the project brief: verify 300+ monitors and multi-month calculations deterministically in seconds without timer drift.
- **Rejected:** Jest (slower, complex ESM setup with TypeScript); `setTimeout`/sleep-based testing (non-deterministic and slow).
- **Evidence:** docs/brief.md:19, docs/brief.md:24, docs/brief.md:33
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-005 · Multi-worker check architecture with two-phase failure confirmation
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** Check workers must run as separate processes from the web server (minimum 2 workers). A failure detected by one worker must be verified and confirmed by a second independent worker before declaring an incident.
- **Why:** Eliminates false alarms caused by localized worker connectivity glitches or DNS failures on a single node.
- **Rejected:** Single worker checks without confirmation (triggers false positive alerts when worker host experiences network jitter).
- **Evidence:** docs/brief.md:11, docs/brief.md:20, docs/brief.md:24
- **Source:** user · confidence high
- **Confirmed:** 2026-11-19

## D-008 · Check workers co-located as separate processes on the same host
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** The minimum 2 check workers run as separate Node.js processes co-located on the same physical or virtual host. Multi-region geographically distributed worker deployments are not supported in v1.
- **Why:** Provides process and event loop isolation for independent verification while avoiding multi-host deployment and networking overhead.
- **Rejected:** Multi-region distributed clusters (out of scope for v1 student project).
- **Evidence:** docs/brief.md:20
- **Source:** user · confidence high
- **Confirmed:** 2026-11-19

## D-015 · Worker degradation detection and fault suppression

- **Status:** approved
- **Date:** 2026-11-25
- **Rule:** A worker is classified as "degraded" when all three conditions hold over its scheduled checks of the last `WORKER_FAULT_WINDOW_MINUTES` (default: 10, sliding): (a) at least `MIN_WORKER_MONITORS` (default: 3) distinct monitors were checked; (b) at least `WORKER_FAULT_THRESHOLD` % (default: 70 %) of those checks failed; (c) of its failed checks that already have a confirmation, at least `WORKER_FAULT_THRESHOLD` % were confirmed `up` by the other worker (D-027 splits the work, so confirmations are the only comparison; no confirmation yet means (c) does not hold). No incident opens while a worker whose check or confirmation is in the run of N failures is degraded at that moment; resolving is unchanged. A `worker_fault` episode is one row in `worker_faults` (`started_at`, `ended_at` NULL while it lasts, at most one open per worker, with the counts the judgment saw), opened and ended by the worker's own judgment at each heartbeat, and surfaced in the admin panel (Q-019). When fewer than `MIN_WORKER_MONITORS` monitors were checked, no degradation judgment is made, an open episode ends, and the two-phase confirmation from D-005 applies exclusively. All three values are environment-variable-configurable.
- **Why:** Prevents false incidents when a worker's local network (DNS, routing) fails; required explicitly by docs/brief.md §Twist. Window, condition (c), suppression scope and episode shape answered by the user on 2026-11-26.
- **Rejected:** Always trusting a single-worker failure without cross-worker comparison (causes false incidents on worker network blips); a fixed clock-aligned window (the judgment waits for the window to end); one `worker_fault` row per evaluated window (fills the table during a long outage).
- **Evidence:** docs/brief.md:24, docs/brief.md:39, src/shared/worker-fault.ts, src/worker/worker.ts, db/migrations/0005_worker_faults.sql
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-009 · Explicit out-of-scope architectural and functional boundaries
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** The following features are strictly out of scope: (1) Single Page Application frameworks (React/Vue), (2) External cache servers (Redis), (3) Headless browser synthetic testing (Puppeteer/Playwright), (4) Paid SMS/voice alerting (Twilio), (5) Billing/subscriptions (Stripe), (6) External issue tracker sync (Jira/ClickUp), (7) Native mobile apps, (8) Visitor email/RSS subscriptions to incidents, (9) CI deployment pause webhooks (quick button and maintenance calendar remain), (10) Multi-region worker clouds.
- **Why:** Keeps the implementation bounded to the ~32h estimated effort and focuses engineering on core availability monitoring requirements.
- **Rejected:** Expanding scope into commercial SaaS features.
- **Evidence:** docs/brief.md:2, docs/survey-results.md:16
- **Source:** user · confidence high
- **Confirmed:** 2026-11-19

## D-027 · Scheduling and work split of check workers
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** Each monitor runs on a fixed grid: slot k = k × interval + (monitor_id × 1000 ms) mod interval. Missed slots are not caught up, and a slot whose previous check of the same monitor still runs is skipped. The primary worker of a monitor is `active_workers[monitor_id % count]`, where active means a heartbeat (`workers.last_seen_at`) within 30 s; heartbeats every 10 s, monitors re-read every 60 s. The other worker polls every 5 s for scheduled `down` checks of other workers from the last 2 minutes without a confirmation, probes them and stores the result with `checks.confirms_check_id`, unique per check. Recording a check, and opening or resolving its incident, runs in one transaction that locks the monitor row.
- **Why:** The brief asks for no drift (a 1-minute monitor runs 60 times an hour) and no overlap; MySQL has no notifications, so confirmation is polled (D-020); the monitor lock and unique keys keep two workers from double-confirming or double-opening.
- **Rejected:** Both workers checking every monitor (doubles requests to the sites); a separate `confirmation_requests` table (more code for the same guarantee); an external queue or Redis (D-009, D-020).
- **Evidence:** src/worker/scheduler.ts, src/worker/assignment.ts, src/worker/worker.ts, src/worker/store.ts, db/migrations/0004_check_confirmations.sql
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-029 · Production on one VPS, deployed from CI after the tests
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** Production runs on one VPS with `deploy/compose.prod.yml`: MySQL 8.4, a one-shot `migrate`, `web`, `worker-1`, `worker-2` and Caddy for HTTPS on `DOMAIN`. `DOMAIN` is a host name whose registered domain is the user's own or is on the Public Suffix List; sslip.io and nip.io are not used (not on the list, so all their users share Let's Encrypt's 50 certificates per 7 days). Without such a name, the deploy waits. CI deploys only pushes to `main`, after `lint-and-test` and the `image` check, running the image `ghcr.io/<repo>:<sha>`. Secrets live only in the GitHub `production` environment and the server's `~/uptime/.env`, written by the deploy job.
- **Why:** Keeps both workers on one host (D-008) and one web process for the in-memory cache (D-020), never sleeps, and costs a fixed small amount.
- **Rejected:** Railway (usage-based cost, two worker services could land on different hosts); Render (no managed MySQL, no free background workers).
- **Evidence:** Dockerfile, deploy/compose.prod.yml, deploy/Caddyfile, .github/workflows/ci.yml; publicsuffix.org list checked 2026-11-26 (no sslip.io, no nip.io)
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-049 · Times are shown in Romania time; stored and calculated in UTC
- **Status:** superseded-by D-053
- **Date:** 2026-12-02
- **Rule:** Every time shown to people (public status page and its chart, incident updates, admin pages, monthly report PDF, Telegram and email alerts, the acknowledgment page) is in `Europe/Bucharest`, with summer time by the time zone rules, and carries its abbreviation: `EET` (UTC+2) or `EEST` (UTC+3), e.g. `14:02 EET`. One helper in `src/shared/time.ts` formats every such time (and date) from a UTC `Date`, with `Intl.DateTimeFormat` and `timeZone: 'Europe/Bucharest'`; the abbreviation comes from the offset, since `Intl` writes `GMT+2`. The chart's labels are made by the same helper on the server and sent with the chart's data. Storage, queries, uptime, roll-ups, daily bands, the 30-day chart's days and the report's month stay in UTC (D-020, D-030, D-041, D-045). The JSON API stays UTC ISO 8601 (C-004). Footers say "Times are Romania time (EET, EEST in summer)." A daily band day and a chart day stay a UTC day, labelled with its UTC date; the legend says a day runs from 02:00 (03:00 in summer) Romania time. The report PDF says "The month runs in UTC; times are Romania time (EET/EEST)." The recurring maintenance start time stays UTC (D-031).
- **Why:** The user asked for it and approved it on 2026-12-02, with the four points above: the people who read the page and the alerts are in Romania.
- **Rejected:** The browser's own time zone (alerts and PDFs have no browser, and one page would show two zones); "ora României" as the label (the interface is in English, CONTEXT.md); moving days and months to Romania time (a calculation change, not asked).
- **Evidence:** src/shared/time.ts, test/shared/time.test.ts, src/shared/alerts.ts, src/web/status/render.ts, src/web/public/status-chart.js, src/web/reports/pdf.ts, src/web/admin/render.ts, Q-011
- **Source:** user · confidence high

## D-053 · Times are shown and typed in Romania time; stored and calculated in UTC
- **Status:** approved
- **Date:** 2026-12-03
- **Rule:** Every time shown to people (public status page and its chart, incident updates, admin pages, monthly report PDF, Telegram and email alerts, the acknowledgment page) is in `Europe/Bucharest`, with summer time by the time zone rules, and carries its abbreviation: `EET` (UTC+2) or `EEST` (UTC+3), e.g. `14:02 EET`. One helper in `src/shared/time.ts` formats every such time (and date) from a UTC `Date`, with `Intl.DateTimeFormat` and `timeZone: 'Europe/Bucharest'`; the abbreviation comes from the offset, since `Intl` writes `GMT+2`. The chart's labels are made by the same helper on the server and sent with the chart's data. Storage, queries, uptime, roll-ups, daily bands, the 30-day chart's days and the report's month stay in UTC (D-020, D-030, D-041, D-045). The JSON API stays UTC ISO 8601 (C-004). Footers say "Orele sunt în ora României (EET, EEST vara)." A daily band day and a chart day stay a UTC day, labelled with its UTC date; the legend says a day runs from 02:00 (03:00 in summer) Romania time. The report PDF says "Luna e în UTC; orele sunt în ora României (EET/EEST)." Dates are shown in Romanian (`joi, 26 nov. 2026`, D-055). Times typed by people on the admin maintenance page (D-051) are Romania time and are turned into UTC by `romaniaToUtc` in the same file: a time skipped when summer time starts is refused, an hour that repeats when it ends is read as the first (EEST). A recurring rule is converted with the offset of its first day and stored in UTC (D-031 unchanged), so a rule set in winter starts an hour later on the Romania clock in summer; the page shows its next window on the Romania clock.
- **Why:** As D-049. The user asked on 2026-12-03 for maintenance times typed and shown in Romania time and saved in UTC, and approved converting a rule with the offset of its first day.
- **Rejected:** As D-049; a rule that keeps its Romania wall-clock time across summer time (expanding rules in Europe/Bucharest changes D-031 and the calculation, which D-049 had rejected).
- **Evidence:** src/shared/time.ts (`romaniaToUtc`), test/shared/time.test.ts, src/web/admin/maintenance.ts, test/web/admin-maintenance.test.ts, src/shared/text.ts (`docs.sections`, maintenance)
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-055 · Every text people read is Romanian, from one file
- **Status:** approved
- **Date:** 2026-12-03
- **Rule:** Every text people read is Romanian and comes from `src/shared/text.ts`: the public status page and its chart, `/docs`, `/api`, login, the acknowledgment page, the admin pages (monitors, incidents, maintenance, reports) with their buttons, statuses and validation messages, error pages, the Telegram and email alerts, the TLS warnings, the monthly report PDF and its email, and the status badge (`stare: funcțional`). Templates read it as `it.t` (passed by `render()` in `src/web/page.ts`); code imports `text`; a browser script gets its words from the server (the chart's JSON, `data-` attributes). Nothing searches and replaces words at runtime. Pages carry `<html lang="ro">`. Numbers use a decimal comma (`99,99%`); dates read `joi, 26 nov. 2026`, months `ian.`–`dec.`; counts take "de" from 20 on (`count()`, `Intl.PluralRules('ro-RO')`). Shown terms: Funcțional, Lent, Căzut, Mentenanță, Fără date încă; Investigăm, Cauză identificată, Monitorizăm, Rezolvat; Disponibilitate (uptime); Membru, Admin organizație, Admin global; Documentație, Autentificare, Panou, Ieșire. The JSON API (C-004) with its messages and status values, code, comments, logs, CLI output, database values and the names of organizations and monitors stay as they are (English for everything written by the code). Code samples in `/api` stay English. Tests assert the literal Romanian strings.
- **Why:** The user asked on 2026-12-03 for the visible interface in Romanian, from one file and without search-and-replace in code, with the JSON API and the code in English, and approved the plan with its recommendations: alerts, TLS warnings, the PDF and the badge included; Romanian formats; the glossary; approved entries edited in place.
- **Rejected:** An i18n library or a language switch (one language, nobody asked for two); translating the JSON API's messages and values (C-004 consumers read them); replacing English words in rendered HTML (fragile, and the user ruled it out); importing `text.ts` in the tests (a wrong text would pass).
- **Evidence:** src/shared/text.ts, src/web/page.ts, src/web/views/, src/shared/alerts.ts, src/shared/tls-warning.ts, src/web/reports/pdf.ts, src/web/reports/job.ts, src/web/api/badge.ts, test/web/status-page.test.ts, test/web/admin-maintenance.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03
