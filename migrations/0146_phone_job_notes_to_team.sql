-- 0146: job notes written on the phone become Team notes (data only, run once).
--
-- The phone saved EVERY note as "Just Me (Private)", job notes included, while
-- the server ignored that and showed them to the whole job. This release makes
-- private mean private, so without this the team would lose sight of every job
-- note a colleague wrote on the phone. Jed's decision, 2026-12-01: keep them
-- visible; new phone job notes start as Team; anyone can still choose Just Me.
--
-- Run BEFORE the server release that enforces private notes. Nobody sees
-- anything they can't see today. Personal notes (no project) are untouched.
--
-- Preview first:
--   SELECT count(*) FROM notes
--   WHERE type = 'note' AND visibility = 'private'
--     AND project_id IS NOT NULL AND scope = 'project';

UPDATE notes
SET visibility = 'team_only'
WHERE type = 'note'
  AND visibility = 'private'
  AND project_id IS NOT NULL
  AND scope = 'project';
