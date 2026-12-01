-- Site diary entries saved by phones up to 1.4.0 (22) hold the local wall clock
-- as if it were UTC, so 2:30 pm in Sydney shows as 1:30 am the next day.
-- This moves them to the real moment, using each company's timezone.
--
-- Which rows: not midnight UTC (the web's date-only entries) and whole seconds
-- (real moments carry milliseconds; corrected ones end in .001). Corrected rows
-- therefore never match again: safe to run twice, before or after publishing.
-- A match is only moved if the corrected time isn't after the row was created
-- (five minutes' grace for a phone's clock).
--
-- 1. PREVIEW. Read-only. Check "now_shows" is wrong and "will_show" is right.
SELECT e.id, p.name AS project, e.title, e.created_by_name, tz.tz,
       to_char((e.entry_date_time AT TIME ZONE 'UTC') AT TIME ZONE tz.tz, 'Dy DD Mon YYYY HH24:MI') AS now_shows,
       to_char(e.entry_date_time, 'Dy DD Mon YYYY HH24:MI') AS will_show,
       to_char((e.created_at AT TIME ZONE 'UTC') AT TIME ZONE tz.tz, 'Dy DD Mon YYYY HH24:MI') AS saved_at,
       ((e.entry_date_time AT TIME ZONE tz.tz) AT TIME ZONE 'UTC') <= e.created_at + interval '5 minutes' AS will_be_moved
FROM site_diary_entries e
JOIN projects p ON p.id = e.project_id
CROSS JOIN LATERAL (
  SELECT COALESCE((
    SELECT n.name FROM system_configuration c JOIN pg_timezone_names n ON n.name = c.timezone
    WHERE c.company_id = p.company_id OR c.company_id IS NULL
    ORDER BY c.company_id IS NULL, c.created_at LIMIT 1), 'Australia/Sydney') AS tz
) tz
WHERE e.entry_date_time <> date_trunc('day', e.entry_date_time)
  AND e.entry_date_time = date_trunc('second', e.entry_date_time)
ORDER BY e.created_at DESC;

-- 2. THE FIX. Only after a backup and with Jed's approval.
-- BEGIN;
-- UPDATE site_diary_entries e
-- SET entry_date_time = ((e.entry_date_time AT TIME ZONE t.tz) AT TIME ZONE 'UTC') + interval '1 millisecond'
-- FROM (
--   SELECT p.id AS project_id, COALESCE((
--     SELECT n.name FROM system_configuration c JOIN pg_timezone_names n ON n.name = c.timezone
--     WHERE c.company_id = p.company_id OR c.company_id IS NULL
--     ORDER BY c.company_id IS NULL, c.created_at LIMIT 1), 'Australia/Sydney') AS tz
--   FROM projects p
-- ) t
-- WHERE t.project_id = e.project_id
--   AND e.entry_date_time <> date_trunc('day', e.entry_date_time)
--   AND e.entry_date_time = date_trunc('second', e.entry_date_time)
--   AND ((e.entry_date_time AT TIME ZONE t.tz) AT TIME ZONE 'UTC') <= e.created_at + interval '5 minutes';
-- COMMIT;
