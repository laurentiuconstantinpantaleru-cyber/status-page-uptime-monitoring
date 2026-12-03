# Monitoring questions

## Q-001 · Which 10 student project URLs and 2 local business URLs will be monitored?
- **Status:** investigating
- **Blocks:** Live monitoring deployment and verification of the 14-day pre-delivery requirement.
- **Who answers:** user
- **Proposed answer:** The 2 local businesses are confirmed: `https://hugthemug.ro/` and `http://cafewien.ro/` at 5-minute interval (confirmed by user 2026-11-25, see D-016). 6 of the 10 student projects are confirmed, all in the `student-projects` organization at 5 min, 30 s timeout, TLS: Peer review, P23 Sneaker Price Monitor and StudRide (reported by the user 2026-11-27, `db/migrations/0011_seed_student_projects.sql`), and Portal Practică Inginerie, web2-lab-demo and Evaluare Digitală (reported 2026-11-30, `db/migrations/0013_seed_more_student_projects.sql`). Each keyword was found in its served HTML; web2-lab-demo has none. UniSpace, App Cămin and Arhivar were reported on 2026-12-02 (`db/migrations/0015_seed_student_projects_unispace_camin_arhivar.sql`); Arhivar is `http://` and checked without TLS. Fidelizare Poiana Avrigului and VolunTrack were reported on 2026-12-03 (`db/migrations/0017_seed_student_projects_fidelizare_voluntrack.sql`), both https with TLS and a keyword from the page title. P21 Facturare was reported on 2026-12-03 (`db/migrations/0019_seed_student_project_p21_facturare.sql`), seeded into its own organization `p21-facturare`, at its https url with TLS (http:// redirects there) and the keyword "Facturare" from the page title. Arhivar was retired on 2026-12-03 at the user's request (D-056, `db/migrations/0021_retire_arhivar.sql`). That makes 11 student projects monitored, one more than the 10 asked (`MONITORS.md`). Since 2026-12-03 each one is its own organization (D-054, `db/migrations/0018_student_projects_own_organizations.sql`, and 0019 for P21 Facturare).

## Q-010 · What latency threshold do the seeded business monitors use?
- **Status:** open
- **Blocks:** Latency alerts for `hugthemug.ro` and `cafewien.ro`; their `latency_threshold_ms` is NULL until answered.
- **Who answers:** user

## Q-023 · What do the D-011 roll-ups keep, so the monthly report's mean latency survives the 7-day retention?
- **Status:** answered 2026-11-30
- **Blocks:** The raw-check retention and roll-up job (D-011). Until it exists every check is kept, so the report is right today; once checks older than 7 days are deleted, `loadMonth` (src/web/reports/store.ts) averages only the month's last 7 days, and a month downloaded later shows no slowest monitor (D-041).
- **Who answers:** user
- **Answer:** The hourly and daily roll-ups keep, per monitor, the sum, the count and the maximum of `latency_ms` of the scheduled checks that got a response, so a month's mean is the sum of sums over the sum of counts. `loadMonth` reads the daily roll-ups for the days before `daily_until` and the raw checks for the rest; month boundaries are day boundaries, so it needs no hourly rows.
- **Recorded as:** D-045

