-- 0172 — Estimates revamp PR 4: persistent undo / redo history.
--
-- One row per recorded change to an estimate (cell edit, line add / delete,
-- group add / rename / delete, move, markup or allowance change), holding the
-- before / after payload needed to invert it. The server keeps the newest 50
-- per estimate and trims on insert. Rows sharing batch_id undo together.
--
-- Additive only: a new table, nothing existing changes. Safe to re-run.
-- Run on Mac dev, Replit dev and prod BEFORE publishing PR 4 — without it
-- every estimate edit still saves, but history can't be read or recorded.

CREATE TABLE IF NOT EXISTS estimate_history (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  seq serial NOT NULL,
  estimate_id varchar NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
  batch_id varchar NOT NULL,
  actor_id varchar,
  actor_name text,
  kind text NOT NULL,
  label text NOT NULL,
  payload jsonb NOT NULL,
  undone_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS estimate_history_estimate_seq_idx ON estimate_history (estimate_id, seq);
