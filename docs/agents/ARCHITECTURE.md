# Architecture — status-page-uptime-monitoring

<!-- graffino-agentic:begin v1 -->
> How this repo is built, generated from the code at backfill and kept current by
> whoever changes the structure. The code wins: when this page is wrong, fix it.
<!-- graffino-agentic:end -->

## Overview
Status page + uptime monitoring is an availability monitoring and status page platform. It periodically probes external services
via separated check workers, detects outages using two-worker confirmation, manages incident lifecycles,
sends alerts, and serves sub-100ms cached public status pages per organization.

```text
                  +----------------------------------------------+
                  |                  MySQL 8.4                   |
                  | (monitors, incidents, checks, roll-up metrics)|
                  +----------------------+-----------------------+
                                         ^
                                         |
     +-----------------------------------+-----------------------------------+
     |                                   |                                   |
     v                                   v                                   v
+-----------------------+     +-----------------------+     +-----------------------+
|      Fastify Web      |     |    Check Worker 1     |     |    Check Worker 2     |
| (API, SSR Status Page,|     |  (scheduler, probes,  |     |  (scheduler, probes,  |
|  in-memory cache)     |     |   failure candidate)  |     |   confirmation probe) |
+-----------+-----------+     +-----------+-----------+     +-----------+-----------+
            |                             |                             |
            v                             +--------------+--------------+
       [ Browsers ]                                      |
 (Public Status / Admin UI)                              v
                                            +-------------------------+
                                            | External Targets & APIs |
                                            | (HTTP, TLS, Telegram)   |
                                            +-------------------------+
```

## Parts
Source is split into `src/web/` (web process), `src/worker/` (check worker
processes), `src/shared/` (code both use, e.g. the `Clock` in `src/shared/clock.ts`)
and `src/db/` (database connection and migration runner). SQL migrations live in
`db/migrations/` at the repo root. Paths marked _planned_ do not exist yet.

