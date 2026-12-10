-- 0145: two sign-offs per selection, a permanent history, and statuses that
-- mean what they say. Rules: shared/selectionSignoff.ts.
--
-- Apply BEFORE deploying the code: every selections read selects these columns.
-- Run in one transaction. Preview what it will move first:
--   SELECT status, count(*) FROM selections GROUP BY 1;
--
-- The backfill runs ONCE, guarded by the selection_events table not existing
-- yet, so re-running this file can never re-open a later draft.

BEGIN;

ALTER TABLE "selections"
  ADD COLUMN IF NOT EXISTS "client_signed_option_id" varchar,
  ADD COLUMN IF NOT EXISTS "client_signed_at" timestamp,
  ADD COLUMN IF NOT EXISTS "client_signed_by" text,
  ADD COLUMN IF NOT EXISTS "team_signed_option_id" varchar,
  ADD COLUMN IF NOT EXISTS "team_signed_at" timestamp,
  ADD COLUMN IF NOT EXISTS "team_signed_by" text,
  ADD COLUMN IF NOT EXISTS "change_requested_at" timestamp,
  ADD COLUMN IF NOT EXISTS "change_requested_by" text,
  ADD COLUMN IF NOT EXISTS "change_request_reason" text;

DO $$
BEGIN
  IF to_regclass('public.selection_events') IS NOT NULL THEN
    RETURN;
  END IF;

  CREATE TABLE "selection_events" (
    "id" varchar PRIMARY KEY DEFAULT gen_random_uuid(),
    "project_id" varchar NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
    "selection_id" varchar NOT NULL,
    "type" text NOT NULL,
    "side" text NOT NULL,
    "via" text NOT NULL,
    "actor_id" varchar,
    "actor_name" text,
    "option_id" varchar,
    "option_name" text,
    "price_cents" integer,
    "note" text,
    "changes" jsonb,
    "created_at" timestamp NOT NULL DEFAULT now()
  );
  CREATE INDEX "selection_events_selection_id_idx"
    ON "selection_events" ("selection_id", "created_at");

  -- What each selection looked like before, so this can be traced or reversed.
  INSERT INTO "selection_events" ("project_id", "selection_id", "type", "side", "via", "note")
  SELECT "project_id", "id", 'migrated', 'system', 'migration', 'Status before: ' || "status"
  FROM "selections";

  -- Approved by the team. Keeps its approval; gets no invented client sign-off
  -- unless the client's own pick was this option.
  UPDATE "selections" s SET
    "team_signed_option_id" = o."id",
    "team_signed_at" = o."approved_at",
    "team_signed_by" = o."approved_by"
  FROM (
    SELECT DISTINCT ON ("selection_id") * FROM "selection_options"
    WHERE "approved_at" IS NOT NULL
    ORDER BY "selection_id", "is_selected_by_client" DESC, "approved_at" DESC
  ) o
  WHERE o."selection_id" = s."id";

  -- The client's own recorded pick, where it is still the live one.
  UPDATE "selections" s SET
    "client_signed_option_id" = c."option_id",
    "client_signed_at" = c."selected_at",
    "client_signed_by" = 'Client'
  FROM (
    SELECT DISTINCT ON ("selection_id") * FROM "client_selections"
    ORDER BY "selection_id", "selected_at" DESC
  ) c
  JOIN "selection_options" o ON o."id" = c."option_id" AND o."is_selected_by_client"
  WHERE c."selection_id" = s."id"
    AND (s."team_signed_option_id" IS NULL OR s."team_signed_option_id" = c."option_id");

  UPDATE "selections" s SET "status" = CASE
    WHEN s."status" IN ('ordered', 'received') THEN s."status"
    WHEN s."team_signed_option_id" IS NOT NULL THEN 'approved'
    -- Marked approved by hand with an option picked but never approved. With no
    -- option at all there is nothing that was approved, so it opens.
    WHEN s."status" IN ('approved', 'completed') AND EXISTS (
      SELECT 1 FROM "selection_options" o
      WHERE o."selection_id" = s."id" AND o."is_selected_by_client") THEN 'approved'
    WHEN s."client_signed_option_id" IS NOT NULL THEN 'pending_builder'
    WHEN EXISTS (SELECT 1 FROM "selection_options" o
                 WHERE o."selection_id" = s."id" AND o."is_selected_by_client") THEN 'pending_client'
    ELSE 'open'
  END;

  -- A pick made by the team is their sign-off; nobody's name was stored.
  UPDATE "selections" s SET "team_signed_option_id" = o."id"
  FROM "selection_options" o
  WHERE o."selection_id" = s."id" AND o."is_selected_by_client" AND s."team_signed_option_id" IS NULL
    AND s."status" IN ('pending_client', 'approved', 'ordered', 'received');

  -- At most one approved option, and only an approved option is locked.
  UPDATE "selection_options" o SET "approved_at" = NULL, "approved_by_id" = NULL, "approved_by" = NULL
  FROM "selections" s
  WHERE s."id" = o."selection_id" AND o."approved_at" IS NOT NULL
    AND o."id" IS DISTINCT FROM s."team_signed_option_id";
  UPDATE "selection_options" o SET "locked_at" = now()
  FROM "selections" s
  WHERE s."id" = o."selection_id" AND o."id" = s."team_signed_option_id" AND o."locked_at" IS NULL
    AND s."status" IN ('approved', 'ordered', 'received');
  UPDATE "selection_options" o SET "locked_at" = NULL
  FROM "selections" s
  WHERE s."id" = o."selection_id" AND o."locked_at" IS NOT NULL AND o."approved_at" IS NULL
    AND s."status" NOT IN ('approved', 'ordered', 'received');
END $$;

CREATE OR REPLACE FUNCTION selection_events_immutable() RETURNS trigger AS $fn$
BEGIN
  RAISE EXCEPTION 'selection_events is append-only';
END $fn$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "selection_events_no_update" ON "selection_events";
CREATE TRIGGER "selection_events_no_update" BEFORE UPDATE ON "selection_events"
  FOR EACH ROW EXECUTE FUNCTION selection_events_immutable();

COMMIT;
