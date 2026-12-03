# SUBMISSION — P26 · Status page + uptime monitoring

Stare la 30.11.2026, pe commit-ul `032fcac`. Toate dovezile de mai jos sunt fișiere, teste,
endpoint-uri sau commit-uri din acest repo; unde nu există dovadă, rândul spune asta.

## Linkuri

| Ce | Valoare |
|---|---|
| URL live | https://status.up-time.dev/status, live din 30.11.2026, ~17:55 (UTC+2), adică ~15:55 UTC. Rulează pe un server AWS EC2 cu `deploy/compose.prod.yml` (D-029), pus din CI în rularea `45903515895`, cu monitoarele reale care au acord (8 din 30.11.2026, vezi „Clienții reali”). |
| Repo | https://github.com/laurentiuconstantinpantaleru-cyber/status-page-uptime-monitoring |
| CI | `.github/workflows/ci.yml`; rularea `45903515895` pe `032fcac` (re-run după adăugarea secretelor mediului `production`): `lint-and-test`, `image`, `deploy-config` și `deploy` success |

## Conturi de test

**Conturile de test de pe live nu sunt încă listate aici.** Conturile se creează din linia de
comandă (D-034), cu parola citită din stdin, niciodată din argumente:

```bash
npm run user:create -- --email <email> --name "<nume>" --role member --org <slug>
npm run user:create -- --email <email> --name "<nume>" --role org_admin --org <slug>
npm run user:create -- --email <email> --name "<nume>" --role global_admin
```

Cheile API se creează la fel: `npm run apikey:create -- --org <slug> --name "<nume>" --level read|write` (cheia se afișează o singură dată). Contactele de alertă: `npm run contact:add -- --org <slug> --name "<nume>" --channel email|telegram --address <adresă sau chat id> --priority primary|secondary`. Parolele și cheile nu se scriu în repo.

## Cum rulez local

Cerințe: Node.js 22+, Docker.

```bash
npm install
cp .env.example .env            # completează MYSQL_* și DATABASE_URL (port 3307)
docker compose up -d            # MySQL 8.4 pe 127.0.0.1:3307
npm run build
npm run db:migrate              # aplică db/migrations/, inclusiv cele 2 monitoare cu acord
npm run user:create -- --email admin@example.test --name "Admin" --role global_admin
npm run start:web               # http://localhost:3000/status, /status/<slug>, /login, /admin, /api/v1, /docs
WORKER_NAME=worker-1 npm run start:worker
WORKER_NAME=worker-2 npm run start:worker
```

Rapoartele lunare și alertele pe email pleacă doar cu `SMTP_URL` și `MAIL_FROM` setate, alertele pe
Telegram doar cu `TELEGRAM_BOT_TOKEN`, iar linkurile de confirmare au nevoie de `PUBLIC_URL`
(`.env.example`). Fără ele, canalul respectiv așteaptă; rapoartele se pot descărca din `/admin/reports`.

## Comanda de teste

```bash
npm test                                   # 742 de teste; cele MySQL (74) sunt sărite fără bază
npm run lint                               # tsc --noEmit + ledger-lint.py
```

Cu testele MySQL (o bază de aruncat, cu numele terminat în `_test`):

```bash
docker run -d --rm --name uptime-schema-test -e MYSQL_ROOT_PASSWORD=change-me \
  -e MYSQL_DATABASE=uptime_test -p 127.0.0.1:3308:3306 mysql:8.4
TEST_DATABASE_URL=mysql://root:change-me@localhost:3308/uptime_test npm test   # 742 de teste
```

## Clienții reali

Detaliile sunt în `INTERVIEW.md`, `MONITORS.md` și `docs/survey-results.md`.

- **Firme locale (2/2, acord la telefon pe 25.11.2026):** Hug The Mug (`https://hugthemug.ro/`)
  și Cafe Wien Sibiu (`http://cafewien.ro/`). Ambele sunt în `db/migrations/0002_seed_local_businesses.sql`,
  la 5 minute.
