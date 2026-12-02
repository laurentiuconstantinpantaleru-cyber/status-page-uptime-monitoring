-- Three more student projects from MONITORS.md whose owners gave consent on 2026-12-02 (Q-001).
-- 5-minute interval (D-016), 30 s timeout (D-022). TLS is checked for the two https:// urls;
-- Arhivar is given as http:// and checked without TLS, like cafewien.ro, though it redirects to https.
-- Each keyword was found in the HTML the site served on 2026-12-02 after its redirects (D-026):
-- UniSpace answers on /login, Căminul Meu and Arhivă digitală are in the page titles.
-- Safe to run twice: the organization is keyed by its slug and a monitor by its url.

INSERT INTO organizations (slug, name, created_at, updated_at)
VALUES ('student-projects', 'Student projects', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
ON DUPLICATE KEY UPDATE slug = slug;

INSERT INTO monitors
  (organization_id, name, url, interval_minutes, expected_status, timeout_ms, keyword, check_tls, created_at, updated_at)
SELECT o.id, s.name, s.url, 5, 200, 30000, s.keyword, s.check_tls, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)
FROM organizations o
JOIN (
  SELECT 'UniSpace' AS name, 'https://unispace-ulbs.duckdns.org/' AS url, 'UniSpace' AS keyword, TRUE AS check_tls
  UNION ALL
  SELECT 'App Cămin', 'https://app-camin-rehearsal.vercel.app/', 'Căminul Meu', TRUE
  UNION ALL
  SELECT 'Arhivar', 'http://arhivar.swedencentral.cloudapp.azure.com/', 'Arhivă digitală', FALSE
) s
WHERE o.slug = 'student-projects'
  AND NOT EXISTS (SELECT 1 FROM monitors m WHERE m.organization_id = o.id AND m.url = s.url);
