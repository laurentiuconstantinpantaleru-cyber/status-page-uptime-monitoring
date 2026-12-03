# AI_LOG

## 2026-11-19 – 2026-11-25 · Agentic setup and the scope interview

**Unealta:** Antigravity (agentic setup, 19.11), then Claude Code (Claude Opus 5.5).

**Ce am cerut:** The Graffino agentic code setup for the repo, then the project scope
recorded through an interview: decisions, out-of-scope boundaries and the first monitors.

**Ce am primit:**
- `60385e9` (19.11, co-authored by Antigravity): `AGENTS.md`, `CONTEXT.md`, the ledger
  (`DECISIONS.md`, `PATTERNS.md`, `CONTRACTS.md`, `OPEN-QUESTIONS.md`, `REJECTED.md`,
  `ledger-lint.py`), `ARCHITECTURE.md`, `docs/brief.md`, `DESIGN.md` and the design registry.
- `2fc8c0d`, `fbbcc4d` (19.11): the scope in `MONITORS.md` and `docs/survey-results.md`, and
  the approved decisions D-006, D-007, D-008, D-009, D-010 to D-014 in topic files.
- `9e2b510` (19.11): the approved style tokens in `DESIGN.md`.
- `0434fff` (25.11, Claude Code): `MONITORS.md` with two local firms and consent tracking.
- `164e1b7` (26.11): `AGENTS.md` and `CLAUDE.md` say to reply in Romanian, with repo text in
  English.

**Ce am făcut cu ea:**
- Answered the scope questions.
- Chose what is out of scope (D-009, D-008): no visitor email/RSS subscriptions, no CI
  deployment pause webhook, check workers on the same host.
- Asked for the agent to reply in Romanian.

## 2026-11-25 · Project foundation

**Unealta:** Claude Code (Claude Opus 5.5), with the repo's `/plan` and `/build` skills.

**Ce am cerut:** The project foundation through `/plan` and then `/build`: folders
`src/web`, `src/worker`, `src/shared`; TypeScript config; Fastify with a health
endpoint; Vitest with an injectable Clock; docker-compose with PostgreSQL;
`.env.example`; a CI workflow that runs the tests and `ledger-lint.py`.

**Ce am primit:**
- A plan with files, tests, risks and the ledger entries it relied on, plus three
  open questions (folder layout vs. `ARCHITECTURE.md`, health check with or without
  the database, what to do with uncommitted decision drafts).
- Tests written first (`test/web/health.test.ts`, `test/shared/clock.test.ts`, 5 tests),
  failing because the modules did not exist, then the code that makes them pass:
  `src/web/app.ts` (`GET /health` → `{"status":"ok"}`), `src/web/server.ts`,
  `src/shared/clock.ts` (`Clock`, `systemClock`, `FakeClock`).
- `package.json` (fastify 5; typescript 7, vitest 5, @types/node 22), `tsconfig.json`,
  `vitest.config.ts`, `docker-compose.yml` (PostgreSQL 17 only, named volume,
  `pg_isready` healthcheck), `.env.example` with placeholders, and the existing CI
  workflow rewritten to run ledger lint, `npm ci`, build and tests on Node 22.
- Checks: `npm test` 5/5, `npm run build`, `npm run lint` and `ledger-lint.py` pass;
  the PostgreSQL container reached `healthy` and answered `PostgreSQL 17.12`.

**Ce am făcut cu ea:**
- Confirmed the plan with its recommendations: keep the three folders and update
  `ARCHITECTURE.md` to match; `/health` without a database check; leave the
  uncommitted decision drafts untouched during the build.
- Changed: `PATTERN-001` now puts `advance(ms)` only on `FakeClock`, not on the
  `Clock` interface, so production code cannot move time. `ARCHITECTURE.md` was
  corrected from `src/workers/`, `src/cache/`, `src/scheduler/` to the three roots.
- Rejected / not taken: no ESLint (not requested; `npm run lint` is `tsc --noEmit`
  plus the ledger lint), no `pg` driver and no database check in `/health`, no
  migrations yet, no SMTP/Telegram variables in `.env.example` (Q-004 still open).
- Stopped the agent when it wrote `docker-compose.yml`, `.env.example` and the CI
  file through shell heredocs; asked for them to be written with the file-writing
  tool and to see `docker-compose.yml` before it was run. The first config files
  (`package.json`, `tsconfig.json`, `vitest.config.ts`) had already been written
  with heredocs before that.
