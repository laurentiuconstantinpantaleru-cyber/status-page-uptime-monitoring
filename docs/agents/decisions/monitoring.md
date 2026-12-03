# Monitoring Decisions

## D-016 · Default check interval of 5 minutes, range 1–60 minutes

- **Status:** approved
- **Date:** 2026-11-25
- **Rule:** The default check interval for a newly created monitor is 5 minutes. The valid configurable range is 1 to 60 minutes (inclusive), set per monitor. The two confirmed business monitors (`hugthemug.ro` and `cafewien.ro`) run at the 5-minute default.
- **Why:** Five minutes balances timely outage detection with request load on monitored services; aligns with brief's configurable 1–60 min range requirement.
- **Rejected:** No default (forces manual entry on every monitor creation); 1-minute global default (excessive load on small monitored services).
- **Evidence:** docs/brief.md:10, docs/agents/questions/monitoring.md Q-001
- **Source:** user · confidence high

## D-010 · TLS certificate expiration warnings at 30 days and 7 days reminder
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** The TLS certificate checker emits an initial warning notification 30 days prior to certificate expiry and a critical reminder 7 days prior to expiry.
- **Why:** Provides sufficient advance notice to renew TLS certificates before outages occur, matching survey respondent preferences.
- **Rejected:** Single late alert (e.g. at 2 days); excessive daily warning spam.
- **Evidence:** docs/survey-results.md:10
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-011 · Raw check retention for 7 days with hourly and daily roll-up compaction
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** Raw individual check results (timestamp, latency, HTTP code, TLS status) are retained for 7 days. A periodic background job compacts older records into hourly roll-ups (retained for 60 days) and daily roll-ups (retained for 90+ days).
- **Why:** Ensures constant database table size and sub-100ms response times when serving 30/90-day latency and uptime charts.
- **Rejected:** Infinite raw data retention (causes table bloat and slow aggregation queries).
- **Evidence:** docs/brief.md:21, docs/survey-results.md:11
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-022 · Default check timeout of 30 seconds
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** A check waits at most 30 000 ms for a response unless the monitor sets its own timeout (`DEFAULT_TIMEOUT_MS` in `src/worker/check.ts`). The `monitors.timeout_ms` column keeps no database default for now; the seeded business monitors keep 10 000 ms.
- **Why:** Free Render apps sleep and take tens of seconds to start; a shorter default would report a cold start as a timeout.
- **Rejected:** A column default and seed change in this change (left for a separate migration, D-021).
- **Evidence:** src/worker/check.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-023 · Public status of a monitor and of each day
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** A monitor is Down while it has an open incident; else Maintenance inside a maintenance window; else No data yet when it has no checks; else Degraded when its last check's latency is above `latency_threshold_ms`; else Operational. A failed check without an open incident does not change it (D-006). A daily bar is Down when an incident overlaps the UTC day, else Maintenance when a window does, else Operational, and No data before the monitor's history starts (its first kept check, or its creation once older checks are removed, D-011).
- **Why:** The schema has no status column; these rules derive the status from rows that exist, without inventing data.
- **Rejected:** Counting an unconfirmed failed check as Down (false alarms, D-005).
- **Evidence:** src/web/status/model.ts, test/web/status-model.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-11-30

