-- P21 Facturare, a student project from MONITORS.md whose owner gave consent on 2026-12-03 (Q-001).
-- On 2026-12-03 http:// answered 308 to https://, which answered 200 with a valid certificate, so the
-- https url is monitored, with TLS. 5-minute interval (D-016), 30 s timeout (D-022). The keyword
-- "Facturare" is the page title of the HTML the site served on 2026-12-03 (D-026).
-- Its own organization (D-054): slug from the name, public, the escalation timeout of
-- student-projects, and a copy of the alert contacts of student-projects with their priority.
-- Safe to run twice: the organization is keyed by its slug, the monitor by its url, a contact by
-- (organization, channel, address).

INSERT INTO organizations (slug, name, escalation_timeout_minutes, created_at, updated_at)
SELECT 'p21-facturare', 'P21 Facturare', COALESCE(s.escalation_timeout_minutes, 15), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)
FROM (SELECT 1) one
LEFT JOIN organizations s ON s.slug = 'student-projects'
ON DUPLICATE KEY UPDATE slug = organizations.slug;

INSERT INTO monitors
  (organization_id, name, url, interval_minutes, expected_status, timeout_ms, keyword, check_tls, created_at, updated_at)
SELECT o.id, 'P21 Facturare', 'https://p21-facturare.spaincentral.cloudapp.azure.com/', 5, 200, 30000, 'Facturare', TRUE,
       UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)
FROM organizations o
WHERE o.slug = 'p21-facturare'
  AND NOT EXISTS (
    SELECT 1 FROM monitors m WHERE m.url = 'https://p21-facturare.spaincentral.cloudapp.azure.com/'
  );

INSERT INTO alert_contacts (organization_id, name, channel, address, priority, created_at)
SELECT o.id, c.name, c.channel, c.address, c.priority, c.created_at
FROM alert_contacts c
JOIN organizations s ON s.id = c.organization_id AND s.slug = 'student-projects'
JOIN organizations o ON o.slug = 'p21-facturare'
WHERE NOT EXISTS (
  SELECT 1 FROM alert_contacts e
  WHERE e.organization_id = o.id AND e.channel = c.channel AND e.address = c.address
);