| Part | Path | Responsibility | Talks to |
|---|---|---|---|
| Web Server | `src/web/` (`app.ts`, `server.ts`) | Serves Fastify REST API, SSR status pages, admin views; `GET /health`; `GET /status` and `GET /status/:slug` (DS-p26-public-status, D-046) and the sign-in and admin routes when `DATABASE_URL` is set | MySQL, in-memory cache |
| Sign-in | `src/web/auth/` (`password.ts`, `session.ts`, `access.ts`, `store.ts`), `src/web/views/login.html`, `src/cli/user-create.ts` | `GET`/`POST /login`, `POST /logout` (DS-p26-login): bcrypt passwords (D-034), sessions in `sessions` keyed by the token's SHA-256, 8 h idle / 7 days at most, `SameSite=Lax` cookie and an `Origin` check on every POST outside `/api/` (D-040); the role matrix (D-052); accounts from `npm run user:create` | MySQL |
| Admin pages | `src/web/admin/` (`routes.ts`, `store.ts`, `render.ts`, `incidents.ts`, `maintenance.ts`), `src/web/views/admin/reports.html`, `src/web/views/admin/`, `src/web/public/admin.css` | `/admin/monitors` (DS-p26-admin-monitors): list, quick maintenance, delete after a confirmation page (D-037); `/admin/incidents` (DS-p26-admin-incidents): human updates, inserted with a `status_version` bump in one transaction (D-033, D-038); `/admin/maintenance` (DS-p26-admin-maintenance): one-off windows and daily/weekly rules typed in Romania time and stored in UTC, deleted before they start or ended (D-051, D-053). A `guard` preHandler checks the session and the role; the store limits every query to the user's organization; refusals per D-036 | MySQL |
| Public Status Page | `src/web/status/` (`model.ts`, `data.ts`, `render.ts`), `src/web/views/status.html`, `src/web/public/` (`status.css`, `status-chart.js`) | Loads the monitors of the public organizations (`organizations.is_public`; with a slug, that organization only, its name in the header, D-046), last checks, the response times of the last 24 hours and 30 days (D-047), incidents with their updates and maintenance windows over the 90 × 24 h before now; derives each monitor's status, 90- and 30-day uptime and 90 daily bars, the active incidents and the past incidents (D-032); renders the Eta template with the tokens inlined. The admin pages write `incident_updates` and bump `status_version` (D-033) | MySQL, In-Memory Cache |
| Public API | `src/web/api/` (`routes.ts`, `keys.ts`, `rate-limit.ts`, `monitor-input.ts`, `store.ts`, `badge.ts`), `src/cli/apikey-create.ts`, `API.md` | `GET`/`POST /api/v1/monitors` with a Bearer key (D-025): auth and the in-memory rate limit in an `onRequest` hook before the body is read, JSON errors per D-039, a create bumps `status_version`; `GET /badge/:monitor_id.svg`, public, from the same status rules (D-023); keys from `npm run apikey:create` (C-004) | MySQL |
| Docs Page | `src/web/docs/` (`search.ts`, `render.ts`), `src/web/views/docs.html`, sections in `src/shared/text.ts` | `GET /docs` (DS-p26-docs): how monitoring works, filtered by `?q=` on the server (D-024: no script) | — |
| API Docs Page | `src/web/api-docs/render.ts`, `src/web/views/api-docs.html`, `src/web/public/api-docs.css` | `GET /api` (DS-p26-api-docs, D-048): the API and badge docs of C-004, rendered once at start | — |
| Shared page parts | `src/web/page.ts`, `src/web/views/partials/`, `src/web/public/` (`tokens.css`, `base.css`, `img/`) | Eta, the one theme's tokens (DESIGN.md → Signal board, every page), the shared layout (header with Status, API, Documentație and Autentificare (D-048) or the admin links and Ieșire, background, footer), icons, the hand-drawn SVGs inlined as data URIs, and the theme toggle, used by `/status`, `/api`, `/docs`, `/login`, the admin pages and the acknowledgment page | Web Server |
| Texts people read | `src/shared/text.ts` | Every Romanian text of the pages, alerts, TLS warnings, report PDF and email and the badge (D-055); templates read it as `it.t`, code imports `text`; also `count()` for Romanian plurals and `decimal()` for the decimal comma. The JSON API, logs and CLI output do not use it | — |
| Time shown to people | `src/shared/time.ts` | The one formatter of times and dates for people, and `romaniaToUtc` for times people type (D-053): Romania time, `Europe/Bucharest`, with EET or EEST; used by the status page and its chart labels, the admin and acknowledgment pages, the report PDF and the alerts. Data, days and months stay UTC; the JSON API never uses it | — |
| In-Memory Cache | `src/web/status/cache.ts` | Keeps the rendered `/status` page and one per organization's slug (an unknown or internal slug keeps none); reads `status_version` at most every 30 s on a request, re-renders on a new version, at the start of every hour (the response time chart, D-047), at UTC midnight or a maintenance boundary; serves the last copy if MySQL fails, but not once the page is gone (`PageGone`, D-046) | Web Server |
| Scheduler | `src/worker/scheduler.ts` | Fixed grid per monitor (interval plus a per-monitor offset), no catch-up, a slot skipped while the previous check runs (D-027) | Check Workers |
| Check Engine | `src/worker/check.ts`, `src/worker/http-client.ts` | One check through an injected `HttpClient` and `Clock`: status, keyword, latency threshold, TLS days left, failure cause; default timeout 30 s (D-022). `nodeHttpClient` is the real client: GET, up to 5 redirects, whole body, certificate of the last hop (D-026) | External Targets (via the client) |
| Check Workers | `src/worker/main.ts`, `worker.ts`, `assignment.ts`, `store.ts` | One process per `WORKER_NAME` (`npm run start:worker`): heartbeat 10 s, monitors re-read 60 s, scheduled checks of the monitors it is primary for (`monitor_id % active workers`), confirmations of the other worker's `down` checks polled every 5 s; records each check under the monitor's row lock (D-027) | MySQL, External Targets |
| Worker Degradation | `src/shared/worker-fault.ts` | Judges a worker over the last 10 min of its scheduled checks: ≥ 3 monitors, ≥ 70 % failed, ≥ 70 % of the confirmed failures confirmed up by the other worker (D-015). `recordCheck` opens no incident while a worker behind the run is degraded; each heartbeat opens or ends the worker's `worker_faults` episode | MySQL |
| Incident Engine | `src/shared/incidents.ts`, `src/shared/uptime.ts` | Opens after 2 confirmed failures outside maintenance, resolves after 2 successes (D-006, D-028); says when the status version must change; run by the workers inside `recordCheck`. `uptime()` computes a period's uptime from incidents and maintenance windows (not check counts), measured from the monitor's history start to now; `formatUptime` truncates to 2 decimals; the status page uses both | MySQL (the Alert Dispatcher reads its incidents) |
| Maintenance | `src/shared/maintenance.ts`, `src/db/maintenance.ts`, `src/web/maintenance/store.ts` | One-off and quick windows in `maintenance_windows`; recurring rules in `maintenance_schedules`, expanded into windows when read (D-031). `loadMaintenance` feeds the worker's `inMaintenance` and the status page; the writes bump the status version. The dashboard calls `startQuickMaintenance` (D-037); the maintenance page calls the other writes and `deleteUpcomingWindow` (D-051) | MySQL |
| Monthly Reports | `src/shared/report.ts`, `src/web/reports/` (`job.ts`, `store.ts`, `pdf.ts`, `mailer.ts`), `assets/fonts/` | In the web process, at start and every hour: for the last closed UTC month, builds each organization's report (uptime per monitor, top 3 causes by downtime, slowest monitor by mean latency), stores the PDF once per (organization, month) and emails it once to the org admins over SMTP (D-019, D-041); a PDF made on demand is cached in memory for an hour, 50 at most, one render per month at a time, and the job yields between organizations, so the status page is served between renders (D-043). `GET /admin/reports` (DS-p26-admin-reports, linked in the header for org and global admins only) lists every closed month with how its report was sent, and `GET /admin/reports/:org_id/YYYY-MM.pdf` downloads it | MySQL, SMTP |
| Alert Dispatcher | `src/shared/alerts.ts`, `src/web/alerts/` (`dispatcher.ts`, `store.ts`, `telegram.ts`), `src/web/mail.ts`, `src/cli/contact-add.ts` | In the web process every 30 s: the opened alert to the organization's primary contacts, the escalated one to its secondary contacts when nobody acknowledged within the organization's timeout, one resolved alert to everyone alerted; each (incident, kind, contact) sent once through `incident_alerts`; email over SMTP, Telegram `sendMessage` (D-007, D-013, D-044, C-002). Contacts from `npm run contact:add`. Acknowledging: `GET`/`POST /ack/:token` from an alert's link (DS-p26-ack; GET only shows, the form's POST acknowledges) and `POST /admin/incidents/:id/ack` on DS-p26-admin-incidents | MySQL, SMTP, Telegram API |
| Roll-up Job | `src/shared/rollup.ts`, `src/web/rollups/` (`job.ts`, `store.ts`) | In the web process, at start and every hour: rolls the scheduled checks of the hours closed for 5 minutes into `check_rollups_hourly`, then the whole days into `check_rollups_daily`, under the locked `rollup_state` row, replacing rows, never adding to them; deletes raw checks older than 7 days whose day is rolled, in batches until one deletes nothing, and hourly rows older than 60 days (D-011, D-045) | MySQL |
| Database | `src/db/connection.ts`, `src/db/migrate.ts`, `db/migrations/` | UTC connections (D-020); forward-only SQL migrations recorded in `schema_migrations` (D-021) | MySQL |
| Clock | `src/shared/clock.ts` | `Clock` interface, `systemClock`, `FakeClock` for simulated-time tests | All time-dependent code |

