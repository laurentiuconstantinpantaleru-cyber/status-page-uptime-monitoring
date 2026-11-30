-- Public status pages per organization (D-046): an organization with is_public = FALSE has no
-- page at /status/:slug and is left out of /status; the admin pages still show it.
-- Every organization stays public; marking the live test organization waits for its slug (Q-024).

ALTER TABLE organizations
  ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT TRUE AFTER name;
