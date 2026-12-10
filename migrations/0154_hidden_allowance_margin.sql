-- Hidden margin on allowances (feat/hidden-margin, shared/hiddenMargin.ts).
--
-- Adds the switches only. Every default reproduces today's behaviour exactly:
-- hide_allowance_margin is OFF on every estimate, so no proposal figure moves
-- until a builder turns it on. No backfill. Idempotent.
--
-- Apply to PROD and Replit-dev BEFORE deploying the code — the estimate,
-- item and group SELECTs name these columns.

ALTER TABLE estimates
  ADD COLUMN IF NOT EXISTS hide_allowance_margin boolean NOT NULL DEFAULT false;
ALTER TABLE estimates
  ADD COLUMN IF NOT EXISTS round_redistributed_groups boolean NOT NULL DEFAULT false;
ALTER TABLE estimate_items
  ADD COLUMN IF NOT EXISTS hide_margin boolean;
ALTER TABLE estimate_groups
  ADD COLUMN IF NOT EXISTS receives_margin boolean NOT NULL DEFAULT true;
