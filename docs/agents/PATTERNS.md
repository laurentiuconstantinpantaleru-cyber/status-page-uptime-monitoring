# Patterns — status-page-uptime-monitoring

<!-- graffino-agentic:begin v1 -->
> How we build things here. Copy only `approved` entries. `candidate` = seen once or
> not yet confirmed; agents add these freely. Promotion needs the user's OK.
<!-- graffino-agentic:end -->

## Index
- PATTERN-001 · Injectable clock interface for simulated-time tests · candidate
- PATTERN-002 · Multi-worker ping confirmation before state change · candidate
- PATTERN-003 · Version-polled in-memory cache invalidation on monitor state change · candidate
- PATTERN-004 · Time columns get their value from the Clock, never a database default · candidate
- PATTERN-005 · Mock screenshots through headless Chrome inside fixed-width iframes · candidate
- PATTERN-006 · Network calls through an injected client, errors classified by a pure function · candidate
- PATTERN-007 · A CI job that needs secrets is skipped, not failed, while they are missing · candidate
- PATTERN-008 · At most one open row per owner through a generated column and a unique key · candidate
- PATTERN-009 · A recurring rule is stored as a rule and expanded into spans when read · candidate
- PATTERN-010 · An admin route: a guard preHandler for the role, the organization in the SQL, 404 outside it · candidate
- PATTERN-011 · A form posts, then redirects with 303 to a page that says what happened · candidate
- PATTERN-012 · A JSON API route group: its own plugin, the key checked in onRequest, its own error handler · candidate
- PATTERN-013 · A once-per-period job: a unique key per (owner, period), and its side effect claimed by one UPDATE · candidate
- PATTERN-014 · A catch-up job: a progress row locked FOR UPDATE, rows recounted and replaced, deletes until a batch deletes nothing · candidate
- PATTERN-015 · A status band whose segments differ in shape as well as color · candidate
- PATTERN-016 · A page image is a hand-drawn SVG file, inlined as a data URI in an `<img>` · candidate
- PATTERN-017 · Mocks link one shared layout.css and keep only their own screen's styles · candidate
- PATTERN-018 · An intro animation: decided in the head, once per tab, never hiding the state · candidate
- PATTERN-019 · A time people type in Romania time goes through `romaniaToUtc`, refusing the skipped hour · candidate

---

## PATTERN-001 · Injectable clock interface for simulated-time tests
- **Status:** candidate
- **Use when:** Implementing or testing the drift-free scheduler, uptime calculations, or maintenance windows.
- **How:** Accept an injectable `Clock` interface (`now(): Date`) across domain services rather than calling `Date.now()` or `new Date()` directly. Production code gets `systemClock`; tests get `FakeClock`, which alone has `advance(ms: number)`, so production code cannot move time.
- **Example:** src/shared/clock.ts, test/shared/clock.test.ts
- **Why:** Enables instant, 100% deterministic testing of 30-day/90-day intervals and cross-month uptime boundaries without test delays or flaky sleeps.
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## PATTERN-002 · Multi-worker ping confirmation before state change
- **Status:** candidate
- **Use when:** A worker probe fails (timeout, non-200 status code, TLS expiration, or missing keyword).
- **How:** The primary worker stores its `down` check; the other worker polls every 5 s for unconfirmed `down` checks of other workers, probes the target itself and stores the result with `confirms_check_id` (D-027). The incident engine counts a failure only when its confirmation is also `down`.
- **Example:** src/worker/worker.ts (`confirmPending`, `recordCheck`), src/shared/incidents.ts, test/worker/worker.test.ts
- **Why:** Avoids false positives from isolated worker network or DNS interruptions.
- **Source:** docs · confidence high
- **Confirmed:** 2026-11-26