## D-026 · HTTP client behaviour of a check
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** A check sends `GET` with `User-Agent: CampusUptime/0.1` and follows 301/302/303/307/308 up to 5 hops; status code, keyword and certificate come from the last hop, and more hops fail with cause `unknown`. The whole body is read as UTF-8, with no size limit. The timeout (D-022) covers the whole request, redirects and body included.
- **Why:** `http://` targets such as cafewien.ro redirect to https; some sites refuse requests without a user agent; a keyword may sit anywhere in the page.
- **Rejected:** Reporting redirects as they come (a 301 would show as down with expected status 200); a 1 MB body cap (user chose the whole body); no user agent.
- **Evidence:** src/worker/http-client.ts, test/worker/http-client.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-045 · What a check roll-up holds, how the job fills it, and when raw checks go
- **Status:** approved
- **Date:** 2026-11-30
- **Rule:** Roll-up rows hold, per monitor and UTC hour (`check_rollups_hourly`) or UTC day (`check_rollups_daily`), scheduled checks only: `checks`, `failed`, `latency_count`, `latency_sum_ms`, `latency_max_ms`, `first_checked_at`; a mean is `latency_sum_ms / latency_count`, never stored. A job in the web process (at start and every hour) rolls the hours closed for at least 5 minutes, then the whole days from their hours, under the `rollup_state` row locked `FOR UPDATE`, moving `hourly_until` / `daily_until` in the same transaction; values are replaced, never added, so a re-run changes nothing. Raw checks are deleted only before min(now − 7 days, `daily_until`); hourly rows after 60 days; daily rows are kept. A reader of a month or of a monitor's history start reads the daily roll-ups before `daily_until` and the raw checks after it.
- **Why:** The user approved the plan on 2026-11-30: scheduled checks only (a confirmation repeats the other worker's failure, D-027; the report already counts only scheduled checks, D-041), daily rows kept (any closed month can be downloaded, D-041), hourly rows pruned at 60 days (D-011). A mean cannot be rebuilt from hourly means without their counts (Q-023).
- **Rejected:** Adding to the counters on each run (a second run would double them); marking each raw check as rolled (more writes on the busiest table); running the job in the workers (two of them, D-027); counting confirmations; deleting daily rows after 90 days (older reports would lose their latency); bars or uptime from check counts (D-030).
- **Evidence:** db/migrations/0012_check_rollups.sql, src/shared/rollup.ts, src/web/rollups/job.ts, src/web/rollups/store.ts, src/web/reports/store.ts, src/web/status/data.ts, test/shared/rollup.test.ts, test/web/rollup-job.test.ts, test/db/schema.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-11-30

## D-054 · One organization per student project
- **Status:** approved
- **Date:** 2026-12-03
- **Rule:** Each student project is its own organization: slug made from the project's name (lower case, no diacritics, hyphens), the project's name as the organization's name, public, with the escalation timeout of `student-projects`. Migration 0018 creates the 11 organizations, moves each monitor by url out of `student-projects` (its checks, incidents, alerts, maintenance and roll-ups follow through `monitor_id`), copies the alert contacts of `student-projects` to each new organization with their priority, and sets `student-projects` to `is_public = FALSE`; the organization stays for its monthly reports and sent alerts. A new student project is seeded into its own organization. A colleague's own contact is added with `npm run contact:add -- --org <slug>`. The seed tests of 0011, 0013, 0015 and 0017 find their monitors by url and expect the project's organization; only 0018 is tested for a second run.
- **Why:** The user asked on 2026-12-03 that each colleague gets only the alerts of their project; contacts are per organization (D-044), and each organization gets its page at `/status/<slug>` (D-046). Approved with the recommendations: keep `student-projects` not public, accept one repeated TLS warning per certificate already warned (D-050 keys warnings by contact).
- **Rejected:** Deleting `student-projects` (its monthly reports and sent alerts point to it); contacts per monitor (changes D-044 and the schema); copying the sent `tls_warnings` rows (at most one repeated warning per certificate); bumping `status_version` in the migration (migrations run before the web process starts with an empty cache, and the schema test expects the version to start at 0).
- **Evidence:** db/migrations/0018_student_projects_own_organizations.sql, test/db/schema.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-056 · Retired monitors
- **Status:** approved
- **Date:** 2026-12-03
- **Rule:** `monitors.retired_at DATETIME(3) NULL` marks a monitor taken out of monitoring. A retired monitor is not scheduled by the worker, is left out of `/status`, `/status/<slug>`, the API's monitor list and the badge (404), gets no incident alerts and no TLS warnings, and cannot get maintenance. Its checks, incidents, alerts and roll-ups stay. A monthly report lists it only for a month that starts before `retired_at`. `/admin/monitors` still lists it, labelled "Retras", without the maintenance menu. A monitor is retired only by a migration, which sets `retired_at = COALESCE(retired_at, UTC_TIMESTAMP(3))` (a second run changes nothing) and closes its open incident at `retired_at`, with no resolved alert. Migration 0020 adds the column; 0021 retires Arhivar by url and sets the organization `arhivar` to `is_public = FALSE`.
- **Why:** The user asked on 2026-12-03 to take Arhivar out of monitoring without losing its checks, incidents and roll-ups; the only way to stop a monitor was `DELETE`, which removes its history. Approved with the recommendation to close an open incident without a resolved alert.
- **Rejected:** Deleting the monitor (loses its history); only making its organization not public (the worker would keep checking it); a "Retrage" button in the admin (not asked, kept as a suggestion).
- **Evidence:** db/migrations/0020_monitor_retired_at.sql, db/migrations/0021_retire_arhivar.sql, test/db/schema.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03
