-- 0181 — Estimates round 8: Required / Not required per category, on Details and Labour.
--
--  * estimate_detail_categories: one row per (estimate, Details category) once
--    someone sets its Required chip. No row = the category reads as it does
--    today (not required when none of its items is in the job). Details
--    categories are the enotes' group_name, so the row is keyed by that name.
--    Complete / Not complete is worked out from the Done ticks, not stored.
--  * labour_estimate_categories.is_required: Labour is shared across
--    revisions, so the flag lives on the labour category itself. Defaults to
--    true. (An old status of 'not_required' still reads as not required; no
--    existing row is changed.)
--
-- Safe to run twice. Additive only: nothing is dropped, deleted or rewritten.

CREATE TABLE IF NOT EXISTS estimate_detail_categories (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  estimate_id varchar NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
  group_name text NOT NULL,
  is_required boolean NOT NULL DEFAULT true,
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS estimate_detail_categories_uq
  ON estimate_detail_categories (estimate_id, group_name);

ALTER TABLE labour_estimate_categories ADD COLUMN IF NOT EXISTS is_required boolean NOT NULL DEFAULT true;