## PATTERN-003 · Version-polled in-memory cache invalidation on monitor state change
- **Status:** candidate
- **Use when:** Serving public status page components and uptime summaries.
- **How:** Cache rendered payload/HTML in memory in the web process. Workers increment a version number in the database whenever an incident opens, closes, or updates; the web process reads it every 30 seconds and drops the cache when it changed (D-020).
- **Example:** docs/brief.md:22, D-020
- **Why:** Guarantees sub-100ms response time while ensuring visitors see a status change within 30 seconds.
- **Source:** docs · confidence high
- **Confirmed:** 2026-11-26

## PATTERN-004 · Time columns get their value from the Clock, never a database default
- **Status:** candidate
- **Use when:** Adding a `DATETIME(3)` column or writing a row that has one.
- **How:** Declare time columns without `DEFAULT CURRENT_TIMESTAMP` or `ON UPDATE`, and pass `clock.now()` as a query parameter. A migration that inserts seed rows may use `UTC_TIMESTAMP(3)`.
- **Example:** db/migrations/0001_initial_schema.sql, src/db/migrate.ts (`applied_at`)
- **Why:** A database default reads the server's clock, which simulated-time tests cannot move (D-004, D-021).
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## PATTERN-005 · Mock screenshots through headless Chrome inside fixed-width iframes
- **Status:** candidate
- **Use when:** Saving `docs/design/screens/<DS-id>.<light|dark>.png` for a mock, at the smallest (360 px) and largest supported widths.
- **How:** Write a throwaway wrapper page (outside the repo) that holds one `<iframe>` per width, e.g. 360 px and 1280 px side by side, each loading `mocks/<DS-id>.html?state=<state>&theme=<light|dark>`. Capture it with `chrome --headless=old --hide-scrollbars --virtual-time-budget=3000 --window-size=<total width>,<height> --screenshot=<file>`. Under WSL, pass Windows paths (`wslpath -w`, `wslpath -m`) to the Windows Chrome binary.
- **Example:** docs/design/screens/DS-p26-public-status.light.png
- **Why:** Headless Chrome will not lay out a window narrower than about 500 px, so a 360 px window screenshot shows the tablet layout cropped; an iframe gets a real 360 px viewport and its media queries.
- **Source:** session 2026-11-26 · confidence medium
- **Confirmed:** 2026-12-02

## PATTERN-006 · Network calls through an injected client, errors classified by a pure function
- **Status:** candidate
- **Use when:** Code calls an outside service (target site, Telegram, SMTP) and its result or failure must be tested.
- **How:** Accept a small client interface in a `deps` argument next to the `Clock`; the real adapter only performs the call and rethrows the original error. Turn the error into a domain value in a pure function that reads the Node `name` and `code`, so tests throw fake errors with real codes and never open a socket.
- **Example:** src/worker/check.ts (`HttpClient`, `classifyError`), test/worker/check.test.ts; the real adapter src/worker/http-client.ts, tested against a local server in test/worker/http-client.test.ts (the one place tests open a socket)
- **Why:** Tests stay offline and deterministic (D-004), and the mapping from error to cause is tested instead of hidden in the adapter.
- **Source:** session 2026-11-26 · confidence medium
- **Confirmed:** 2026-12-03

## PATTERN-007 · A CI job that needs secrets is skipped, not failed, while they are missing
- **Status:** candidate
- **Use when:** A GitHub Actions job (deploy, publish) needs secrets that may not be set yet.
- **How:** Secrets cannot be read in a job's `if`. Add a small job in the same environment that maps each secret to an env var, writes `ready=true|false` to `$GITHUB_OUTPUT` and names the missing ones (never their values) in a `::notice::`. The real job `needs` it and runs only `if: needs.<job>.outputs.ready == 'true'`; a skipped job counts as success.
- **Example:** .github/workflows/ci.yml (`deploy-config`, `deploy`)
- **Why:** Pushes stay green before the infrastructure exists, without a failing job that hides real failures.
- **Source:** session 2026-11-26 · confidence medium

