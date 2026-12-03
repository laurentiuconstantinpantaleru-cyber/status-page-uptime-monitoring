# Decisions — status-page-uptime-monitoring

<!-- graffino-agentic:begin v1 -->
> Constraints the code must obey. Status: `approved` (obey) · `proposed` (do not
> build on it) · `superseded-by <ID>` (kept to explain old code).
> Adding or changing an entry needs the user's OK (AGENTS.md → The gate).
<!-- graffino-agentic:end -->

## Index
### [Admin](decisions/admin.md)
- D-037 · The monitors dashboard and its actions
- D-038 · Writing incident updates
- D-051 · Scheduled maintenance page

### [Api](decisions/api.md)
- D-025 · API keys: levels, storage, header, rate limit and public badge
- D-039 · What the API answers, how its limit counts, and the badge
- D-048 · The public header's links and the API docs page

### [Architecture](decisions/architecture.md)
- D-001 · Node.js + TypeScript with Fastify for web API, SSR status page, and workers
- D-024 · Server-rendered frontend with minimal vanilla JS for charts and the theme toggle
- D-020 · MySQL 8 with versioned migrations and in-memory cache for status page
- D-021 · Plain SQL migrations applied forward-only by an own runner
- D-004 · Vitest with injectable clock for simulated-time tests
- D-005 · Multi-worker check architecture with two-phase failure confirmation
- D-008 · Check workers co-located as separate processes on the same host
- D-015 · Worker degradation detection and fault suppression
- D-009 · Explicit out-of-scope architectural and functional boundaries
- D-027 · Scheduling and work split of check workers
- D-029 · Production on one VPS, deployed from CI after the tests
- D-053 · Times are shown and typed in Romania time; stored and calculated in UTC
- D-055 · Every text people read is Romanian, from one file

### [Auth](decisions/auth.md)
- D-034 · Passwords hashed with bcrypt; accounts created from the command line
- D-040 · Server-side sessions in MySQL; SameSite=Lax cookie and an Origin check on POST outside /api/
- D-036 · What a refused request gets

### [Incidents](decisions/incidents.md)
- D-006 · Incident lifecycle thresholds: N=2 confirmed failures to open, M=2 successes to close
- D-007 · Alert escalation timeout and operator acknowledgment
- D-012 · Quick maintenance mode button (15/30/60 min) in addition to scheduled calendar windows
- D-013 · Alert payload structure: HTTP code, error cause, and time since last successful check
- D-014 · Human-authored incident timeline updates with standardized lifecycle stages
- D-028 · Checks keep running during maintenance; no incident opens
- D-030 · Uptime ratio from incidents and maintenance
- D-031 · Recurring maintenance rules and the quick button's extension
- D-032 · Incidents and uptime on the public status page
- D-033 · Writing an incident update bumps the status version
- D-044 · The alert dispatcher: who gets which alert, once, and how they acknowledge it
- D-046 · A public status page per organization
- D-047 · The public response time chart and the slow-component announcement
- D-050 · TLS expiry warnings: thresholds, recipients, once per certificate

### [Monitoring](decisions/monitoring.md)
- D-016 · Default check interval of 5 minutes, range 1–60 minutes
- D-010 · TLS certificate expiration warnings at 30 days and 7 days reminder
- D-011 · Raw check retention for 7 days with hourly and daily roll-up compaction
- D-022 · Default check timeout of 30 seconds
- D-023 · Public status of a monitor and of each day
- D-026 · HTTP client behaviour of a check
- D-045 · What a check roll-up holds, how the job fills it, and when raw checks go
- D-054 · One organization per student project
- D-056 · Retired monitors

### [Reporting](decisions/reporting.md)
- D-019 · Monthly uptime report: schedule, recipients, format, and idempotency
- D-041 · How the monthly report is made, counted, sent and downloaded
- D-043 · Report PDFs stay off the status page's path; the latency query reads one index

### [Roles](decisions/roles.md)
- D-052 · Role permission matrix

---
