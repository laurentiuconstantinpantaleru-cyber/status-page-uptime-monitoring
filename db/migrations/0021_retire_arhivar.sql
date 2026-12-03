-- Arhivar is taken out of monitoring on 2026-12-03, at the user's request (D-056). Its checks,
-- incidents, alerts and roll-ups stay. An incident still open is closed at the retirement; no
-- resolved alert follows, because the alert store skips retired monitors. The organization's page
-- goes too: arhivar has no other monitor.
-- status_version is not bumped: migrations run before the web process starts, with an empty cache.
-- Safe to run twice: retired_at keeps its first value, and only open incidents are closed.

UPDATE monitors
SET retired_at = COALESCE(retired_at, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3)
WHERE url = 'http://arhivar.swedencentral.cloudapp.azure.com/' AND retired_at IS NULL;

UPDATE incidents i
JOIN monitors m ON m.id = i.monitor_id
SET i.resolved_at = m.retired_at
WHERE m.url = 'http://arhivar.swedencentral.cloudapp.azure.com/' AND m.retired_at IS NOT NULL AND i.resolved_at IS NULL;

UPDATE organizations SET is_public = FALSE, updated_at = UTC_TIMESTAMP(3) WHERE slug = 'arhivar' AND is_public;