## PATTERN-008 · At most one open row per owner through a generated column and a unique key
- **Status:** candidate
- **Use when:** A table holds periods that open and end (an incident per monitor, a worker_fault episode per worker) and at most one may be open per owner, even when two processes write at once.
- **How:** Add `open_<owner>_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(<end column> IS NULL, <owner>_id, NULL)) VIRTUAL` with a `UNIQUE KEY`; MySQL allows many NULLs, so ended rows never collide. Use VIRTUAL, not STORED, when the owner column has a cascading foreign key.
- **Example:** db/migrations/0001_initial_schema.sql (`incidents.open_monitor_id`), db/migrations/0005_worker_faults.sql (`worker_faults.open_worker_id`), test/db/schema.test.ts
- **Why:** The database itself refuses a second open row (`ER_DUP_ENTRY`), so no application lock or check-then-insert race is needed.
- **Source:** session 2026-11-26 · confidence medium
- **Confirmed:** 2026-11-26

## PATTERN-009 · A recurring rule is stored as a rule and expanded into spans when read
- **Status:** candidate
- **Use when:** Something repeats on a calendar (recurring maintenance, later perhaps report schedules) and code needs the concrete time ranges in a period.
- **How:** Store the rule's fields (frequency, weekdays, start time, duration, first day, `ended_at`). A pure function takes the rule and [from, to) and returns the ranges that overlap it, starting from the day `duration` before `from` so a range crossing midnight is not lost. Readers merge those ranges with the stored one-off ones and pass them on unchanged.
- **Example:** src/shared/maintenance.ts (`occurrences`), src/db/maintenance.ts (`loadMaintenance`), test/shared/maintenance.test.ts
- **Why:** No job has to generate rows ahead of time, an edit or an end leaves no stale rows, and the expansion is tested with plain dates instead of a database (D-004).
- **Source:** session 2026-11-26 · confidence medium
- **Confirmed:** 2026-12-03

## PATTERN-010 · An admin route: a guard preHandler for the role, the organization in the SQL, 404 outside it
- **Status:** candidate
- **Use when:** Adding a route under `/admin` that reads or changes something of one organization.
- **How:** Register it with `{ preHandler: guard('<permission>') }` (session → 303 `/login`, role → 403). Parse the `:id` with the digits-only `ID` regex; pass `scopeOf(user)` to a store method whose query adds `AND organization_id = ?` unless the scope is null (global admin), and answer `notFound` when it returns null. Add the route to the table in `test/web/access-matrix.test.ts` with one expectation per role.
- **Example:** src/web/admin/routes.ts (`guard`, `idOf`, `/admin/monitors/:id/delete`), src/web/admin/store.ts (`orgFilter`), test/web/access-matrix.test.ts
- **Why:** The role and the organization are checked on the server for every route, another organization's ids do not leak (D-036), and a new route cannot skip the matrix unnoticed.
- **Source:** session 2026-11-26 · confidence medium
- **Confirmed:** 2026-11-26

## PATTERN-011 · A form posts, then redirects with 303 to a page that says what happened
- **Status:** candidate
- **Use when:** A server-rendered page changes something from a `<form method="post">` (no script, D-024).
- **How:** Validate the fields in a pure function that returns the value or one message per field. Invalid: render the same page with 400, the typed values and `aria-invalid` plus the message next to each field. Saved: `303` to the page with a short query (`?posted=<id>`, `?started=<id>&minutes=30`) that the GET turns into a `role="status"` line. A failed save renders the page with 503 and keeps the typed text.
- **Example:** src/web/admin/routes.ts (`/admin/incidents/:id/updates`, `/admin/monitors/:id/maintenance`), src/web/admin/incidents.ts (`parseUpdate`), test/web/admin-incidents.test.ts
- **Why:** Reloading after a post does not post again, and errors and success read the same with or without script.
- **Source:** session 2026-11-26 · confidence medium
- **Confirmed:** 2026-12-03