- **Proprietari de aplicații (colegi):** un formular online cu 10 întrebări, 4 respondenți
  (`INTERVIEW.md`). Este un formular, nu 3 interviuri față în față.
- **Proiecte ale colegilor:** 11 monitorizate (`MONITORS.md`, „Student Projects (11/10
  Confirmed)”), în migrările `db/migrations/0011_seed_student_projects.sql`,
  `0013_seed_more_student_projects.sql`, `0015_seed_student_projects_unispace_camin_arhivar.sql`,
  `0017_seed_student_projects_fidelizare_voluntrack.sql` și
  `0019_seed_student_project_p21_facturare.sql` (P21 Facturare, acord pe 03.12.2026). Din 03.12.2026
  fiecare proiect e o organizație proprie, cu pagina `/status/<slug>` și doar alertele lui
  (`0018_student_projects_own_organizations.sql`, D-054). Arhivar e retras pe 03.12.2026: nu mai e
  verificat și nu mai apare pe pagina publică, dar istoricul lui rămâne (`0021_retire_arhivar.sql`,
  D-056; `MONITORS.md`, „Retrase”).

## Variabilele mele

| Variabilă | Valoare | Unde e decisă | Unde e în cod / starea |
|---|---|---|---|
| N (eșecuri confirmate până la incident) | 2 | D-006, `docs/agents/decisions/incidents.md:3` | `src/shared/incidents.ts:4` (`OPEN_AFTER = 2`); test `test/shared/incidents.test.ts:39` „uses N = 2 and M = 2” |
| M (succese până la închidere) | 2 | D-006, `docs/agents/decisions/incidents.md:3` | `src/shared/incidents.ts:6` (`CLOSE_AFTER = 2`); test `test/shared/incidents.test.ts:67` „resolves after 2 consecutive successes” |
| Avertizare TLS | 30 de zile (și 7) | D-010, `docs/agents/decisions/monitoring.md:13`; D-050 | **OK în cod** (pe live după următorul deploy): dispecerul de alerte trimite contactelor primary, pe email și Telegram, o avertizare la 30 de zile și una la 7, o singură dată pe prag și certificat (`src/shared/tls-warning.ts:23`, `src/web/alerts/tls.ts`); teste cu ceas simulat `test/web/tls-warnings.test.ts:95` (30 de zile), `:119` (7 zile), `:138` (nicio a doua alertă, nici după repornire), `:161` (certificat reînnoit) |
| Interval implicit | 5 minute (1–60) | D-016, `docs/agents/decisions/monitoring.md:3` | `db/migrations/0001_initial_schema.sql:35` (`DEFAULT 5`), `:46` (`CHECK 1–60`); API: `src/web/api/monitor-input.ts` (implicit 5) |
| Date brute | 7 zile, apoi roll-up orar (păstrat 60 de zile) / zilnic (păstrat) | D-011, D-045 (`docs/agents/decisions/monitoring.md`), Q-023 answered | `src/shared/rollup.ts` (`RAW_RETENTION_MS`, `HOURLY_RETENTION_MS`), `src/web/rollups/job.ts`, `db/migrations/0012_check_rollups.sql`; teste `test/shared/rollup.test.ts`, `test/web/rollup-job.test.ts`, `test/db/schema.test.ts` „check roll-ups and raw retention”: agregatele egale cu datele brute, a doua rulare nu schimbă nimic, nimic neagregat nu se șterge, raportul lunar dă aceeași latență după ștergere |
| Escaladare | al doilea contact după 15 min fără confirmare (configurabil până la 60, per organizație) | D-007, `docs/agents/decisions/incidents.md:13`; D-044 | `src/shared/alerts.ts:35` (`dueKinds`); test `test/web/alerts.test.ts:147` „escalates to the secondary contacts 15 minutes after the primary alert, once; acknowledged in time, it does not”; confirmarea: `test/web/ack.test.ts:33`; commit-uri `94ff6c9`, `c7a5114` |

## Self-check — Definition of Done (brief)

