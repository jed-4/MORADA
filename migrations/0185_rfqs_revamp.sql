-- 0185 — RFQs revamp: trade, stage, estimate, drafts, archive, scope sections,
-- and what a logged quote says.
--
--  * rfqs: trade and stage (plain text), a hand-typed estimate (cents ex GST;
--    null = add up the scope lines), is_draft (saved as a draft, so suppliers
--    you track by hand don't make it "Out for quote" yet), archived_at.
--  * rfq_items: section heading, and an exact line total (cents ex GST; null =
--    quantity x unit price) so a line pulled from an estimate keeps its amount
--    to the cent.
--  * rfq_quotes: the supplier's own reference, the day it arrived, and what it
--    includes and leaves out.
--
-- Safe to run twice. Only adds columns. Nothing is changed or deleted.

ALTER TABLE rfqs ADD COLUMN IF NOT EXISTS trade text;
ALTER TABLE rfqs ADD COLUMN IF NOT EXISTS stage text;
ALTER TABLE rfqs ADD COLUMN IF NOT EXISTS estimate_ex_gst integer;
ALTER TABLE rfqs ADD COLUMN IF NOT EXISTS is_draft boolean NOT NULL DEFAULT false;
ALTER TABLE rfqs ADD COLUMN IF NOT EXISTS archived_at timestamp;

ALTER TABLE rfq_items ADD COLUMN IF NOT EXISTS section text;
ALTER TABLE rfq_items ADD COLUMN IF NOT EXISTS line_total integer;

ALTER TABLE rfq_quotes ADD COLUMN IF NOT EXISTS quote_reference text;
ALTER TABLE rfq_quotes ADD COLUMN IF NOT EXISTS received_at timestamp;
ALTER TABLE rfq_quotes ADD COLUMN IF NOT EXISTS inclusions text;
ALTER TABLE rfq_quotes ADD COLUMN IF NOT EXISTS exclusions text;
