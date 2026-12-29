-- 0186 — Variations revamp: does approving move the schedule, and team notes.
--
--  * variations.updates_schedule: whether approving this variation pushes the
--    project end date out by its days changed. true = what already happens
--    today, so no existing variation behaves differently.
--  * variation_notes: internal notes on a variation. Their own table, so a
--    note is never part of the variation a client is sent.
--
-- Safe to run twice. Only adds a column and a table. Nothing is changed or
-- deleted.

ALTER TABLE variations ADD COLUMN IF NOT EXISTS updates_schedule boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS variation_notes (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  variation_id varchar NOT NULL REFERENCES variations(id) ON DELETE CASCADE,
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  author_id varchar REFERENCES users(id) ON DELETE SET NULL,
  body text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS variation_notes_variation_idx ON variation_notes (variation_id, created_at);
