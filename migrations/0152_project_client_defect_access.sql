-- Defects: per-project client access (DEFECTS-PLAN-2026-12-03, PR 3).
--
-- client_defect_access — how much of Defects a client login gets on this job:
--   'none'   (default) the Defects section is hidden from the client
--   'view'   defects set Visible to client; they can mark their own done
--   'report' view, and they can report new issues
--
-- The handover list keeps its own switch (share_handover_with_client).
--
-- Additive and idempotent: safe to run twice. Run after 0150. Apply to PROD
-- BEFORE deploying the code — the projects query selects this column.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_defect_access text NOT NULL DEFAULT 'none';

DO $$ BEGIN
  ALTER TABLE projects ADD CONSTRAINT projects_client_defect_access_check
    CHECK (client_defect_access IN ('none', 'view', 'report'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