## Data flow
1. **Probe Trigger:** Scheduler dispatches scheduled monitor checks to Worker 1 without timing drift.
2. **Failure Confirmation:** If Worker 1 detects an error, it requests an immediate independent probe from Worker 2.
3. **Incident Declaration:** If Worker 2 confirms the failure across N consecutive checks, the Incident Engine marks the monitor as DOWN and opens an incident, unless a worker behind that run is degraded (D-015).
4. **Cache Invalidation & Alerting:** The worker increments the cache version number; the web process reads it every 30 seconds and invalidates the public status cache (D-020); Alert Dispatcher dispatches email and Telegram notifications.
5. **Resolution:** When M consecutive successful checks occur, the incident is closed, a resolution alert is sent, and the status page cache is cleared.
6. **Data Compaction:** Every hour the web process rolls closed hours of scheduled checks into hourly roll-ups and whole days into daily ones, then deletes raw checks older than 7 days whose day is rolled (D-045).

## State and storage
| What | Where | Owner | Notes |
|---|---|---|---|
| Orgs, users, roles | MySQL `organizations`, `users` | Web / Admin | One organization per user; `global_admin` has none (D-052); `password_hash` is bcrypt (D-034) |
| Sessions | MySQL `sessions` | Web (sign-in) | SHA-256 of the token, never the token; 8 h idle, 7 days at most (D-040) |
| Monitors | MySQL `monitors` | Web / Admin | Targets, interval 1–60 min (D-016), expected status, timeout, keyword, TLS, latency threshold |
| Workers | MySQL `workers` | Check Workers | Worker processes and when each was last seen |
| Worker faults | MySQL `worker_faults` | Check Workers | One row per episode of a degraded worker (D-015), open while `ended_at` is NULL, at most one open per worker; the counts the judgment saw |
| Raw checks | MySQL `checks` | Check Workers | One row per probe or confirmation; `idx_checks_monitor_checked (monitor_id, checked_at, kind, latency_ms)` serves the latest checks and the report's mean latency (D-043); a confirmation points at its check by `confirms_check_id` (unique); kept 7 days then rolled up (D-011) |
| Incidents & Updates | MySQL `incidents`, `incident_updates` | Incident Engine | Start, end, cause; at most one open incident per monitor; human updates by stage (D-014) |
| Maintenance Windows | MySQL `maintenance_windows` | Web / Admin | Scheduled and quick windows per monitor (D-012), excluded from uptime |
| Alert contacts | MySQL `alert_contacts` | `npm run contact:add` | Email/Telegram, primary or secondary (D-007), per organization |
| Alerts sent | MySQL `incident_alerts`, `incident_ack_tokens`; `incidents.acknowledged_at` | Web (alert dispatcher) | One row per (incident, kind, contact), claimed, sent once; SHA-256 of each acknowledge link's token (D-044) |
| API keys | MySQL `api_keys` | `npm run apikey:create` | `read`/`write`, public id + bcrypt hash of the secret (D-025; sent as `Authorization: Bearer`); the plaintext is printed once |
| Monthly reports | MySQL `monthly_reports` | Web (report job) | One PDF per (organization, UTC month), unique; `sending_at` claims the email, `emailed_at` once sent, `last_error` of a failed send (D-041) |
| Status version | MySQL `status_version` (one row) | Check Workers (writers, _planned_); Web Server reads | Bumped on every monitor state change; polled every 30 s (D-020, Q-007) |
| Migrations | MySQL `schema_migrations` | `npm run db:migrate` | Applied migration files (D-021) |
| Check roll-ups | MySQL `check_rollups_hourly` (60 days), `check_rollups_daily` (kept), `rollup_state` (one row) | Web (roll-up job) | Per monitor and UTC hour / day: `checks`, `failed`, `latency_count`, `latency_sum_ms`, `latency_max_ms`, `first_checked_at` of scheduled checks; the monthly report's mean latency and every monitor's history start read the daily rows before `daily_until` (D-045, Q-023) |