## PATTERN-012 · A JSON API route group: its own plugin, the key checked in onRequest, its own error handler
- **Status:** candidate
- **Use when:** Adding a route under `/api/v1`, or another group of routes that answer JSON to scripts.
- **How:** Register the routes inside `app.register(async (api) => { … }, { prefix: '/api/v1' })`. Check the key and take from the rate limit in the plugin's `onRequest` hook, so a request without a valid key is refused before its body is parsed; check the key's level in a route-level `onRequest`. Give the plugin its own `setErrorHandler`, which turns Fastify's body errors (status < 500) into the API's 400 JSON and anything else into a logged 500. Add the route to the `API_ROUTES` table in `test/web/access-matrix.test.ts` with one expectation per kind of key.
- **Example:** src/web/api/routes.ts, test/web/api-routes.test.ts, test/web/access-matrix.test.ts (`API access matrix`)
- **Why:** The error shape and the key check stay the same on every API route without touching the HTML routes' handlers, and an unauthenticated client cannot make the server parse a large body.
- **Source:** session 2026-11-26 · confidence medium

## PATTERN-013 · A once-per-period job: a unique key per (owner, period), and its side effect claimed by one UPDATE
- **Status:** candidate
- **Use when:** A job must do something once per owner and period (a monthly report per organization) and may be re-run, restarted or run twice at once.
- **How:** Derive the period from `clock.now()` (PATTERN-001), so any run inside it finds the same work. Store the result in a row with `UNIQUE (owner_id, period)`; an `ER_DUP_ENTRY` means it is already there. Claim the outside effect (an email) with `UPDATE … SET claimed_at = ? WHERE … AND done_at IS NULL AND (claimed_at IS NULL OR claimed_at <= now − lease)` and act only when one row changed; set `done_at` after it, or clear the claim and store the error when it fails. Test it with a fake store and a FakeClock: hourly runs, two runs at once, a late start, a failed send.
- **Example:** db/migrations/0008_monthly_reports.sql, src/web/reports/store.ts (`saveReport`, `claimEmail`), src/web/reports/job.ts, test/web/report-job.test.ts
- **Why:** No lock or queue is needed for the result to be made once, and the effect is sent once except when a process dies between the send and the UPDATE.
- **Source:** session 2026-11-26 · confidence medium
- **Confirmed:** 2026-12-03

## PATTERN-014 · A catch-up job: a progress row locked FOR UPDATE, rows recounted and replaced, deletes until a batch deletes nothing
- **Status:** candidate
- **Use when:** A job summarises or compacts rows up to a moving point in time (roll-ups, retention) and may be re-run, restarted or run twice at once.
- **How:** Keep how far it got in a one-row table. A pure function takes that point and `clock.now()` (PATTERN-001) and returns the spans to do. Do each span in one transaction: `SELECT … FOR UPDATE` the progress row, go on only if it still holds the span's start, `INSERT … SELECT * FROM (…) AS r ON DUPLICATE KEY UPDATE col = r.col` (recount from the source, replace, never `col = col + …`), then move the progress. Delete source rows only behind the progress read back from the database, in `LIMIT` batches, until a batch deletes nothing.
- **Example:** db/migrations/0012_check_rollups.sql, src/shared/rollup.ts, src/web/rollups/job.ts, src/web/rollups/store.ts, test/db/schema.test.ts (`check roll-ups and raw retention`)
- **Why:** A second run finds the progress moved and does nothing, a failed span moves nothing, and nothing is deleted before it is summarised. On `checks`, a `DELETE … ORDER BY … LIMIT` that also deletes confirmations by cascade stopped short without an error (16 of 20 rows), so a short batch does not mean none are left.
- **Source:** session 2026-11-30 · confidence medium

## PATTERN-015 · A status band whose segments differ in shape as well as color
- **Status:** candidate
- **Use when:** A row of small segments shows one status per day or hour, too small for an icon each.
- **How:** Give each status its own shape on top of its color: full height for operational, a short segment for degraded, a taller one for down, hatched for maintenance, an outline for no data. Repeat the shapes in the legend next to the icon and the label, and keep the day's text in a visually hidden span and in the tooltip.
- **Example:** docs/design/mocks/DS-p26-public-status.html (`.band li.d-*`, `.legend .sw`)
- **Why:** Color never carries meaning alone (DESIGN.md), and a segment 6 px wide has no room for an icon.
- **Source:** session 2026-11-30 · confidence medium

