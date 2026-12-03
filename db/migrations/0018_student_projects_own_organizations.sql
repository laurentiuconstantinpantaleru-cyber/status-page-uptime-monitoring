-- Each student project gets its own organization (D-054), so each owner gets only the alerts of
-- their project (D-044) and has a page at /status/<slug> (D-046). The slug comes from the project's
-- name (lower case, no diacritics, hyphens); the organization is named after the project.
-- A monitor moves by url from student-projects to its organization; its checks, incidents,
-- incident updates, alerts, maintenance and roll-ups are keyed by monitor_id and stay with it.
-- The alert contacts of student-projects are copied, with their priority, to every new organization.
-- student-projects stays (its monthly reports and sent alerts point to it) but is no longer public.
-- status_version is not bumped: migrations run before the web process starts, with an empty cache.
-- Safe to run twice: organizations by slug, monitors only while in student-projects, contacts by
-- (organization, channel, address).

CREATE TEMPORARY TABLE student_project_orgs (
  slug VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  url VARCHAR(2048) NOT NULL
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

INSERT INTO student_project_orgs (slug, name, url) VALUES
  ('peer-review', 'Peer review', 'https://peer-review-double-blind-pentru-proiecte.onrender.com/'),
  ('p23-sneaker-price-monitor', 'P23 Sneaker Price Monitor', 'https://pricemonitor-ma.onrender.com/catalog'),
  ('studride', 'StudRide', 'https://proiectweb1-production.up.railway.app/'),
  ('portal-practica-inginerie', 'Portal Practică Inginerie', 'https://internshipportalwebapp-production.up.railway.app/'),
  ('web2-lab-demo', 'web2-lab-demo', 'https://web2-lab-demo.onrender.com/'),
  ('evaluare-digitala', 'Evaluare Digitală', 'https://exam-platform-web-ip0s.onrender.com/'),
  ('unispace', 'UniSpace', 'https://unispace-ulbs.duckdns.org/'),
  ('app-camin', 'App Cămin', 'https://app-camin-rehearsal.vercel.app/'),
  ('arhivar', 'Arhivar', 'http://arhivar.swedencentral.cloudapp.azure.com/'),
  ('fidelizare-poiana-avrigului', 'Fidelizare Poiana Avrigului', 'https://fidelizare-poianaavrigului.duckdns.org/'),
  ('voluntrack', 'VolunTrack', 'https://voluntrack.dev/');

INSERT INTO organizations (slug, name, escalation_timeout_minutes, created_at, updated_at)
SELECT p.slug, p.name, COALESCE(s.escalation_timeout_minutes, 15), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)
FROM student_project_orgs p
LEFT JOIN organizations s ON s.slug = 'student-projects'
ON DUPLICATE KEY UPDATE slug = organizations.slug;

UPDATE monitors m
JOIN organizations s ON s.id = m.organization_id AND s.slug = 'student-projects'
JOIN student_project_orgs p ON p.url = m.url
JOIN organizations o ON o.slug = p.slug
SET m.organization_id = o.id, m.updated_at = UTC_TIMESTAMP(3);

INSERT INTO alert_contacts (organization_id, name, channel, address, priority, created_at)
SELECT o.id, c.name, c.channel, c.address, c.priority, c.created_at
FROM alert_contacts c
JOIN organizations s ON s.id = c.organization_id AND s.slug = 'student-projects'
JOIN student_project_orgs p
JOIN organizations o ON o.slug = p.slug
WHERE NOT EXISTS (
  SELECT 1 FROM alert_contacts e
  WHERE e.organization_id = o.id AND e.channel = c.channel AND e.address = c.address
);

UPDATE organizations SET is_public = FALSE, updated_at = UTC_TIMESTAMP(3) WHERE slug = 'student-projects';

DROP TEMPORARY TABLE student_project_orgs;