- Docker was not reachable from WSL at first and `.env` was missing, so the compose
  check waited until Docker was running and `.env` was created from `.env.example`
  with a generated password (kept only in `.env`, which is git-ignored).
- Left as is: `env_file: .env` also passes `PORT` and `DATABASE_URL` into the
  PostgreSQL container; harmless, not changed.
- Merged the foundation branch into `main` locally after the checks passed.

## 2026-11-25 · From PostgreSQL to MySQL 8.4 (D-020)

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** Replace PostgreSQL with MySQL 8 and align the docs and the local database.

**Ce am primit:**
- `b963d44`: D-020 (MySQL 8, UTC `DATETIME(3)` on `+00:00` connections, in-memory cache
  without Redis, a version number read periodically) superseding D-003; Q-006 answered.
- `998e46f`: Q-007 answered, the cache version is read every 30 seconds.
- `8ca309c`: `docker-compose.yml` on `mysql:8.4` (host port 3307), `.env.example` with
  `MYSQL_*` and a `mysql://` `DATABASE_URL`; `AGENTS.md`, PATTERN-003, D-011 and
  `ARCHITECTURE.md` updated.
- `095452b`: the MySQL port published on 127.0.0.1 only and `--default-time-zone=+00:00`.

**Ce am făcut cu ea:**
- Chose MySQL.
- Asked for the port on 127.0.0.1 only and the UTC time zone.

## 2026-11-25 – 2026-11-26 · Database schema, migrations and seed

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** The MySQL 8 schema, a migration runner and a seed.

**Ce am primit:**
- `8bd9675` (tests first): the migration runner, schema constraints and seed.
- `6cbd332`: ten tables in UTC `DATETIME(3)` with foreign keys, CHECK constraints and indexes
  (`db/migrations/0001_initial_schema.sql`), the forward-only runner `src/db/migrate.ts`
  (`npm run db:migrate`), the seed of the two local businesses that gave consent
  (`0002_seed_local_businesses.sql`), and the schema tests on a MySQL 8.4 service in CI.
- `dbe00e4`: D-021 (plain SQL migrations, forward-only), PATTERN-004 (candidate), Q-008 to
  Q-010, the schema and an ER diagram in `ARCHITECTURE.md`.

**Ce am făcut cu ea:**
- Ran the migrations locally and checked the tables.
- Kept the seed to the monitors that have consent.

## 2026-11-26 · Check engine, workers, scheduler and incidents

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** The check engine, the real HTTP client, the check worker process, the
scheduler and the incident engine.

**Ce am primit:**
- `c4ef5a4`, `21a9e32`: `runCheck` in `src/worker/check.ts` (expected status, keyword,
  latency threshold, TLS days left; failure causes); D-022 (30 s default timeout), C-003,
  PATTERN-006 (candidate).
- `70a3aa6`, `a1094c6`: the real HTTP client, tested against a local server.
- `f2fd47e`, `476f3a3`: a fixed-grid scheduler without catch-up, the work split by
  `monitor_id % active workers`, confirmations by the other worker
  (`0004_check_confirmations.sql`), incidents opened after 2 confirmed failures outside
  maintenance and resolved after 2 successes; D-027 and D-028. The test that lists the applied
  migrations gained 0004.
- `1c4db55`, `4e3e874`: two workers checking the same monitor; the 5-minute default interval.

**Ce am făcut cu ea:**
- Checked that the changed test (the list of applied migrations) was only an addition.
- Approved the merge after running the tests myself.

## 2026-11-26 · Degraded worker (D-015) and uptime (D-030)

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** Detection of a degraded worker, and the uptime of a period from incidents and
maintenance.

**Ce am primit:**
- `5ac8feb`, `1bfabb0`, `c53688c`, `16aabc1`: a worker is degraded when, in the last 10
  minutes, at least 3 monitors were checked, at least 70 % of the checks failed and at least
  70 % of its confirmed failures were confirmed up by the other worker; no incident opens
  while it is degraded; `worker_faults` episodes (`0005_worker_faults.sql`); D-015 details
  settled, Q-019, PATTERN-008.
