-- 0188 — One numbering system for every document: {JOB}-{TYPE}-{SEQ}.
--
--  * document_number_counters: the last number handed out for each run
--    ("6702-VO-", "BILL-"). Locked while a number is taken, so two people
--    saving at once can never get the same one.
--  * system_configuration.document_numbering: prefix, scope and padding per
--    document type (Settings > System Configuration > Documents). Empty means
--    the defaults.
--  * Numbers for the types that never had one: estimates, selections, defects,
--    minutes. Existing rows are left blank.
--  * rfq_recipients.letter: the -A, -B, -C on a supplier's RFQ.
--  * variations.source: how a variation was raised. It used to be read off the
--    front of the number ("SEL-OA-..."), which now follows the standard.
--  * purchase_orders.is_sub_po: a PO to one of our own subcontractors, so it
--    has its own run of numbers and its own tab.
--  * proposals: revisions share a number, so the unique rule now includes the
--    version.
--
-- Safe to run twice. No existing number is changed and nothing is deleted.

CREATE TABLE IF NOT EXISTS document_number_counters (
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  stem text NOT NULL,
  last_number integer NOT NULL DEFAULT 0,
  updated_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, stem)
);

ALTER TABLE system_configuration ADD COLUMN IF NOT EXISTS document_numbering jsonb;

ALTER TABLE estimates ADD COLUMN IF NOT EXISTS estimate_number text;
ALTER TABLE selections ADD COLUMN IF NOT EXISTS selection_number text;
ALTER TABLE defects ADD COLUMN IF NOT EXISTS defect_number text;
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS minute_number text;
ALTER TABLE rfq_recipients ADD COLUMN IF NOT EXISTS letter text;
ALTER TABLE variations ADD COLUMN IF NOT EXISTS source text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'purchase_orders' AND column_name = 'is_sub_po') THEN
    ALTER TABLE purchase_orders ADD COLUMN is_sub_po boolean NOT NULL DEFAULT false;
    UPDATE purchase_orders po SET is_sub_po = true
     WHERE po.po_type = 'main'
       AND (po.supplier_user_id IS NOT NULL OR EXISTS (
         SELECT 1 FROM purchase_order_items i WHERE i.purchase_order_id = po.id AND i.source_timesheet_id IS NOT NULL));
  END IF;
END $$;

-- The two kinds of variation the app raises by itself, marked from the number
-- they were given. The number itself is not touched.
UPDATE variations SET source = 'over_allowance' WHERE source IS NULL AND variation_number LIKE 'SEL-OA-%';
UPDATE variations SET source = 'review' WHERE source IS NULL AND variation_number LIKE 'REV-%';

CREATE UNIQUE INDEX IF NOT EXISTS selections_project_number_unique ON selections (project_id, selection_number);
CREATE UNIQUE INDEX IF NOT EXISTS defects_project_defect_number_unique ON defects (project_id, defect_number);
CREATE UNIQUE INDEX IF NOT EXISTS minutes_project_number_unique ON minutes (project_id, minute_number);
CREATE UNIQUE INDEX IF NOT EXISTS estimates_project_number_version_unique ON estimates (project_id, estimate_number, version);
CREATE UNIQUE INDEX IF NOT EXISTS rfq_recipients_rfq_letter_unique ON rfq_recipients (rfq_id, letter);

-- New rule first, then drop the old one, so there is never a moment without one.
CREATE UNIQUE INDEX IF NOT EXISTS proposals_company_number_version_unique ON proposals (company_id, proposal_number, version);
DROP INDEX IF EXISTS proposals_company_proposal_number_unique;
