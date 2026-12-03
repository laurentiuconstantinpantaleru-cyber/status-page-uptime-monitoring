# MONITORS — Monitor targets

Live monitoring targets for the project: 13 monitors (11 student projects + 2 local companies). Minimum 12 monitors required (10 student projects + 2 local companies), monitored for at least 14 days before delivery.

## Local Companies (2/2 Confirmed)



| # | Proprietar | URL | Acord | Ce verific | Interval |
|---|---|---|---|---|---|
| 1 | Hug The Mug | https://hugthemug.ro/ | 25.11.2026, telefon | HTTP 200, timp de răspuns, expirare TLS | 5 min |
| 2 | Cafe Wien Sibiu | http://cafewien.ro/ | 25.11.2026, telefon | HTTP 200, timp de răspuns | 5 min |


## Student Projects (11/10 Confirmed)

Each project is its own organization with its page at `/status/<slug>` (D-054): peer-review, p23-sneaker-price-monitor, studride, portal-practica-inginerie, web2-lab-demo, evaluare-digitala, unispace, app-camin, fidelizare-poiana-avrigului, voluntrack, p21-facturare.

| # | Project Name / Colleague | URL | Interval | Check Types | Agreement Date |
|---|---|---|---|---|---|
| 1 | Peer review | https://peer-review-double-blind-pentru-proiecte.onrender.com/ | 5 min | HTTP 200, TLS, keyword "Peer review", timeout 30 s | Agreed (reported 2026-11-27) |
| 2 | P23 Sneaker Price Monitor | https://pricemonitor-ma.onrender.com/catalog | 5 min | HTTP 200, TLS, keyword "PriceMonitor", timeout 30 s | Agreed (reported 2026-11-27) |
| 3 | StudRide | https://proiectweb1-production.up.railway.app/ | 5 min | HTTP 200, TLS, keyword "StudRide", timeout 30 s | Agreed (reported 2026-11-27) |
| 4 | Portal Practică Inginerie | https://internshipportalwebapp-production.up.railway.app/ | 5 min | HTTP 200, TLS, keyword "Portal Practică", timeout 30 s | Agreed (reported 2026-11-30) |
| 5 | web2-lab-demo | https://web2-lab-demo.onrender.com/ | 5 min | HTTP 200, TLS, no keyword, timeout 30 s | Agreed (reported 2026-11-30) |
| 6 | Evaluare Digitală | https://exam-platform-web-ip0s.onrender.com/ | 5 min | HTTP 200, TLS, keyword "Evaluare Digitală", timeout 30 s | Agreed (reported 2026-11-30) |
| 7 | UniSpace | https://unispace-ulbs.duckdns.org/ | 5 min | HTTP 200 (after the redirect to /login), TLS, keyword "UniSpace", timeout 30 s | Agreed (reported 2026-12-02) |
| 8 | App Cămin | https://app-camin-rehearsal.vercel.app/ | 5 min | HTTP 200, TLS, keyword "Căminul Meu", timeout 30 s | Agreed (reported 2026-12-02) |
| 9 | Fidelizare Poiana Avrigului | https://fidelizare-poianaavrigului.duckdns.org/ | 5 min | HTTP 200, TLS, keyword "Poiana Avrigului", timeout 30 s | Agreed (reported 2026-12-03) |
| 10 | VolunTrack | https://voluntrack.dev/ | 5 min | HTTP 200, TLS, keyword "VolunTrack", timeout 30 s | Agreed (reported 2026-12-03) |
| 11 | P21 Facturare | https://p21-facturare.spaincentral.cloudapp.azure.com/ | 5 min | HTTP 200 (http:// redirects here), TLS, keyword "Facturare", timeout 30 s | Agreed (reported 2026-12-03) |

## Retrase

Retired monitors are no longer checked, alerted or shown on the public page; their checks, incidents and roll-ups stay (D-056).

| Project Name / Colleague | URL | Retired | Was checked | Agreement Date |
|---|---|---|---|---|
| Arhivar | http://arhivar.swedencentral.cloudapp.azure.com/ | 2026-12-03 (`db/migrations/0021_retire_arhivar.sql`); its organization `arhivar` is no longer public | HTTP 200 (the site redirects to https), no TLS check, keyword "Arhivă digitală", timeout 30 s, 5 min | Agreed (reported 2026-12-02) |
