-- 0172 — Client invoices: allowance lines charge the difference + margin.
--
-- An allowance line on a client invoice used to charge the full allowance
-- amount, which the contract price already includes. It now charges
-- (actual − allowance) × (1 + margin %): a charge when the allowance ran over,
-- a credit when it came in under.
--
-- client_invoices.allowance_margin_percent: margin % for this invoice's
--   allowance lines. Null = the contract estimate's builder's margin.
-- invoice_allowances.apply_margin: per-line tick. False = at cost.
--
-- Additive only, no backfill. Saved invoices keep their stored totals until
-- someone opens them and clicks Update.

ALTER TABLE client_invoices ADD COLUMN IF NOT EXISTS allowance_margin_percent double precision;
ALTER TABLE invoice_allowances ADD COLUMN IF NOT EXISTS apply_margin boolean NOT NULL DEFAULT true;
