-- Defects: what the client can see (DEFECTS-PLAN-2026-12-03, PR 3).
--
-- client_visible   — the builder shows this defect in the client portal.
--                    Off by default. Forced on (can't be hidden) while the
--                    client raised it or the client is the one fixing it.
-- raised_by_client — reported by a client login from the portal.
--
-- The handover list keeps its own project switch; this doesn't change it.
--
-- Additive and idempotent: safe to run twice. Needs 0149 first (reads
-- `responsible`). Apply to PROD BEFORE deploying the code — every defect
-- query selects these columns.

ALTER TABLE defects ADD COLUMN IF NOT EXISTS client_visible boolean NOT NULL DEFAULT false;
ALTER TABLE defects ADD COLUMN IF NOT EXISTS raised_by_client boolean NOT NULL DEFAULT false;

-- Defects the client is fixing are theirs to see.
UPDATE defects SET client_visible = true
 WHERE client_visible = false AND responsible = 'client';