- `e80bfd5`, `40da385`, `ade8fb2`: `src/shared/uptime.ts` and D-030 (measured time minus
  maintenance, downtime as incidents outside maintenance, truncated to 2 decimals).

**Ce am făcut cu ea:**
- Checked the case from the brief (incident 31 Oct 23:00 → 1 Nov 02:00, maintenance
  00:00–01:00): 718/719 for November (`test/shared/uptime.test.ts:30`).

## 2026-11-26 · INTERVIEW.md and MONITORS.md

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** <de completat de mine>

**Ce am primit:**
- A table of generated answers from the firms.
- In git: `INTERVIEW.md` was last committed in `3a0c780` (25.11); `23e8e26` (26.11) gave
  `MONITORS.md` its consent column back.

**Ce am făcut cu ea:**
- Rejected the table of generated firm answers; I write `INTERVIEW.md` myself, from the real
  questionnaire and the calls with the firms.

## 2026-11-26 – 2026-12-02 · Design: tokens, mocks, the signal board theme, motion

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** The design tokens and mocks, then one theme for every page and motion on the
status page.

**Ce am primit:**
- 26.11: contrast-checked tokens (`0b37cf6`), DS-p26-header and DS-p26-home with near-black
  dark tokens (`c419074`), DS-p26-public-status restyled (`3c235f1`, `99fbd11`), PATTERN-005
  (candidate, mock screenshots at 360 px), the mocks for API docs, admin monitors, login and
  docs.
- 30.11: the signal board tokens and mock for DS-p26-public-status, approved with dark as
  default (`7501dc6`, `ad5b105`, `9970b66`); Q-012 answered; PATTERN-015 (candidate); D-047
  and the page built (`d79b2de`).
- 02.12: the API docs mock at `/api` and the header's Status, API, Docs and Login links
  (D-048, `68f7d1f`); one signal board theme on every mock and page with a shared
  `layout.css` (`b52f702`, `5fa6234`, "no API docs pill"); dark by default on every page
  (`ddb02bf`); discreet motion on the status page, none with reduced motion (`a397418`,
  `3e5f8d4`).

**Ce am făcut cu ea:**
- Asked for a style of our own, inspired by the competition, not copied.
- Asked for the same theme everywhere.
- Removed the duplicate "API docs" button.

## 2026-11-27 – 2026-11-30 · Telegram and email alerts, escalation, API, reports

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** The API, the monthly reports and the alerts with escalation.

**Ce am primit:**
- `127e12f`, `bdd5a74`: Bearer-key API for monitors (read/write keys, `npm run
  apikey:create`), 60 requests per minute with 429, the public badge; D-039, D-040, C-004,
  PATTERN-012; Q-016, Q-018 answered.
- `c2d97e4` to `6dc8350`: the monthly report per organization as a PDF by email and download,
  the reports page; D-041, D-042 (replacing D-018), D-043, PATTERN-013; Q-004 answered; email
  addresses kept out of logs; Q-023.
- `2e7fcda`, `94ff6c9`: the email and Telegram alert dispatcher with escalation to secondary
  contacts; contacts from `npm run contact:add`; D-044, C-002.
- `7ed8685`, `c7a5114`: acknowledging from an alert's link (only the POST acknowledges) and on
  the incidents page.
- The commits are dated 26.11 (22:35–23:56); `cc3121c` (27.11) seeded three consenting
  student projects.

**Ce am făcut cu ea:**
- Added the contacts myself with the CLI, on the server.

## 2026-11-29 – 2026-11-30 · Deploy on AWS EC2, domain, HTTPS, secrets

**Unealta:** Claude Code (Claude Opus 5.5); Claude (chat), for step-by-step guidance.

**Ce am cerut:** Production on one server, deployed from CI, with a domain and HTTPS.

**Ce am primit:**
- `23e8e26`, `7264d6d` (26.11): one `Dockerfile`; `deploy/compose.prod.yml` with MySQL, a
  one-shot migration, web, two workers and Caddy for the Let's Encrypt certificate; CI jobs
  `image` and `deploy` (SSH, `.env` from the `production` secrets); D-029.
- `2824064`: a `deploy-config` job that skips the deploy, without failing, while secrets are
  missing; PATTERN-007.
