# Incident Decisions

## D-006 · Incident lifecycle thresholds: N=2 confirmed failures to open, M=2 successes to close
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** An incident is opened only after N=2 consecutive check failures confirmed by a secondary worker. An active incident is automatically marked resolved only after M=2 consecutive successful checks.
- **Why:** Balances rapid outage detection with resilience against transient network blips and flapping services; validated by colleague survey results.
- **Rejected:** Immediate alert on 1 failure (noisy/false positives); 1 success to close (premature resolution of unstable services).
- **Evidence:** docs/survey-results.md:7, docs/survey-results.md:12
- **Source:** user · confidence high
- **Confirmed:** 2026-11-19

## D-007 · Alert escalation timeout and operator acknowledgment
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** Outage alerts are dispatched immediately to primary Telegram/email contacts. If not acknowledged within a configurable duration (default 15 minutes, configurable per organization up to 1 hour), escalation notifies the secondary contact. Acknowledgment is performed via a signed token link or in the admin UI.
- **Why:** Prevents unattended prolonged downtime without creating spam loops; satisfies diverse preferences observed in the user survey.
- **Rejected:** Unconditional continuous alert spamming; non-configurable single timeout.
- **Evidence:** docs/survey-results.md:9, docs/survey-results.md:13
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-012 · Quick maintenance mode button (15/30/60 min) in addition to scheduled calendar windows
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** In addition to calendar-scheduled recurring maintenance windows, the admin UI provides a one-click quick maintenance button per monitor with preset durations (15, 30, or 60 minutes) that suppresses alerts and excludes the interval from downtime calculations.
- **Why:** Directly requested in the survey to support quick application deployments without creating complex calendar events.
- **Rejected:** Requiring full calendar entry setup for routine short deploys.
- **Evidence:** docs/survey-results.md:16
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-013 · Alert payload structure: HTTP code, error cause, and time since last successful check
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** Incident alert notifications (Email and Telegram) must contain: target name/URL, returned HTTP code (or connection/TLS error), root cause description, time elapsed since the last successful probe, and a secure one-click acknowledgment link.
- **Why:** Provides operators immediate diagnostic context without forcing them to log into the dashboard; supported unanimously in the colleague survey.
- **Rejected:** Bare "service down" notification without diagnostics.
- **Evidence:** docs/survey-results.md:13
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-014 · Human-authored incident timeline updates with standardized lifecycle stages
- **Status:** approved
- **Date:** 2026-11-19
- **Rule:** Active and past incidents displayed on the public status page include human-written operator updates progressing through standard lifecycle stages: Investigating, Identified, Monitoring, and Resolved.
- **Why:** Increases public trust and transparent communication during downtime events; favored by 3 of 4 survey respondents.
- **Rejected:** Fully automated binary up/down incident messages without human status notes.
- **Evidence:** docs/survey-results.md:14
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-028 · Checks keep running during maintenance; no incident opens
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** During a maintenance window checks keep running and are stored. No incident opens; an open incident can still resolve. An incident opens after 2 consecutive scheduled failures, each confirmed `down` by the other worker (an `up` or missing confirmation breaks the run); it starts at the first failure, takes cause and HTTP code from the latest confirmation, and resolves at the first of 2 consecutive successful scheduled checks (D-006).
- **Why:** The response time chart keeps its data through maintenance, and downtime inside the window is excluded from uptime anyway (D-012).
- **Rejected:** Pausing checks during maintenance (gaps in the charts).
- **Evidence:** src/shared/incidents.ts, test/shared/incidents.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-11-30

