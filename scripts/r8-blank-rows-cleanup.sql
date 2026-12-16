-- Estimates round 8 (D8): DELETES the empty "Item name…" rows.
--
-- 🚨 NOT RUN ANYWHERE. Run on prod only after Jed approves the counts from
--    scripts/r8-blank-rows-count.sql. Run on Replit-dev first.
--
-- What goes:
--   * Details items (estimate_enotes) whose name is blank / whitespace AND that
--     hold nothing: no notes, no ticks, no date, no status, no custom values,
--     no attachments. A blank row with anything in it is left alone (and
--     listed by the last SELECT so someone can look).
--   * Labour tasks whose description is blank / whitespace AND have no hours,
--    no custom values and aren't a sub-heading row.
--
-- A Details category that was ONLY a blank placeholder row keeps existing:
-- step 1 records it in estimate_detail_categories (needs 0181) before the row goes.
--
-- Wrapped in a transaction: check the RETURNING counts, then COMMIT (or ROLLBACK).

BEGIN;

-- 1. Keep categories that only had a placeholder (inferred Not required, as before).
INSERT INTO estimate_detail_categories (estimate_id, group_name, is_required)
SELECT DISTINCT n.estimate_id, n.group_name, false
FROM estimate_enotes n
WHERE btrim(coalesce(n.category_name, '')) = ''
  AND NOT EXISTS (
    SELECT 1 FROM estimate_enotes o
    WHERE o.estimate_id = n.estimate_id AND o.group_name = n.group_name
      AND btrim(coalesce(o.category_name, '')) <> ''
  )
ON CONFLICT (estimate_id, group_name) DO NOTHING;

-- 2. Empty Details rows.
DELETE FROM estimate_enotes n
WHERE btrim(coalesce(n.category_name, '')) = ''
  AND coalesce(btrim(n.brainstorm_notes), '') = ''
  AND coalesce(btrim(n.estimator_notes), '') = ''
  AND coalesce(btrim(n.revisit_reason), '') = ''
  AND n.rfq_date IS NULL
  AND n.status IS NULL
  AND coalesce(n.completed, false) = false
  AND coalesce(n.rfi_required, false) = false
  AND coalesce(n.rfq_required, false) = false
  AND coalesce(n.labour_required, false) = false
  AND coalesce(n.estimated, false) = false
  AND coalesce(n.take_off_review, false) = false
  AND coalesce(n.revisit, false) = false
  AND (n.custom_fields IS NULL OR n.custom_fields = '{}'::jsonb)
  AND NOT EXISTS (SELECT 1 FROM enote_attachments a WHERE a.enote_id = n.id)
RETURNING n.id, n.estimate_id, n.group_name;

-- 3. Empty Labour tasks.
DELETE FROM labour_estimate_tasks t
WHERE btrim(coalesce(t.description, '')) = ''
  AND btrim(coalesce(t.sub_heading, '')) = ''  -- sub-heading rows stay
  AND coalesce(t.num_men, 0) * coalesce(t.hours_per_man, 0) = 0
  AND (t.custom_fields IS NULL OR t.custom_fields = '{}'::jsonb)
RETURNING t.id, t.category_id;

-- 4. Blank rows that were kept because they hold something.
SELECT 'details kept' AS kind, n.id, n.estimate_id, n.group_name
FROM estimate_enotes n WHERE btrim(coalesce(n.category_name, '')) = ''
UNION ALL
SELECT 'labour kept', t.id, t.category_id, NULL
FROM labour_estimate_tasks t WHERE btrim(coalesce(t.description, '')) = '' AND btrim(coalesce(t.sub_heading, '')) = '';

-- COMMIT;   -- after checking the numbers above
-- ROLLBACK; -- otherwise
