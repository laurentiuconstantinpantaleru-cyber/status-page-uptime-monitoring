-- Two more student projects from MONITORS.md whose owners gave consent on 2026-12-03 (Q-001).
-- 5-minute interval (D-016), 30 s timeout (D-022), TLS checked for both https:// urls.
-- Both answered 200 without a redirect on 2026-12-03, so the given urls are monitored as they are.
-- Each keyword was found in the page title of the HTML the site served on 2026-12-03 (D-026).
-- Safe to run twice: the organization is keyed by its slug and a monitor by its url.

INSERT INTO organizations (slug, name, created_at, updated_at)
VALUES ('student-projects', 'Student projects', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
ON DUPLICATE KEY UPDATE slug = slug;

INSERT INTO monitors
  (organization_id, name, url, interval_minutes, expected_status, timeout_ms, keyword, check_tls, created_at, updated_at)
SELECT o.id, s.name, s.url, 5, 200, 30000, s.keyword, s.check_tls, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)
FROM organizations o
JOIN (
  SELECT 'Fidelizare Poiana Avrigului' AS name, 'https://fidelizare-poianaavrigului.duckdns.org/' AS url,
         'Poiana Avrigului' AS keyword, TRUE AS check_tls
  UNION ALL
  SELECT 'VolunTrack', 'https://voluntrack.dev/', 'VolunTrack', TRUE
) s
WHERE o.slug = 'student-projects'
  AND NOT EXISTS (SELECT 1 FROM monitors m WHERE m.organization_id = o.id AND m.url = s.url);