## D-030 · Uptime ratio from incidents and maintenance
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** Uptime over a period [from, to) is (measured − maintenance − downtime) / (measured − maintenance), where measured runs from the later of `from` and the monitor's history start (D-023) to the earlier of `to` and now. Downtime is the union of incidents (an open one until now) minus the union of maintenance windows; check counts never enter it. Months are UTC calendar months; "30 days" is the 30 × 24 h before now. No measured time left after maintenance, or no history: no value, shown as "—". Shown truncated to 2 decimals (99.996 % → 99.99 %), never rounded up to 100.00 %, with a decimal comma on screen (99,99%, D-055).
- **Why:** docs/brief.md:24 asks for uptime from incidents, across month boundaries and with partial maintenance overlap; the history start, the all-maintenance case and the rounding were answered by the user on 2026-11-26.
- **Rejected:** Counting checks (a 1-minute and a 60-minute monitor would not be comparable); counting the days before a monitor existed as available; 100 % for a period that was all maintenance; rounding to the nearest (99.996 % would show 100.00 % despite downtime).
- **Evidence:** src/shared/uptime.ts, test/shared/uptime.test.ts, src/shared/text.ts (`docs.sections`, uptime)
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-031 · Recurring maintenance rules and the quick button's extension
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** A recurring maintenance window is a per-monitor rule in `maintenance_schedules`: daily, or weekly on one or more chosen weekdays; a start time in UTC and a duration in minutes, under 24 h for daily and under 7 days for weekly; windows start on a chosen first day at the earliest. The rule is expanded into windows when read, never stored as generated rows. Ending a rule sets `ended_at`: no window starts after it, one in progress ends there, and past windows stay in uptime history. The quick button pressed while maintenance is in force extends that maintenance (with any window that follows on without a gap) by the chosen 15, 30 or 60 minutes. Creating or ending any window or rule bumps `status_version` (D-020).
- **Why:** D-012 asks for recurring calendar windows; the user answered Q-009 on 2026-11-26 (daily and weekly, UTC, several weekdays, a chosen first day, extension on a second press). Expanding at read time needs no job and keeps a rule's edits from leaving stale rows.
- **Rejected:** Generating rows in `maintenance_windows` from a job (a new job; stale rows after an edit); a full RRULE field or a recurrence library (daily and weekly do not need one); deleting a rule (would rewrite past uptime and monthly reports, D-019).
- **Evidence:** src/shared/maintenance.ts, src/db/maintenance.ts, src/web/maintenance/store.ts, db/migrations/0006_maintenance_schedules.sql, test/shared/maintenance.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-032 · Incidents and uptime on the public status page
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** Each component shows two uptime numbers from `uptime()` (D-030): over the 90 × 24 h and the 30 × 24 h before now, "—" without history; the page loads incidents and maintenance over those 90 × 24 h. Each open incident shows as an announcement card with its updates newest first, the newest stage in its eyebrow; with no update yet it says "Nicio actualizare încă." and shows no stage and no generated text (D-014). Incidents have no written title: the title is the monitor's name and a phrase for the cause the incident opened with (e.g. "Bookings API nu a răspuns la timp"). The words come from `src/shared/text.ts` (D-055). Past incidents: resolved ones of the last 90 days, grouped by the UTC day they started, newest first (Q-013).
- **Why:** The user approved the plan's recommendations on 2026-11-26: both periods on the card, a title without a migration, no automated message standing in for a human update.
- **Rejected:** A `title` column on `incidents` (a migration and an admin field nobody writes yet); a stock "We are looking into it." update (D-014 rejects automated messages); only the 90-day number (the request asks for 30 too).
- **Evidence:** src/web/status/model.ts (`monitorUptime`, `pastIncidents`), src/web/status/render.ts, src/web/views/status.html, test/web/status-page.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-033 · Writing an incident update bumps the status version
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** The admin panel (after Q-008) inserts an incident update into `incident_updates` and runs `UPDATE status_version SET version = version + 1 WHERE id = 1` in the same transaction, so the update shows on the public status page within 30 seconds (Q-007). No other code writes `incident_updates`.
- **Why:** The user answered Q-021 on 2026-11-26. The status page is cached until `status_version` changes (D-020), so an update written without a bump would show only after the next bump or UTC midnight.
- **Rejected:** Leaving incident updates out of the version bump (the cached page would hide a human update for hours).
- **Evidence:** src/worker/store.ts (`bumpStatusVersion`), src/web/maintenance/store.ts, src/web/status/cache.ts, test/web/status-page.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-11-26