| # | Cerință | Stare | Dovadă |
|---|---|---|---|
| 1 | Minim 12 monitoare reale rulează pe live de minim 14 zile; status page-ul public e accesibil | **PARTIAL** | Live din **30.11.2026, ~17:55 (UTC+2)** pe https://status.up-time.dev/status (AWS EC2); cele 14 zile se împlinesc pe 14.12.2026. Pe live rulează 8 monitoare reale; cele 3 adăugate pe 02.12.2026 și cele 3 adăugate pe 03.12.2026 intră la următorul deploy, iar Arhivar (adăugat pe 02.12.2026) e retras pe 03.12.2026. `MONITORS.md`: 13 monitoare reale cu acord (2 firme locale și 11 proiecte ale colegilor; `db/migrations/0002_seed_local_businesses.sql`, `0011_seed_student_projects.sql`, `0013_seed_more_student_projects.sql`, `0015_seed_student_projects_unispace_camin_arhivar.sql`, `0017_seed_student_projects_fidelizare_voluntrack.sql`, `0019_seed_student_project_p21_facturare.sql`; Arhivar retras în `0021_retire_arhivar.sql`, D-056). Pagina publică: `GET /status` pentru toate organizațiile publice și `GET /status/<slug>` pentru una (D-046; `src/web/app.ts`, test `test/web/status-page.test.ts:114` „shows the 90- and 30-day uptime of each component…” și `GET /status/:slug (D-046)` în același fișier), commit `1d7b4ac` |
| 2 | Un incident real (sau provocat) detectat, alertat pe Telegram și închis automat | **OK** | Detectarea și închiderea automată: `test/worker/worker.test.ts:102` „opens an incident after 2 confirmed failures and resolves it after 2 successes”, commit `476f3a3`. Alertarea pe email și Telegram, o dată la deschidere și o dată la rezolvare: `test/web/alerts.test.ts:113`, `:131`, `:187`; cererea `sendMessage`: `test/web/telegram.test.ts:19`; commit `94ff6c9`. **Pe live, incident provocat:** monitorul „Incident drill” (organizația de test „Uptime test”, endpoint care răspunde HTTP 500) a fost detectat și alertat pe Telegram la 30.11.2026, 16:59 UTC (`[DOWN] Incident drill: Server errors (5xx)`), apoi închis automat pe 30.11.2026: în baza de pe live incidentul are `resolved_at` completat și alerta `resolved` trimisă, iar mesajul de rezolvare (`[RESOLVED] Incident drill is up again`) a venit pe Telegram. Alertele pe email nu sunt active pe live: SMTP (`SMTP_URL`, `MAIL_FROM`) nu e configurat |
| 3 | Calculul de uptime cu mentenanță și incidente peste granița lunii are minim 5 teste | **OK** | `test/shared/uptime.test.ts`: 12 teste `uptime`, între care `:30` „counts for November only the part of a crossing incident outside maintenance: (719 - 1) / 719”, `:37` (aceeași întâmplare pe octombrie), `:44`, `:55`, `:67` (mentenanță suprapusă), `:81` (fereastră recurentă peste miezul nopții), `:159` (30 de zile peste granița lunii). Cod: `src/shared/uptime.ts`, commit `40da385` |
| 4 | Scheduler-ul nu driftează și nu suprapune (test cu timp simulat) | **OK** | `test/worker/scheduler.test.ts:41` „runs a 1-minute monitor exactly 60 times in an hour”, `:51` „keeps every start on the grid when checks take 40 seconds”, `:61` „skips a slot while the previous check of the monitor still runs”, `:86` „runs 300 1-minute monitors 60 times each in an hour…”. `FakeClock` în `src/shared/clock.ts` (PATTERN-001), commit `476f3a3` |
| 5 | Colegii intervievați au cerut ceva ce ai implementat (DECISIONS.md) | **OK, cu o rezervă** | Formularul (4 respondenți, `docs/survey-results.md`), nu 3 interviuri: <br>• închidere după 2–3 succese (3 din 4) și deschidere după 2 eșecuri (2 din 4) → D-006 (`docs/agents/decisions/incidents.md:3`, dovada `docs/survey-results.md:7`, `:12`), test `test/worker/worker.test.ts:102`; <br>• statusuri scrise de om pe etape (3 din 4) → D-014 (`incidents.md:43`, `docs/survey-results.md:14`), `POST /admin/incidents/:id/updates`, test `test/web/admin-incidents.test.ts:98`, commit `d76523a`; <br>• buton rapid 15/30/60 min (2 din 4) → D-012 (`incidents.md:23`, `docs/survey-results.md:16`), `POST /admin/monitors/:id/maintenance`, test `test/web/admin-monitors.test.ts:110` |

