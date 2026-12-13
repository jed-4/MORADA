-- 0166 — Note visibility levels: private / office / team / client.
--
-- Every note used to be "team_only", which the server read as "every staff
-- login in the company": a site worker could open BUDGET notes on their phone.
-- The new levels are enforced on the server (server/noteAccess.ts):
--
--   team_only    -> office   (the old default; Jed's call 2026-12-13: hide all
--                             existing notes from field staff until the office
--                             opens one up)
--   project_team -> team
--   everyone     -> team
--   private      -> private  (unchanged)
--
-- The server already reads the old words this way (shared/noteVisibility.ts),
-- so this can run before or after the deploy. It only tidies the stored values
-- and the default. Tasks share the table but ignore this column: untouched.
-- Safe to re-run.

UPDATE notes SET visibility = 'office'
WHERE type = 'note' AND (visibility = 'team_only' OR visibility IS NULL);

UPDATE notes SET visibility = 'team'
WHERE type = 'note' AND visibility IN ('project_team', 'everyone');

ALTER TABLE notes ALTER COLUMN visibility SET DEFAULT 'office';
