-- 0148: where an approved selection is up to (not ordered, ordered, on site,
-- installed), kept apart from the approval. Rules: shared/selectionSignoff.ts.
--
-- Apply BEFORE deploying the code: every selections read selects these columns.
-- Safe to re-run, and run it once more straight after publishing: an order
-- raised by the old code in between still lands in "status".
-- Preview what it will move:
--   SELECT status, count(*) FROM selections
--   WHERE status IN ('ordered', 'received', 'completed') GROUP BY 1;

BEGIN;

ALTER TABLE "selections"
  ADD COLUMN IF NOT EXISTS "procurement_status" text NOT NULL DEFAULT 'not_ordered',
  ADD COLUMN IF NOT EXISTS "installed_at" timestamp;

INSERT INTO "selection_events" ("project_id", "selection_id", "type", "side", "via", "note")
SELECT "project_id", "id", 'migrated', 'system', 'migration', 'Status before: ' || "status"
FROM "selections" WHERE "status" IN ('ordered', 'received', 'completed');

UPDATE "selections" SET
  "procurement_status" = CASE "status"
    WHEN 'ordered' THEN 'ordered'
    WHEN 'received' THEN 'on_site'
    ELSE "procurement_status"
  END,
  "status" = 'approved'
WHERE "status" IN ('ordered', 'received', 'completed');

COMMIT;
