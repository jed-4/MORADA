-- READ-ONLY dry run for scripts/merge-duplicate-detail-columns.ts (Details tune-up §3, round 7 C3).
-- Paste into the SQL console on PROD. It writes nothing.
-- Runs before or after 0178/0179: the newer columns are read through to_jsonb().
--
-- 1) Every custom Details column that duplicates a built-in (Required / RFI / RFQ / RFQ sent /
--    RFQ date / Labour / Estimate): how many Details rows hold a value in it, and how many of
--    those the built-in is still empty for (those are the only ones --apply would copy).

WITH defs AS (
  SELECT d.id, d.company_id, c.name AS company, d.label, d.type,
         upper(regexp_replace(regexp_replace(trim(d.label), '[?:.]+$', ''), '\s+', ' ', 'g')) AS k
    FROM detail_field_defs d
    LEFT JOIN companies c ON c.id = d.company_id
   WHERE d.is_active = true
     AND (to_jsonb(d) ->> 'builtin_key') IS NULL
), dup AS (
  SELECT *,
         CASE
           WHEN k IN ('REQUIRED', 'REQ') THEN 'required'
           WHEN k IN ('RFI', 'RFI REQUIRED') THEN 'rfi_required'
           WHEN k IN ('RFQ', 'RFQ REQUIRED') THEN CASE WHEN type = 'date' THEN 'rfq_date' ELSE 'rfq_required' END
           WHEN k IN ('RFQ SENT', 'RFQ DATE', 'RFQ SENT DATE') THEN CASE WHEN type = 'checkbox' THEN 'rfq_required' ELSE 'rfq_date' END
           WHEN k IN ('LABOUR', 'LABOR', 'LABOUR REQUIRED') THEN 'labour_required'
           WHEN k IN ('ESTIMATE', 'ESTIMATED') THEN 'estimated'
         END AS built_in
    FROM defs
)
SELECT dup.company, dup.id AS column_id, dup.label, dup.type, dup.built_in,
       count(n.id) FILTER (WHERE coalesce(n.custom_fields ->> dup.id, '') NOT IN ('', 'false')) AS rows_with_value,
       count(n.id) FILTER (
         WHERE coalesce(n.custom_fields ->> dup.id, '') NOT IN ('', 'false')
           AND CASE dup.built_in
                 WHEN 'required' THEN n.required IS NULL
                 WHEN 'rfi_required' THEN n.rfi_required = false
                 WHEN 'rfq_required' THEN n.rfq_required = false
                 WHEN 'rfq_date' THEN n.rfq_date IS NULL
                 WHEN 'labour_required' THEN n.labour_required = false
                 WHEN 'estimated' THEN coalesce((to_jsonb(n) ->> 'estimated')::boolean, false) = false
               END
       ) AS built_in_still_empty
  FROM dup
  LEFT JOIN projects p ON p.company_id = dup.company_id
  LEFT JOIN estimates e ON e.project_id = p.id
  LEFT JOIN estimate_enotes n ON n.estimate_id = e.id AND n.custom_fields ? dup.id
 WHERE dup.built_in IS NOT NULL
 GROUP BY dup.company, dup.id, dup.label, dup.type, dup.built_in
 ORDER BY dup.company, dup.label;

-- 2) Every value, row by row, with the enote id (what --apply would look at). Uncomment to see it.
-- SELECT c.name AS company, p.name AS project, e.name AS estimate, e.version, n.id AS enote_id,
--        n.group_name, n.category_name, d.id AS column_id, d.label, n.custom_fields ->> d.id AS custom_value,
--        n.required, n.rfi_required, n.rfq_required, n.rfq_date, n.labour_required, to_jsonb(n) ->> 'estimated' AS estimated
--   FROM detail_field_defs d
--   JOIN companies c ON c.id = d.company_id
--   JOIN projects p ON p.company_id = d.company_id
--   JOIN estimates e ON e.project_id = p.id
--   JOIN estimate_enotes n ON n.estimate_id = e.id AND n.custom_fields ? d.id
--  WHERE d.is_active = true
--    AND (to_jsonb(d) ->> 'builtin_key') IS NULL
--    AND upper(regexp_replace(regexp_replace(trim(d.label), '[?:.]+$', ''), '\s+', ' ', 'g'))
--        IN ('REQUIRED', 'REQ', 'RFI', 'RFI REQUIRED', 'RFQ', 'RFQ REQUIRED', 'RFQ SENT', 'RFQ DATE', 'RFQ SENT DATE',
--            'LABOUR', 'LABOR', 'LABOUR REQUIRED', 'ESTIMATE', 'ESTIMATED')
--    AND coalesce(n.custom_fields ->> d.id, '') NOT IN ('', 'false')
--  ORDER BY c.name, p.name, e.name, e.version, n.sort_order;