- `68f4f89`: `DOMAIN` must be an own domain or one on the Public Suffix List.
- `eac53ff`, `367f6fb`, `a704939` (30.11): the app live at https://status.up-time.dev on AWS
  EC2 through CI run `45903515895`; email alerts not active live (no SMTP).

**Ce am făcut cu ea:**
- Azure for Students Starter did not allow servers, so I moved to AWS.
- Refused to give the agent SSH access to the server; I ran the commands myself.
- Rotated the Telegram token after exposing it by mistake.

## 2026-11-30 · Live deploy and incident drill

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** A check of the first live alert from the incident drill, without running
anything on the server, and then `SUBMISSION.md` and this log updated with the day's state.

**Ce am primit:**
- A comparison of the drill's opened alert with `alertMessage` in `src/shared/alerts.ts` and
  with D-013 / D-044: subject `[DOWN] <monitor>: <cause>`, HTTP code, down since, last
  successful check ("none yet", as the endpoint never answered 200), acknowledge link built
  from `PUBLIC_URL`, organization. All fields matched.
- A note to leave the acknowledge link unused while escalation is tested, and to keep its
  token out of files, commits and logs.
- `SUBMISSION.md` updated: live URL, start date, the drill on Telegram.

**Ce am făcut cu ea:**
- Deployed the app live at https://status.up-time.dev on 30.11.2026, ~17:55 (UTC+2), on an
  AWS EC2 server, with the 5 real monitors that have consent, through CI run `45903515895`
  (a re-run after the `production` secrets were added).
- Configured Telegram for alerts. SMTP is not configured, so email alerts are not active live.
- Test accounts are not created yet; they will have limited roles and their passwords go only
  in the Classroom form, never in the repo.
- Ran an incident drill: organization "Uptime test", a contact for it, an endpoint that
  answers HTTP 500 and a monitor "Incident drill". The incident was detected and alerted on
  Telegram at 16:59 UTC.
- Kept as PARTIAL in `SUBMISSION.md`: the 14 days live (started 30.11.2026) and the drill
  row, until the automatic close is confirmed.
- No tokens, chat ids or acknowledge links were written to the repo.

## 2026-11-30 · The test incident on live (Incident drill)

**Unealta:** Claude Code (Claude Opus 5.5); Claude (chat), for step-by-step guidance.

**Ce am cerut:** <de completat de mine>

**Ce am primit:**
- `e80b2c9`: `SUBMISSION.md` Definition of Done row 2 set to OK. The "Incident drill" incident
  resolved on its own: `resolved_at` set, the resolved alert sent and received on Telegram.
- The check of the opened alert is in the entry above.

**Ce am făcut cu ea:**
- Ran the steps on the server myself and checked the alert and the close.

## 2026-12-02 · Romania time (D-049) and the new colleagues

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** Times shown in Romania time, and the new consenting student projects seeded.

**Ce am primit:**
- `a33455c`, `fcf2692`: D-049, every time shown through one formatter in `src/shared/time.ts`
  as `EET`/`EEST`, data stays UTC; the existing UTC assertions now expect Romania time.
- `18f0e45`: UniSpace, App Cămin and Arhivar seeded in `student-projects`
  (`0015_seed_student_projects_unispace_camin_arhivar.sql`), consent given on 2026-12-02;
  `MONITORS.md` and `SUBMISSION.md` (11 of 12) updated.
- `f93386b`: `SUBMISSION.md` states 724 tests, 70 of them MySQL.

**Ce am făcut cu ea:**
- <de completat de mine>

## 2026-12-03 · TLS warnings (D-050) and the maintenance page

**Unealta:** Claude Code (Claude Opus 5.5).

**Ce am cerut:** TLS expiry warnings at 30 and 7 days, and a scheduled maintenance page.

**Ce am primit:**
- `e6355dd`, `9e5fbc1`: TLS warnings from the alert dispatcher to the primary contacts by email
  and Telegram, once per threshold and certificate (`tls_warnings`); D-050.
- `35b8f67`, `8e07e7d`, `a6f9765`: `/admin/maintenance` with one-off windows and daily/weekly
  rules typed in Romania time and stored in UTC; D-051, D-052 (replacing D-042), D-053
  (replacing D-049); PATTERN-019 (candidate); Q-025 and Q-026 open.

**Ce am făcut cu ea:**
- Checked the diff and approved the merge.
