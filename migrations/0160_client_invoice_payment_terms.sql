-- 0160 — Client invoices: store payment terms.
--
-- Until now a client invoice's terms were never stored: "7 days" in the due
-- date picker only set a date. A draft linked to a schedule item kept the gap
-- between its two dates, so one with no due date stayed with no due date.
--
-- payment_terms holds a terms string shared/paymentTerms reads ("net_7",
-- "on_receipt", "eom", "end_of_next_month", "day_20_of_next_month"). Set = the
-- due date is always invoice date + terms. Null = custom due date, as typed.
--
-- Additive only: one nullable column, no backfill — existing invoices keep
-- their due dates exactly as they are until someone picks terms on them.

ALTER TABLE client_invoices ADD COLUMN IF NOT EXISTS payment_terms text;