### Entity relationships
Times are UTC `DATETIME(3)`. Deleting a monitor deletes its checks, incidents and
maintenance windows.

```mermaid
erDiagram
    organizations ||--o{ users : "has (global_admin: none)"
    users ||--o{ sessions : "signs in"
    organizations ||--o{ monitors : owns
    organizations ||--o{ alert_contacts : alerts
    organizations ||--o{ api_keys : issues
    monitors ||--o{ checks : "probed by"
    workers ||--o{ checks : runs
    workers ||--o{ worker_faults : "degraded in"
    monitors ||--o{ incidents : has
    incidents ||--o{ incident_updates : "timeline of"
    users |o--o{ incident_updates : writes
    monitors ||--o{ maintenance_windows : "paused by"
    users |o--o{ maintenance_windows : schedules

    organizations {
        bigint id PK
        varchar slug UK
        varchar name
        smallint escalation_timeout_minutes "1-60, default 15"
    }
    users {
        bigint id PK
        bigint organization_id FK "NULL only for global_admin"
        varchar email UK
        varchar display_name
        char password_hash "bcrypt, NULL: cannot sign in"
        enum role "member, org_admin, global_admin"
    }
    sessions {
        char id PK "SHA-256 of the cookie token"
        bigint user_id FK
        datetime created_at
        datetime last_seen_at
    }
    monitors {
        bigint id PK
        bigint organization_id FK
        varchar name
        varchar url
        tinyint interval_minutes "1-60, default 5"
        smallint expected_status "default 200"
        int timeout_ms
        varchar keyword "NULL"
        boolean check_tls
        int latency_threshold_ms "NULL"
    }
    workers {
        bigint id PK
        varchar name UK
        datetime last_seen_at "NULL"
    }
    checks {
        bigint id PK
        bigint monitor_id FK
        bigint worker_id FK
        datetime checked_at
        enum kind "scheduled, confirmation"
        enum outcome "up, down"
        smallint http_status "NULL"
        int latency_ms "NULL"
        varchar error_cause "NULL"
        datetime tls_expires_at "NULL"
    }
    incidents {
        bigint id PK
        bigint monitor_id FK
        datetime started_at
        datetime resolved_at "NULL while open"
        varchar cause
        varchar cause_detail "NULL"
        smallint http_status "NULL"
        bigint open_monitor_id UK "generated: one open per monitor"
    }
    worker_faults {
        bigint id PK
        bigint worker_id FK
        datetime started_at
        datetime ended_at "NULL while open"
        int checks_failed "and the other counts"
        bigint open_worker_id UK "generated: one open per worker"
    }
    incident_updates {
        bigint id PK
        bigint incident_id FK
        bigint author_user_id FK "NULL"
        enum stage "investigating, identified, monitoring, resolved"
        text body
    }
    maintenance_windows {
        bigint id PK
        bigint monitor_id FK
        datetime starts_at
        datetime ends_at
        enum source "scheduled, quick"
        bigint created_by_user_id FK "NULL"
    }
    alert_contacts {
        bigint id PK
        bigint organization_id FK
        enum channel "email, telegram"
        varchar address
        enum priority "primary, secondary"
    }
    api_keys {
        bigint id PK
        bigint organization_id FK
        enum level "read, write"
        char public_id UK
        char key_hash "bcrypt"
        datetime revoked_at "NULL"
    }
```