## PATTERN-016 · A page image is a hand-drawn SVG file, inlined as a data URI in an `<img>`
- **Status:** candidate
- **Use when:** A server-rendered page needs an illustration or an icon that is not a status icon.
- **How:** Draw it by hand in `src/web/public/img/<name>.svg` (same file in `docs/design/mocks/img/`): a `viewBox`, integer coordinates, no metadata, fixed colors that read on both themes (the drawing is an object with its own panel). `page.ts` (`IMAGES`) reads it once and turns it into a `data:image/svg+xml,` URI; the template writes `<img src="…" alt="" width height>` when it is decorative, or a real `alt` when it carries meaning.
- **Example:** src/web/page.ts (`svgUri`, `IMAGES`), src/web/views/status.html (`.board-art`), src/web/docs/render.ts, test/web/theme.test.ts
- **Why:** The cached status page stays one response (D-020, sub-100 ms) with no image route, and `alt=""` keeps decorative drawings out of screen readers.
- **Source:** session 2026-12-02 · confidence medium

## PATTERN-017 · Mocks link one shared layout.css and keep only their own screen's styles
- **Status:** candidate
- **Use when:** Drawing or changing a mock in `docs/design/mocks/` whose header, background or footer are the app's shared ones.
- **How:** `<link rel="stylesheet" href="layout.css">` before the mock's `<style>`, which starts at "This screen". `layout.css` holds the tokens of DESIGN.md, the base, the header, the footer and the background, in the same shape as `src/web/public/tokens.css` and `base.css`.
- **Example:** docs/design/mocks/layout.css, docs/design/mocks/DS-p26-docs.html
- **Why:** A change to the shared layout is made once in the mocks, as in the code, instead of in every mock's copy.
- **Source:** session 2026-12-02 · confidence medium
- **Confirmed:** 2026-12-03

## PATTERN-018 · An intro animation: decided in the head, once per tab, never hiding the state
- **Status:** candidate
- **Use when:** A server-rendered page animates something on arrival (a sweep, a count, a slide).
- **How:** A small script in `<head>` adds `html.intro` unless `prefers-reduced-motion: reduce` matches or `sessionStorage` says it played; it records that it played. CSS animates only under `.intro` and `@media (prefers-reduced-motion: no-preference)`, with `transform`, `opacity` or colors, starting from a visible state (35 % opacity, a small shift). A script that changes text (a count) hides it from screen readers with a hidden copy of the final value, and a `setTimeout` puts the final text back on time even when frames stop. A looping animation stops within 5 s (WCAG 2.2.2).
- **Example:** src/web/views/status.html (head script, uptime count), src/web/public/status.css (Motion), test/web/status-motion.test.ts
- **Why:** The class is set before the first paint, so nothing flickers; a reload or new data in the same tab does not replay it; and the state is never late or wrong for long.
- **Source:** session 2026-12-02 · confidence medium

## PATTERN-019 · A time people type in Romania time goes through `romaniaToUtc`, refusing the skipped hour
- **Status:** candidate
- **Use when:** A form takes a date and a time from people (maintenance windows, later perhaps report or alert settings).
- **How:** Check the shapes (`YYYY-MM-DD` that round-trips, `HH:MM`) in a pure parser, then call `romaniaToUtc(date, time)` from `src/shared/time.ts`. Null means the time was skipped when summer time started: answer a field error that says so. An hour that repeats in October is read as the first (EEST). Store and compare the UTC `Date`; show it again through the formatters of the same file. A recurring rule takes the offset of its first day.
- **Example:** src/shared/time.ts (`romaniaToUtc`), src/web/admin/maintenance.ts (`parseWindow`, `parseSchedule`), test/shared/time.test.ts
- **Why:** One conversion for every form keeps D-053 true, and the two summer time edges are tested once instead of in every parser.
- **Source:** session 2026-12-03 · confidence medium
