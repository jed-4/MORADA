-- Take-off measurements belong to an estimate (feat/takeoff-per-estimate).
--
-- Until now a measurement belonged to the JOB, so every estimate and every
-- revision on that job priced its lines from the same rows. Deleting or
-- re-measuring one for "Stage 1" moved "Stage 2" and Rev A with it.
--
-- After this, takeoff_measurements.estimate_id says whose it is. Plans, pages,
-- scales, categories and markups stay at job level: the drawings are shared,
-- the quantities are not.
--
-- Backfill — every estimate keeps seeing exactly the take-off it sees today:
--   * Each measurement goes to every estimate that is the LATEST revision of its
--     family on that job (those are the ones that follow the plan today), plus
--     any other estimate (a superseded revision) whose lines use it.
--   * The estimate whose lines use it most keeps the original row; every other
--     one gets its own copy, and that estimate's lines (quantity formula,
--     assembly inputs, and the estimate_item_takeoff_refs index) are re-pointed
--     at the copy. Line quantities and prices are not touched.
--   * A job with no estimates keeps estimate_id NULL; the take-off page shows
--     those as "Not on an estimate" and can move them onto one.
--
-- Idempotent: only rows with estimate_id IS NULL are considered, so a second
-- run changes nothing. Apply to PROD and Replit-dev BEFORE deploying the code —
-- the take-off routes filter on this column.
--
-- Three statements. The backfill is ONE DO block so it runs as one statement
-- (and one transaction) through any client, including the Neon HTTP driver.

ALTER TABLE takeoff_measurements
  ADD COLUMN IF NOT EXISTS estimate_id varchar REFERENCES estimates(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS takeoff_measurements_estimate_idx
  ON takeoff_measurements (estimate_id);

DO $$
DECLARE
  c record;
BEGIN
  DROP TABLE IF EXISTS _to_use, _to_latest, _to_target, _to_owner, _to_copy;

  -- 1. Which estimates' lines use each unassigned measurement, and how many.
  --    The ref index plus the formulas themselves, in case the index missed one.
  CREATE TEMP TABLE _to_use AS
  SELECT x.measurement_id, x.estimate_id, count(DISTINCT x.item_id) AS lines
  FROM (
    SELECT r.measurement_id, i.estimate_id, i.id AS item_id
    FROM estimate_item_takeoff_refs r
    JOIN estimate_items i ON i.id = r.estimate_item_id
    UNION
    SELECT (regexp_matches(
              coalesce(i.quantity_formula, '') || ' ' || coalesce(i.assembly_inputs::text, ''),
              '\{takeoff:([0-9a-zA-Z_-]+)\}', 'g'))[1],
           i.estimate_id, i.id
    FROM estimate_items i
    WHERE i.quantity_formula LIKE '%{takeoff:%' OR i.assembly_inputs::text LIKE '%{takeoff:%'
  ) x
  JOIN takeoff_measurements m ON m.id = x.measurement_id AND m.estimate_id IS NULL
  JOIN estimates e ON e.id = x.estimate_id AND e.project_id = m.project_id
  GROUP BY x.measurement_id, x.estimate_id;

  -- 2. The latest revision of each estimate family.
  CREATE TEMP TABLE _to_latest AS
  SELECT DISTINCT ON (coalesce(e.parent_estimate_id, e.id))
         e.id AS estimate_id, e.project_id
  FROM estimates e
  ORDER BY coalesce(e.parent_estimate_id, e.id), e.version DESC, e.created_at DESC;

  -- 3. Every estimate each unassigned measurement goes to.
  CREATE TEMP TABLE _to_target AS
  SELECT t.measurement_id, t.estimate_id,
         coalesce(u.lines, 0) AS lines,
         (l.estimate_id IS NOT NULL) AS is_latest,
         e.created_at
  FROM (
    SELECT measurement_id, estimate_id FROM _to_use
    UNION
    SELECT m.id, l2.estimate_id
    FROM takeoff_measurements m
    JOIN _to_latest l2 ON l2.project_id = m.project_id
    WHERE m.estimate_id IS NULL
  ) t
  JOIN estimates e ON e.id = t.estimate_id
  LEFT JOIN _to_use u ON u.measurement_id = t.measurement_id AND u.estimate_id = t.estimate_id
  LEFT JOIN _to_latest l ON l.estimate_id = t.estimate_id;

  -- 4. The estimate that keeps the original row: most lines, then a latest
  --    revision, then the newest.
  CREATE TEMP TABLE _to_owner AS
  SELECT DISTINCT ON (measurement_id) measurement_id, estimate_id
  FROM _to_target
  ORDER BY measurement_id, lines DESC, is_latest DESC, created_at DESC;

  -- 5. A copy for every other estimate.
  CREATE TEMP TABLE _to_copy AS
  SELECT t.measurement_id AS old_id, t.estimate_id, gen_random_uuid()::varchar AS new_id
  FROM _to_target t
  WHERE NOT EXISTS (
    SELECT 1 FROM _to_owner o
    WHERE o.measurement_id = t.measurement_id AND o.estimate_id = t.estimate_id
  );

  INSERT INTO takeoff_measurements (
    id, plan_id, page_id, project_id, company_id, category_id, name,
    measurement_type, color, geometry, quantity, unit, height_mm, multiplier,
    waste_percent, fill_pattern, line_type, line_size, is_visible, "order",
    created_at, updated_at, estimate_id
  )
  SELECT c2.new_id, m.plan_id, m.page_id, m.project_id, m.company_id, m.category_id, m.name,
         m.measurement_type, m.color, m.geometry, m.quantity, m.unit, m.height_mm, m.multiplier,
         m.waste_percent, m.fill_pattern, m.line_type, m.line_size, m.is_visible, m."order",
         m.created_at, now(), c2.estimate_id
  FROM _to_copy c2
  JOIN takeoff_measurements m ON m.id = c2.old_id;

  UPDATE takeoff_measurements m
  SET estimate_id = o.estimate_id
  FROM _to_owner o
  WHERE m.id = o.measurement_id AND m.estimate_id IS NULL;

  -- 6. Re-point each estimate's lines at its own copy. Quantities and prices
  --    are left exactly as they are: the copy measures the same.
  FOR c IN
    SELECT c3.* FROM _to_copy c3
    WHERE EXISTS (SELECT 1 FROM _to_use u WHERE u.measurement_id = c3.old_id AND u.estimate_id = c3.estimate_id)
  LOOP
    UPDATE estimate_items
    SET quantity_formula = replace(quantity_formula, '{takeoff:' || c.old_id || '}', '{takeoff:' || c.new_id || '}'),
        assembly_inputs = replace(assembly_inputs::text, '{takeoff:' || c.old_id || '}', '{takeoff:' || c.new_id || '}')::jsonb
    WHERE estimate_id = c.estimate_id
      AND (quantity_formula LIKE '%{takeoff:' || c.old_id || '}%'
           OR assembly_inputs::text LIKE '%{takeoff:' || c.old_id || '}%');

    UPDATE estimate_item_takeoff_refs r
    SET measurement_id = c.new_id
    FROM estimate_items i
    WHERE i.id = r.estimate_item_id
      AND i.estimate_id = c.estimate_id
      AND r.measurement_id = c.old_id;
  END LOOP;

  DROP TABLE IF EXISTS _to_use, _to_latest, _to_target, _to_owner, _to_copy;
END $$;
