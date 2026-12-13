-- 0169 — Meeting minutes: tidy legacy attendees and locations. DATA ONLY.
--
-- No schema change. Every statement is guarded, so running it twice changes
-- nothing the second time. updated_at is left alone on purpose: lists sort by
-- it, and a data tidy-up isn't an edit anyone made.
--
-- 1. Attendees typed as one string holding several people ("Tim, Josh",
--    "A; B", one per line, "A / B") become one entry per person. "&" and
--    "and" are NOT split: "Ben & Karlie Hennessy" is a couple, one entry.
--    Picked people (objects) are untouched. The app reads them the same way
--    (shared/minuteAttendees.ts normaliseAttendees), so this only makes the
--    stored data match what is already shown.
--
-- 2. ONE prod row has no separator to split on: "StuGibsonGreg&Virginia" on
--    "On-Site Consultation" (4 Beirnfels). It is corrected by id, and only if
--    the value is still exactly that. The split below is a reading of the
--    run-together text — CHECK IT BEFORE RUNNING; drop the statement if it is
--    wrong and fix the minute in the attendee picker instead.
--
-- 3. Locations: two prod minutes with an empty location are on-site
--    walk-throughs of their own job, per the calendar events they came from:
--      22907259… "22 Boanyo Site Walk-through"   — event location "22 Boanyo Ave"
--      e03b58d0… "22 Boanyo - Partial OC walkthrough with inspector"
--                — event "22 Boanyo - Partial OC Site Walkthrough" (no location
--                  field; a site inspection, so on site)
--    They get the On-site preset with the project's own address. Only while
--    the location is still empty and the project has an address.
--    "Contract Signing", "Variations Discussion" and "Design Meeting" have no
--    record of where they happened anywhere (no location, no calendar
--    location, no linked meeting) and stay blank.
--
-- On a database without these rows (dev, Replit-dev) 2 and 3 match nothing.

-- 1 ── split multi-name attendee strings ────────────────────────────────────
UPDATE minutes m
SET attendees = s.arr
FROM (
  SELECT m2.id, COALESCE(json_agg(q.v ORDER BY a.ord, q.so), '[]'::json) AS arr
  FROM minutes m2
  CROSS JOIN LATERAL json_array_elements(m2.attendees) WITH ORDINALITY AS a(e, ord)
  CROSS JOIN LATERAL (
    SELECT to_json(btrim(regexp_replace(t.p, '\s+', ' ', 'g'))) AS v, t.so
    FROM regexp_split_to_table(a.e #>> '{}', '\s*(?:[,;\n\r]|\s/\s)\s*') WITH ORDINALITY AS t(p, so)
    WHERE json_typeof(a.e) = 'string' AND btrim(t.p) <> ''
    UNION ALL
    SELECT a.e, 1 WHERE json_typeof(a.e) <> 'string'
  ) q
  WHERE json_typeof(m2.attendees) = 'array'
    AND EXISTS (
      SELECT 1 FROM json_array_elements(m2.attendees) AS x(v)
      WHERE json_typeof(x.v) = 'string' AND (x.v #>> '{}') ~ '[,;\n\r]|\s/\s'
    )
  GROUP BY m2.id
) s
WHERE m.id = s.id;

-- 2 ── the one run-together row (check the split first) ─────────────────────
UPDATE minutes
SET attendees = '["Stu Gibson", "Greg & Virginia"]'::json
WHERE id = 'c64de4f4-8f30-4f51-aea4-c9b1fd95033d'
  AND attendees::text = '["StuGibsonGreg&Virginia"]';

-- 3 ── on-site walk-throughs with no location ───────────────────────────────
UPDATE minutes m
SET location = 'On-site · ' || btrim(p.location)
FROM projects p
WHERE p.id = m.project_id
  AND m.id IN ('22907259-5a45-4d30-aec0-6bf03f2a457c', 'e03b58d0-4026-48df-87a5-efb783643a7a')
  AND COALESCE(btrim(m.location), '') = ''
  AND COALESCE(btrim(p.location), '') <> '';
