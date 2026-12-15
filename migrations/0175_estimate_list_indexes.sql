-- 0175: indexes for the estimate lists (estimates round 3 §16).
--
-- Additive and idempotent: indexes only, no data touched, safe to re-run, any
-- order against the deploy. Plain CREATE INDEX so it runs in one transaction;
-- each build blocks writes to its table for well under a second at today's sizes.
--
-- All Estimates and its totals join estimates → projects and filter on the
-- company; without this every list read scans every project. The revisions of
-- one estimate (the Rev popover, revision switcher) are found by parent id.
--
-- The per-estimate indexes the estimate page needs (lines, groups, estimates
-- by project) are 0147's — check it is on the database too.

CREATE INDEX IF NOT EXISTS "projects_company_id_idx" ON "projects" ("company_id");
CREATE INDEX IF NOT EXISTS "estimates_parent_estimate_id_idx" ON "estimates" ("parent_estimate_id");
