-- 0178: Estimate Details (E-Notes) + Labour tune-up.
--
-- Safe to re-run, any order against the deploy (the new code reads the new
-- columns, so apply BEFORE publishing). Run on prod AND Replit-dev.
--
-- 1. estimate_enotes.completed_at / completed_by — who ticked a row done, when;
--    estimated — the Estimating view's "Estimate" tick.
-- 2. estimate_enotes.rfq_date: free text → a real DATE. Values parsed from
--    dd/mm/yy, dd/mm/yyyy (also - or . between) and ISO yyyy-mm-dd[...].
--    Anything else is kept by prefixing it onto brainstorm_notes as
--    "RFQ date: <text>" before the column changes type, so nothing is lost.
-- 3. enote_templates keep RFI / RFQ / Labour flags and estimator notes.
-- 4. A company "Default" Details template and "Default" Labour template, from
--    the lists that were hard-coded in server/storage.ts (seeded on the first
--    GET until now). is_default marks the one a new estimate starts from.

-- 1 ─────────────────────────────────────────────────────────────────────────
ALTER TABLE estimate_enotes ADD COLUMN IF NOT EXISTS completed_at timestamp;
ALTER TABLE estimate_enotes ADD COLUMN IF NOT EXISTS completed_by varchar REFERENCES users(id) ON DELETE SET NULL;
-- The Estimating view's "Estimate" tick: this item is priced in the estimate.
ALTER TABLE estimate_enotes ADD COLUMN IF NOT EXISTS estimated boolean NOT NULL DEFAULT false;

-- 2 ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION pg_temp.morada_parse_rfq_date(v text) RETURNS date
LANGUAGE plpgsql AS $$
DECLARE
  t text := btrim(coalesce(v, ''));
  m text[];
BEGIN
  IF t = '' THEN RETURN NULL; END IF;
  IF t ~ '^\d{4}-\d{2}-\d{2}' THEN
    RETURN substring(t from 1 for 10)::date;
  END IF;
  m := regexp_match(t, '^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$');
  IF m IS NULL THEN RETURN NULL; END IF;
  RETURN make_date(
    CASE WHEN length(m[3]) = 2 THEN 2000 + m[3]::int ELSE m[3]::int END,
    m[2]::int, m[1]::int);
EXCEPTION WHEN others THEN
  RETURN NULL; -- 31/02/2026 and the like: not a date, kept as text below
END $$;

DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
        WHERE table_name = 'estimate_enotes' AND column_name = 'rfq_date') = 'text' THEN
    -- Keep what can't be read as a date.
    UPDATE estimate_enotes
       SET brainstorm_notes = 'RFQ date: ' || btrim(rfq_date)
             || CASE WHEN coalesce(btrim(brainstorm_notes), '') = '' THEN '' ELSE E'\n' || brainstorm_notes END
     WHERE coalesce(btrim(rfq_date), '') <> ''
       AND pg_temp.morada_parse_rfq_date(rfq_date) IS NULL;
    ALTER TABLE estimate_enotes
      ALTER COLUMN rfq_date TYPE date USING pg_temp.morada_parse_rfq_date(rfq_date);
  END IF;
END $$;

-- 3 ─────────────────────────────────────────────────────────────────────────
ALTER TABLE enote_templates ADD COLUMN IF NOT EXISTS rfi_required boolean NOT NULL DEFAULT false;
ALTER TABLE enote_templates ADD COLUMN IF NOT EXISTS rfq_required boolean NOT NULL DEFAULT false;
ALTER TABLE enote_templates ADD COLUMN IF NOT EXISTS labour_required boolean NOT NULL DEFAULT false;
ALTER TABLE enote_templates ADD COLUMN IF NOT EXISTS estimator_notes text;

-- 4 ─────────────────────────────────────────────────────────────────────────
ALTER TABLE enote_template_sets ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
ALTER TABLE labour_template_sets ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
-- The categories a labour template sets up, in order, even ones with no rows.
ALTER TABLE labour_template_sets ADD COLUMN IF NOT EXISTS category_names jsonb NOT NULL DEFAULT '[]'::jsonb;

