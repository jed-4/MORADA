-- READ-ONLY dry run for scripts/merge-duplicate-detail-columns.ts (Details + Labour tune-up §3).
-- Paste into the Neon SQL editor on PROD. It writes nothing.
--
-- 1) The custom Details columns that duplicate a built-in (RFI / RFQ / RFQ sent / RFQ date / Labour),
--    with how many Details rows hold a value in each, and how many of those the built-in is still empty for.

WITH defs AS (
  SELECT d.id, d.company_id, c.name AS company, d.label, d.type,
         upper(regexp_replace(regexp_replace(trim(d.label), '[?:.]+$', ''), '\s+', ' ', 'g')) AS k
    FROM detail_field_defs d
    LEFT JOIN companies c ON c.id = d.company_id
   WHERE d.is_active = true
), dup AS (
  SELECT *,
         CASE
           WHEN k IN ('RFI', 'RFI REQUIRED') THEN 'rfi_required'
           WHEN k IN ('RFQ', 'RFQ REQUIRED') THEN CASE WHEN type = 'date' THEN 'rfq_date' ELSE 'rfq_required' END
           WHEN k IN ('RFQ SENT', 'RFQ DATE', 'RFQ SENT DATE') THEN CASE WHEN type = 'checkbox' THEN 'rfq_required' ELSE 'rfq_date' END
           WHEN k IN ('LABOUR', 'LABOR', 'LABOUR REQUIRED') THEN 'labour_required'
         END AS built_in
    FROM defs
)
SELECT dup.company, dup.id AS column_id, dup.label, dup.type, dup.built_in,
       count(n.id) FILTER (WHERE coalesce(n.custom_fields ->> dup.id, '') NOT IN ('', 'false')) AS rows_with_value,
       count(n.id) FILTER (
         WHERE coalesce(n.custom_fields ->> dup.id, '') NOT IN ('', 'false')
           AND CASE dup.built_in
                 WHEN 'rfi_required' THEN n.rfi_required = false
                 WHEN 'rfq_required' THEN n.rfq_required = false
                 WHEN 'rfq_date' THEN n.rfq_date IS NULL
                 WHEN 'labour_required' THEN n.labour_required = false
               END
       ) AS built_in_still_empty
  FROM dup
  LEFT JOIN projects p ON p.company_id = dup.company_id
  LEFT JOIN estimates e ON e.project_id = p.id
  LEFT JOIN estimate_enotes n ON n.estimate_id = e.id AND n.custom_fields ? dup.id
 WHERE dup.built_in IS NOT NULL
 GROUP BY dup.company, dup.id, dup.label, dup.type, dup.built_in
 ORDER BY dup.company, dup.label;

-- 2) Every value, row by row (what the --apply run would look at). Uncomment to see it.
-- SELECT c.name AS company, p.name AS project, e.name AS estimate, e.version, n.group_name, n.category_name,
--        d.label, n.custom_fields ->> d.id AS custom_value,
--        n.rfi_required, n.rfq_required, n.rfq_date, n.labour_required
--   FROM detail_field_defs d
--   JOIN companies c ON c.id = d.company_id
--   JOIN projects p ON p.company_id = d.company_id
--   JOIN estimates e ON e.project_id = p.id
--   JOIN estimate_enotes n ON n.estimate_id = e.id AND n.custom_fields ? d.id
--  WHERE d.is_active = true
--    AND upper(regexp_replace(regexp_replace(trim(d.label), '[?:.]+$', ''), '\s+', ' ', 'g'))
--        IN ('RFI', 'RFI REQUIRED', 'RFQ', 'RFQ REQUIRED', 'RFQ SENT', 'RFQ DATE', 'RFQ SENT DATE', 'LABOUR', 'LABOR', 'LABOUR REQUIRED')
--    AND coalesce(n.custom_fields ->> d.id, '') NOT IN ('', 'false')
--  ORDER BY c.name, p.name, e.name, e.version, n.sort_order;
