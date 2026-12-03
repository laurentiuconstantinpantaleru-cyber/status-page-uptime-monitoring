# Admin panel decisions

## D-037 · The monitors dashboard and its actions
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** `GET /admin/monitors` (DS-p26-admin-monitors) lists the monitors of the user's organization, or every organization grouped by name for a global admin, each with its status (D-023), interval and last check. Any signed-in user can start quick maintenance for 15, 30 or 60 minutes (`POST /admin/monitors/:id/maintenance`, D-012, D-031). An org admin or global admin can delete a monitor after a confirmation page (`GET` then `POST /admin/monitors/:id/delete`); the delete bumps `status_version`. Add and Edit are shown to org admins and global admins as disabled "în curând" buttons (texts from `src/shared/text.ts`, D-055); members do not see Add, Edit or Delete.
- **Why:** The user approved the plan on 2026-11-26 and confirmed the mock with a confirmation page instead of its `<dialog>`, which would need script that D-024 does not allow.
- **Rejected:** A `<dialog>` opened by script (D-024); building Add and Edit now (not requested).
- **Evidence:** src/web/admin/monitors.ts, src/web/views/admin/monitors.html, test/web/admin-monitors.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03

## D-038 · Writing incident updates
- **Status:** approved
- **Date:** 2026-11-26
- **Rule:** `GET /admin/incidents` (DS-p26-admin-incidents) lists the open incidents and the ones resolved in the 90 × 24 h before now, of the user's organization (all for a global admin), each with its updates and a form. Any signed-in user may post an update (`POST /admin/incidents/:id/updates`) with a stage (`investigating`, `identified`, `monitoring`, `resolved`) and a text of 1–2000 characters after trimming. A `resolved` update is text only: incidents still resolve on their own (D-006). The insert and the `status_version` bump run in one transaction (D-033), with the author's id. Updates are never edited or deleted.
- **Why:** The user approved the plan on 2026-11-26; the resolved ones of the last 90 days are the ones the status page still shows (D-032).
- **Rejected:** Closing an incident from a `resolved` update (would fight the worker's M=2 rule); editing and deleting updates (not requested).
- **Evidence:** src/web/admin/incidents.ts, test/web/admin-incidents.test.ts
- **Source:** user · confidence high

## D-051 · Scheduled maintenance page
- **Status:** approved
- **Date:** 2026-12-03
- **Rule:** `GET /admin/maintenance` (DS-p26-admin-maintenance) lists, per monitor of the user's organization (every organization for a global admin), the windows that have not ended and the recurring rules that have not been ended. An org admin or global admin (D-052) posts a one-off window (`POST /admin/maintenance/windows`: monitor, start and end date and time) or a daily or weekly rule (`POST /admin/maintenance/schedules`: monitor, frequency, weekdays, start time, duration in hours and minutes, first day), all in Romania time (D-053). The server checks: the monitor is in the user's scope (else 404), the end comes after the start, a window or rule lasts at least 1 hour and less than 24 hours, a weekly rule has a weekday, the time exists in Romania. A scheduled window is deleted only before it starts (`POST /admin/maintenance/windows/:id/delete`, else 409); a quick or started window stays. A rule is ended, never deleted (`POST /admin/maintenance/schedules/:id/end`, D-031). Every write bumps `status_version`. Forms post and redirect with 303 (PATTERN-011) and are protected by the Origin check (D-040).
- **Why:** The user approved the plan and the mock on 2026-12-03, with the recommendations: 1 h to under 24 h for both kinds, deletion only before a window starts, End rule for rules.
- **Rejected:** Deleting a started window or a rule (would rewrite past uptime and monthly reports, D-031); 24 h exactly (needs a migration of the daily CHECK and a change to D-031); one form switched by script (D-024).
- **Evidence:** src/web/admin/routes.ts, src/web/admin/maintenance.ts, src/web/admin/store.ts, src/web/maintenance/store.ts (`deleteUpcomingWindow`), src/web/views/admin/maintenance.html, test/web/admin-maintenance.test.ts, test/web/access-matrix.test.ts, test/db/schema.test.ts
- **Source:** user · confidence high
- **Confirmed:** 2026-12-03
