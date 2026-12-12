-- 0160 — Purchase orders: Close PO, and the fixed-price quote flag.
--
-- closed_at / closed_by_id: a closed (finalised) PO commits nothing more. Its
-- Committed Remaining on the Budget Forecast (and the cash flow forecast) is
-- $0 even when its matched bills add up to less than the PO, so the underrun
-- flows straight into Forecast Cost and Forecast GP. Reversible: "Reopen PO"
-- clears both. Separate from `status`, which bill matching keeps driving.
--
-- is_fixed_price: the supplier's price is a fixed quote. Once accepted, the
-- PO's value replaces the cost code's budget as the Forecast floor when it is
-- lower, so a Day-1 saving shows straight away.
--
-- Additive only: three nullable/defaulted columns, nothing existing changes.

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS is_fixed_price boolean NOT NULL DEFAULT false;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS closed_at timestamp;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS closed_by_id varchar REFERENCES users(id) ON DELETE SET NULL;