Indexes behind the main queries: `checks (monitor_id, checked_at)` for a monitor's
latest checks, `checks (worker_id, checked_at)` for worker degradation (D-015),
`checks (checked_at)` for the 7-day purge, `incidents (monitor_id, started_at)` for
incidents overlapping a period. Every table also has `created_at` (and `updated_at`
on `organizations`, `monitors`), left out of the diagram.

## Configuration
| Name | Where set | Used by | Notes |
|---|---|---|---|
| `PORT` | Environment | Web Server | HTTP listening port (default 3000) |
| `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, `MYSQL_RANDOM_ROOT_PASSWORD` | `.env` | `docker-compose.yml` | Local MySQL container credentials; root password generated at first start |
| `DATABASE_URL` | Environment | All parts, `npm run db:migrate` | MySQL connection string (`mysql://…`) |
| `WORKER_NAME` | Environment | Check Workers | Unique name per worker process (`worker-1`, `worker-2`); its `workers` row id goes into `checks.worker_id` |
| `MIN_WORKER_MONITORS`, `WORKER_FAULT_THRESHOLD`, `WORKER_FAULT_WINDOW_MINUTES` | Environment | Check Workers | Worker degradation (D-015): defaults 3 monitors, 70 %, 10 min; a value that is not a whole number ≥ 1 (threshold ≤ 100) stops the worker at start |
| `IMAGE`, `DOMAIN` | `~/uptime/.env` on the server, written by the deploy job | `deploy/compose.prod.yml`, `deploy/Caddyfile` | Image tag to run; public host name for the HTTPS certificate |
| `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS` | GitHub `production` environment secrets | CI `deploy` job | SSH access to the server; `MYSQL_*` and `DOMAIN` are secrets there too |
| `TEST_DATABASE_URL` | Environment, CI | `test/db/schema.test.ts` | Throwaway MySQL the schema tests wipe (name ends in `_test`); unset skips them |
| `TELEGRAM_BOT_TOKEN` | Environment | Alert Dispatcher | Telegram bot token |
| `SMTP_HOST` | Environment | Alert Dispatcher | Outbound SMTP email server |
| `SMTP_PORT` | Environment | Alert Dispatcher | Outbound SMTP port |
| `SMTP_USER` | Environment | Alert Dispatcher | SMTP username |
| `SMTP_PASS` | Environment | Alert Dispatcher | SMTP password |

