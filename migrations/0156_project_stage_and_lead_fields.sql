-- Construction stage + lead fields on projects (feat/active-projects-leads).
--
-- construction_stage: the KEY of an option in the company's
--   "project.construction_stage" Field Settings list (Deposit, Base/Slab,
--   Frame, Lock-up, Fixing, PC, Handover by default — seeded at server start).
--   Storing the key means renaming a stage never breaks a job. NULL = "No stage".
--   Only meaningful for Construction-phase jobs; the Active Projects board puts
--   Pre-construction jobs in their own column whatever this says.
--
-- Lead fields (only meaningful while the job is a lead):
--   lead_source          free text, e.g. Website, Referral, Instagram
--   lead_last_contact_at when someone last spoke to the client
--   lead_outcome         'won' | 'lost' | NULL (still open)
--   lead_lost_reason     free text, set when lead_outcome = 'lost'
--
-- No backfill: every existing job starts blank. Columns only, nullable,
-- idempotent. Apply to PROD and Replit-dev BEFORE deploying the code — Drizzle
-- selects every projects column, so the app breaks without them.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS construction_stage text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS lead_source text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS lead_last_contact_at timestamp;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS lead_outcome text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS lead_lost_reason text;
