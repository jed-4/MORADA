-- Defects: who FIXES it (DEFECTS-PLAN-2026-12-03, PR 1).
--
-- `responsible` = 'team' | 'trade' | 'client' (NULL = not decided yet).
-- 'trade' uses the existing assigned_contact_id; 'team' can name one of our
-- people in responsible_user_id. The owner (owner_user_id) stays the person
-- who checks and closes — the app now labels it "Checked by".
--
-- Additive and idempotent: safe to run twice. Apply to PROD BEFORE deploying
-- the code — every defect query selects these columns.

ALTER TABLE defects ADD COLUMN IF NOT EXISTS responsible text;
ALTER TABLE defects ADD COLUMN IF NOT EXISTS responsible_user_id varchar REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE defects ADD COLUMN IF NOT EXISTS responsible_user_name text;

-- Existing defects with a trade contact belong to that trade.
UPDATE defects SET responsible = 'trade'
 WHERE responsible IS NULL AND assigned_contact_id IS NOT NULL;