Și Definition of Done din `AGENTS.md`:

| # | Cerință | Stare | Dovadă |
|---|---|---|---|
| 6 | `npm test` trece, inclusiv testele cu timp simulat | **OK** | CI run `45903515895` pe `032fcac`, job `lint-and-test` success (CI rulează și testele MySQL) |
| 7 | `ledger-lint.py` trece fără erori | **OK** | același job: `npm run lint` rulează `python3 docs/agents/tools/ledger-lint.py` |

## Ce nu am terminat și de ce

- **14 zile live.** Live-ul a pornit pe 30.11.2026, ~17:55 (UTC+2); cele 14 zile se împlinesc pe
  14.12.2026.
- **Alerte pe email (PARTIAL).** SMTP (`SMTP_URL`, `MAIL_FROM`) nu e configurat pe live, deci
  alertele pe email nu sunt active acolo; contactele de email își primesc alertele abia după ce
  SMTP e setat (D-044). Tot fără SMTP, rapoartele lunare nu pleacă pe email; se descarcă din
  `/admin/reports`.
- **Adăugare / editare de monitoare din dashboard.** Butoanele sunt dezactivate, „coming soon” (D-037);
  crearea merge prin API (`POST /api/v1/monitors`, C-004).
- **Mentenanță programată din interfață.** Regulile recurente și ferestrele unice sunt în store și
  testate (`src/web/maintenance/store.ts`, D-031), dar doar butonul rapid are rută.
- **Contacte de alertă și chei API din interfață.** Se creează doar din CLI (`npm run contact:add`,
  `npm run apikey:create`); revocarea unei chei se face direct în SQL (`api_keys.revoked_at`).

## Cum verifici twist-ul în 2 minute

```bash
npm install
npx vitest run test/shared/uptime.test.ts test/shared/incidents.test.ts \
  test/shared/worker-fault.test.ts test/worker/worker.test.ts test/worker/scheduler.test.ts
```

64 de teste, sub 2 secunde, fără bază de date și fără `sleep`: timpul vine din `FakeClock`.

1. **Uptime-ul din incidente, peste granița lunii, cu mentenanță parțială.** `test/shared/uptime.test.ts:30`
   este exact exemplul din brief: incident 31 oct 23:00 → 1 nov 02:00, mentenanță 1 nov 00:00 → 01:00.
   Noiembrie are 720 h, din care 1 h de mentenanță, deci 719 h numărate. Din incident, în noiembrie
   rămâne doar 01:00–02:00 în afara mentenanței, adică 1 h de downtime. Uptime = 718 / 719 = 99.86 %.
   Testul de la `:37` arată aceeași întâmplare pe octombrie: 743 / 744. Formula e în
   `src/shared/uptime.ts` (D-030).
2. **N eșecuri confirmate de al doilea worker, M succese.** `test/shared/incidents.test.ts:44`
   „opens after 2 consecutive failures confirmed by the other worker”, `:56` „does not open when a failure
   is not confirmed”, `:67`, `:73`. Cap-coadă, cu doi workeri: `test/worker/worker.test.ts:102`.
3. **Workerul picat, nu site-ul.** `test/shared/worker-fault.test.ts:29` „finds a worker degraded at exactly
   70 % of its checks failed”, `:71` „finds a worker healthy when the other worker also sees the sites down”.
   În worker: `test/worker/worker.test.ts:245` „opens no incident from the confirmations of a degraded
   worker”, `:257`. Regula: D-015, cod `src/shared/worker-fault.ts`, commit `1bfabb0`.
