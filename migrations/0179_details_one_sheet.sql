-- 0179 — Estimates round 7: Details becomes one sheet with company-defined bands.
--
--  * detail_field_groups: the bands ("Sweeping review", "Estimating",
--    "Take-off review") a company arranges its Details columns under.
--  * detail_field_defs now holds EVERY column, built-ins included: a built-in
--    row carries builtin_key ("required", "rfi", ...) so data and logic keep
--    their internal key whatever the company calls the column.
--  * group_id / width / hidden: the company layout.
--  * enote_template_sets.layout: a template can carry its own layout.
--  * estimates.details_template_set_id: the template an estimate's Details
--    came from (so it can use that template's layout).
--  * enote_templates.custom_fields already exists (0178 era); nothing to do.
--  * labour_estimate_tasks.custom_fields + company_ui_layouts: Labour's
--    renamable columns, status labels and a few custom columns.
--
-- Safe to run twice. Additive only: nothing is dropped or deleted.

CREATE TABLE IF NOT EXISTS detail_field_groups (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS detail_field_groups_company_idx ON detail_field_groups (company_id, sort_order);

ALTER TABLE detail_field_defs ADD COLUMN IF NOT EXISTS builtin_key text;
ALTER TABLE detail_field_defs ADD COLUMN IF NOT EXISTS group_id varchar REFERENCES detail_field_groups(id) ON DELETE SET NULL;
ALTER TABLE detail_field_defs ADD COLUMN IF NOT EXISTS width integer;
ALTER TABLE detail_field_defs ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS detail_field_defs_builtin_uq
  ON detail_field_defs (company_id, builtin_key) WHERE builtin_key IS NOT NULL;

ALTER TABLE enote_template_sets ADD COLUMN IF NOT EXISTS layout jsonb;
ALTER TABLE estimates ADD COLUMN IF NOT EXISTS details_template_set_id varchar
  REFERENCES enote_template_sets(id) ON DELETE SET NULL;

ALTER TABLE labour_estimate_tasks ADD COLUMN IF NOT EXISTS custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS company_ui_layouts (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  layout_key text NOT NULL,
  layout jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS company_ui_layouts_key_uq ON company_ui_layouts (company_id, layout_key);

-- ── Seed the three default bands for every company that has none ────────────
INSERT INTO detail_field_groups (company_id, name, sort_order)
SELECT c.id, g.name, g.sort_order
FROM companies c
CROSS JOIN (VALUES ('Sweeping review', 0), ('Estimating', 1), ('Take-off review', 2)) AS g(name, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM detail_field_groups x WHERE x.company_id = c.id);

-- ── Seed the built-in columns (skips any a company already has) ─────────────
INSERT INTO detail_field_defs (company_id, label, type, display_order, builtin_key, group_id, hidden)
SELECT c.id, b.label, b.type, b.ord, b.key,
       (SELECT g.id FROM detail_field_groups g
         WHERE g.company_id = c.id AND g.name = b.band AND g.is_active
         ORDER BY g.sort_order LIMIT 1),
       b.hidden
FROM companies c
CROSS JOIN (VALUES
  ('item',           'Item',             'title',    0,  NULL,               false),
  ('required',       'Required',         'checkbox', 10, 'Sweeping review',  false),
  ('brainstorm',     'Brainstorm notes', 'longtext', 11, 'Sweeping review',  false),
  ('rfi',            'RFI',              'checkbox', 12, 'Sweeping review',  false),
  ('rfq',            'RFQ',              'checkbox', 13, 'Sweeping review',  false),
  ('rfqDate',        'RFQ date',         'date',     14, 'Sweeping review',  false),
  ('labour',         'Labour',           'checkbox', 15, 'Sweeping review',  false),
  ('estimated',      'Estimate',         'checkbox', 20, 'Estimating',       false),
  ('estimatorNotes', 'Estimator notes',  'longtext', 21, 'Estimating',       false),
  ('takeOffReview',  'Take-off review',  'checkbox', 30, 'Take-off review',  false),
  ('revisit',        'Revisit',          'checkbox', 31, 'Take-off review',  false),
  ('revisitReason',  'Reason',           'longtext', 32, 'Take-off review',  false),
  ('status',         'Status',           'status',   40, NULL,               true),
  ('done',           'Done',             'checkbox', 99, NULL,               false)
) AS b(key, label, type, ord, band, hidden)
WHERE NOT EXISTS (
  SELECT 1 FROM detail_field_defs d WHERE d.company_id = c.id AND d.builtin_key = b.key
);

-- Custom columns made before bands: keep them after the built-ins, ungrouped.
UPDATE detail_field_defs SET display_order = display_order + 100
WHERE builtin_key IS NULL AND display_order < 100;
