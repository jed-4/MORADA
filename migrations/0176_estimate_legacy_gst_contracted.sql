-- Round 5 §20: 0174 froze the GST rule for estimates already Approved or
-- Contracted, matching the words 'approved' and 'contract' exactly. Some
-- older contracts are stored as 'contracted' (the app reads it as Contract),
-- so 0174 missed them and their totals followed the new rule — moving by a
-- cent. Flag them the same way. Round 3's own approve/contract writes the
-- canonical words, so every 'contracted' row predates round 3.
-- Data only, additive, safe to re-run, any order after 0174.
UPDATE estimates
   SET legacy_gst = true
 WHERE lower(trim(status)) = 'contracted'
   AND legacy_gst = false;