## Build, deploy, runtime
- Node.js (v20+) runtime with TypeScript.
- Build step: `npm run build` compiles TypeScript to `dist/`.
- Migrations: `npm run db:migrate` (after the build) applies pending `db/migrations/*.sql` to `DATABASE_URL`.
- Runtime: Web server (`dist/web/server.js`, `npm run start:web`, which also runs the hourly monthly report and roll-up jobs and reads `SMTP_URL`/`MAIL_FROM`) and two or more workers (`dist/worker/main.js`, `npm run start:worker`, one `WORKER_NAME` each) run as separate processes.
- Local database: `docker-compose.yml` runs MySQL 8.4 only, published on host port 3307, configured from `.env` (template: `.env.example`).
- CI (`.github/workflows/ci.yml`): `lint-and-test` (ledger lint, `npm ci`, `npm run build`, `npm test` on Node 22, with a `mysql:8.4` service for the schema tests); `image` (builds the `Dockerfile`, checks `/health`, and on `main` pushes `ghcr.io/<repo>:<sha>`); `deploy-config` (checks that every `production` secret is set; when one is missing the deploy is skipped with a notice, not failed); `deploy` (only pushes to `main`, after the three: copies `deploy/` to `~/uptime/` on the VPS over SSH, writes `.env` from the `production` secrets, `docker compose up -d --wait`).
- Production: one VPS (D-008) running `deploy/compose.prod.yml`: MySQL 8.4, `migrate` (one-shot, before web and workers), `web`, `worker-1`, `worker-2`, and Caddy for HTTPS on `DOMAIN` (own domain or one on the Public Suffix List, D-029).

## Boundaries
- Public Status Page: Publicly readable; cached in-memory with sub-100ms response time; isolated from administrative write routes (it never looks up a session).
- Admin pages: a session and a role checked on the server for every route (D-052, D-036); another organization's monitor or incident is 404; every POST outside `/api/` needs a same-site `Origin` (D-040).
- API Key Auth: every `/api/v1` route needs `Authorization: Bearer <public_id>.<secret>`; no cookie is read there; the key's organization limits every query; 60 requests per minute per key in each web process (D-025, D-039, C-004). `GET /badge/:monitor_id.svg` is public.
- Multi-Worker Confirmation: Protects against false alarms caused by single worker host failure.