-- One "Default" Details template per company that has no default yet. Rows
-- start not required (is_required false), as the old seeded rows did.
WITH made AS (
  INSERT INTO enote_template_sets (company_id, name, is_default)
  SELECT c.id, 'Default', true FROM companies c
  WHERE NOT EXISTS (SELECT 1 FROM enote_template_sets s WHERE s.company_id = c.id AND s.is_default)
  RETURNING id, company_id
)
INSERT INTO enote_templates (company_id, template_set_id, group_name, category_name, is_required, sort_order)
SELECT made.company_id, made.id, d.group_name, d.category_name, false, d.sort_order
FROM made CROSS JOIN (VALUES
    ('Preliminaries', 'Preliminaries', 0),
    ('Preliminaries', 'Project Management', 1),
    ('Preliminaries', 'Handover Inspection', 2),
    ('Preliminaries', 'Job Specifications', 3),
    ('Preliminaries', 'Site Supervision', 4),
    ('Preliminaries', 'Travel & Accommodation', 5),
    ('Preliminaries', 'Site Services', 6),
    ('Preliminaries', 'Crane Hire', 7),
    ('Preliminaries', 'Aluminium Scaffolding', 8),
    ('Preliminaries', 'Edge Protection', 9),
    ('Preliminaries', 'Set Out', 10),
    ('Preliminaries', 'Surveyors', 11),
    ('Demolition', 'Demolition', 12),
    ('Demolition', 'Entry', 13),
    ('Demolition', 'Living', 14),
    ('Demolition', 'Dining', 15),
    ('Demolition', 'Kitchen', 16),
    ('Demolition', 'Rumpus', 17),
    ('Demolition', 'Bed 1', 18),
    ('Demolition', 'Bed 2', 19),
    ('Demolition', 'Bed 3', 20),
    ('Demolition', 'Bed 4', 21),
    ('Demolition', 'Bath 1', 22),
    ('Demolition', 'Bath 2', 23),
    ('Demolition', 'Ensuite', 24),
    ('Demolition', 'Laundry', 25),
    ('Demolition', 'Garage', 26),
    ('Demolition', 'Outdoor Area', 27),
    ('Site & Structure', 'Work to Existing', 28),
    ('Site & Structure', 'Excavation', 29),
    ('Site & Structure', 'Concrete Works', 30),
    ('Site & Structure', 'Structural Steel', 31),
    ('Site & Structure', 'Sub-Floor', 32),
    ('Site & Structure', 'Drainage', 33),
    ('Framing & Roofing', 'Framing', 34),
    ('Framing & Roofing', 'L1 Floor', 35),
    ('Framing & Roofing', 'L1 Frame', 36),
    ('Framing & Roofing', 'L2 Floor', 37),
    ('Framing & Roofing', 'L2 Frame', 38),
    ('Framing & Roofing', 'Roof Framing', 39),
    ('Framing & Roofing', 'Roofing', 40),
    ('Framing & Roofing', 'WRB Roof & Batten', 41),
    ('Framing & Roofing', 'WRB Walls & Batten', 42),
    ('External', 'External Linings', 43),
    ('External', 'Window Installation', 44),
    ('External', 'Eaves & Soffits', 45),
    ('External', 'Ventilation Detailing', 46),
    ('External', 'Passivhaus & Airtightness', 47),
    ('External', 'Brickwork', 48),
    ('External', 'External Cladding', 49),
    ('External', 'Decking & External Balustrades', 50),
    ('External', 'Fencing', 51),
    ('External', 'Driveways & Footpaths', 52),
    ('External', 'External Works', 53),
    ('External', 'Landscaping', 54),
    ('Internal', 'Internal Carpentry', 55),
    ('Internal', 'Internal Linings', 56),
    ('Internal', 'Insulation', 57),
    ('Internal', 'Waterproofing', 58),
    ('Internal', 'Tiling', 59),
    ('Internal', 'Painting', 60),
    ('Internal', 'Flooring', 61),
    ('Fitout', 'Fix Out', 62),
    ('Fitout', 'Joinery', 63),
    ('Fitout', 'Carpentry Fit Off', 64),
    ('Fitout', 'Plumbing Fixtures', 65),
    ('Fitout', 'Electrical Fitout', 66),
    ('Fitout', 'Appliances', 67),
    ('Services', 'Plumbing Rough-In', 68),
    ('Services', 'Electrical Rough-In', 69),
    ('Services', 'HVAC', 70),
    ('Services', 'Solar', 71),
    ('Allowances', 'General Allowances', 72),
    ('Allowances', 'Provisional Sums', 73),
    ('Allowances', 'Prime Cost Items', 74),
    ('Allowances', 'Contingency', 75)
  ) AS d(group_name, category_name, sort_order);

-- One "Default" Labour template per company that has no default yet: the
-- categories only (no rows), as the old seeding did.
INSERT INTO labour_template_sets (company_id, name, is_default, category_names)
SELECT c.id, 'Default', true, '["Preliminaries", "Project Management Off-site", "Project Management On-site", "Site Establishment", "Set Out", "Demolition", "Works to Existing", "Excavation", "Concrete Works", "Structural Steel", "Sub-Floor", "Framing", "L1 Floor", "L1 Frame", "L2 Floor", "L2 Frame", "Roof Framing", "Window Installation", "WRB Roof & Batten", "WRB Walls & Batten", "Ventilation Detailing", "Passivhaus & Airtightness", "Eaves & Soffits", "External Linings", "Internal Carpentry", "Internal Linings", "Fix Out", "Carpentry Fit Off", "Decking & External Balustrades", "Driveways & Footpaths", "Fencing", "External Works", "General Allowances & Handover"]'::jsonb FROM companies c
WHERE NOT EXISTS (SELECT 1 FROM labour_template_sets s WHERE s.company_id = c.id AND s.is_default);