## D-044 · The alert dispatcher: who gets which alert, once, and how they acknowledge it
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** A dispatcher in the web process runs at start and every 30 seconds; the workers are unchanged. For an open incident it sends the opened alert at once to the organization's `primary` contacts. When nobody acknowledged the incident within `escalation_timeout_minutes` (D-007) after its first opened alert went out, it sends the escalated alert to the `secondary` contacts; with no opened alert sent there is nothing to escalate. When the incident is resolved, everyone who got an opened or escalated alert gets one resolved alert. An incident that opened and resolved between two runs sends nothing. Each (incident, kind, contact) is a row in `incident_alerts` claimed by one UPDATE (PATTERN-013): sent once, a failed send retried at the next run (Telegram's `retry_after` honoured through `next_try_at`), a claim older than 10 minutes taken as a crashed send. `last_error` and the logs keep only the error's code, reply code and command, never an address, chat id or token. Email goes through SMTP (Q-004), Telegram through `sendMessage` (C-002); a channel without settings (`SMTP_URL`/`MAIL_FROM`, `TELEGRAM_BOT_TOKEN`) waits and its contacts get the alert once it is set. Alerts are plain Romanian text from `src/shared/text.ts` (D-055) with the D-013 fields, subjects tagged `[CĂZUT]`, `[ESCALADAT]` and `[REZOLVAT]`; each opened or escalated alert carries its own acknowledge link `PUBLIC_URL/ack/<token>`, a random token of which only the SHA-256 is stored (`incident_ack_tokens`); without `PUBLIC_URL` the alert says to acknowledge in the admin panel. Contacts come from `npm run contact:add` (a Telegram address is the numeric chat id).
- **Why:** The user approved the plan on 2026-11-26 with its recommendations: contacts from the command line, acknowledgment through a page with a POST button and on the incidents page, TLS warnings in a separate plan, a 30-second run. One token per message lets a retry or an escalation carry a working link while no token is stored in clear.
- **Rejected:** The dispatcher in the workers (two of them would split the alerts); an outbox written by the workers (changes `recordCheck`'s transaction for nothing); a Telegram SDK (one HTTP call); one row per (incident, kind) for every contact (a retry after a partial failure would send the others twice); acknowledging on GET (mail scanners open links).
- **Evidence:** src/shared/alerts.ts, src/web/alerts/dispatcher.ts, src/web/alerts/store.ts, src/web/alerts/telegram.ts, db/migrations/0010_alerts.sql, test/web/alerts.test.ts, test/shared/alerts.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-046 · A public status page per organization
- **Status:** approved
- **Date:** 2026-11-30
- **Rule:** Each public organization has its page at `GET /status/:slug`: its monitors only, its name in the header (DS-p26-public-status), cached per slug and invalidated by `status_version` (D-020). `GET /status` stays the page of every public organization. An organization with `is_public = FALSE` has no public page (404) and is left out of `/status`; the admin pages still show it. An unknown, internal or malformed slug gets a plain 404 and no cache entry.
- **Why:** docs/brief.md:14 asks for a public status page per organization, and the test organization "Uptime test" showed on the public page. The user approved the plan on 2026-11-30, with `/status` kept as the page of every organization.
- **Rejected:** Turning `/status` into a list of links or a redirect (the combined page keeps working); a list of internal slugs in the configuration (one more option to keep in step on the server); hiding by organization name (not unique).
- **Evidence:** src/web/app.ts, src/web/status/data.ts, src/web/status/render.ts, db/migrations/0014_public_organizations.sql, test/web/status-page.test.ts, test/db/schema.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-11-30

## D-047 · The public response time chart and the slow-component announcement
- **Status:** approved
- **Date:** 2026-11-30
- **Rule:** The chart on DS-p26-public-status shows one monitor at a time, from the page's monitors that have data. 24 hours: mean and slowest latency per UTC hour of the scheduled checks with an answer, from raw checks. 30 days: mean and slowest per UTC day, from the daily roll-ups before `daily_until` and raw checks after it (D-045). The values travel as JSON in the cached page and a small script draws the chart (D-024); without script a table shows the first monitor's 24 hours. An hour or day with checks but no answer is marked "Fără răspuns" (the chart's words come with its JSON from `src/shared/text.ts`, D-055); one without checks breaks the line. The page also renders again at the start of every hour. A slow component (D-023) gets an announcement with its last check's time and latency, never a "since".
- **Why:** The user answered Q-012 and approved the signal board mock and this plan on 2026-11-30; the roll-ups keep sum, count and maximum, so no median or 95th percentile; the time a component became slow is not stored.
- **Rejected:** A JSON endpoint for the chart (one more route and request per visitor); server-rendered SVG for every monitor and period (N × 2 charts in each page); median and 95th percentile (not in the roll-ups); "slow since" (not in the data).
- **Evidence:** src/web/status/data.ts, src/web/status/model.ts, src/web/status/render.ts, src/web/views/status.html, src/web/public/status-chart.js, test/web/status-page.test.ts, test/web/status-model.test.ts, test/db/schema.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-050 · TLS expiry warnings: thresholds, recipients, once per certificate
- **Status:** approved
- **Date:** 2026-12-03
- **Rule:** The alert dispatcher (web process, every 30 seconds, D-044) also sends TLS expiry warnings; the workers are unchanged. For each monitor with `check_tls`, it reads the `tls_expires_at` of the monitor's latest check that had one and counts whole days left, rounded down (`tlsDaysRemaining`, as the check does). At 30 days or fewer the 30-day warning is due, at 7 or fewer the 7-day one; only the most urgent threshold is sent, so a certificate first seen with 5 days left gets the 7-day warning alone. An expired certificate gets none (its check fails and an incident opens). Warnings go to the organization's `primary` contacts by email and Telegram, also during maintenance. One row per (monitor, `tls_expires_at`, threshold, contact) in `tls_warnings`, claimed by one UPDATE (PATTERN-013): once per threshold and certificate, also after a restart; a failed send is retried as for incident alerts (D-044), and a channel without settings waits. A certificate is known by its expiry date, so a renewed one starts the thresholds again. Plain Romanian text from `src/shared/text.ts` (D-055): subject `[TLS] Certificatul pentru <monitor> expiră în N zile` ("de zile" from 20 on), then the same sentence, `Expiră:` in Romania time (D-049), the URL and the organization.
- **Why:** D-010 asked for the two warnings and D-044 left them to their own plan. The user approved the plan on 2026-12-03 with its recommendations: primary contacts only, English text, only the most urgent threshold, sent during maintenance (an expiry is not downtime).
- **Rejected:** Sending from the workers (D-044; two workers would double them); `tls_warned_30/7` columns on `monitors` (no record per contact, so a partial failure resends to the others); reusing `incident_alerts` (its incident is required); the secondary contacts at 7 days (not asked); a certificate fingerprint (not stored, and needs a worker change).
- **Evidence:** src/shared/tls-warning.ts, src/web/alerts/tls.ts, src/web/alerts/store.ts (`mysqlTlsWarningStore`), src/web/alerts/dispatcher.ts (`startAlerts`), src/worker/check.ts (`tlsDaysRemaining`), db/migrations/0016_tls_warnings.sql, test/web/tls-warnings.test.ts, test/shared/tls-warning.test.ts, test/db/schema.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03
