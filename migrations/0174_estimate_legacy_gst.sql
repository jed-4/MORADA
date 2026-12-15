-- Round 3 §4: GST is now worked out once on the Ex GST total for every
-- working estimate. Estimates already Approved or Contracted keep the rule
-- they were approved under, so their totals don't move by a cent.
-- Safe to re-run.
ALTER TABLE estimates ADD COLUMN IF NOT EXISTS legacy_gst boolean NOT NULL DEFAULT false;

UPDATE estimates
   SET legacy_gst = true
 WHERE lower(trim(status)) IN ('approved', 'contract')
   AND legacy_gst = false;
