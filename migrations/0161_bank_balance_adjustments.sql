-- 0161 — Cash adjustments on Xero bank accounts (Financial Summary).
--
-- Money that's spoken for but hasn't moved yet, e.g. "−$100,000 from the
-- Profit account, moving to the home loan offset". While an adjustment is
-- open (done_at IS NULL) the cash position, the forecast and the KPI Cash
-- Position count the account at its ADJUSTED balance; the real Xero balance
-- still shows beside it. Pressing "Transferred" sets done_at, so once Xero's
-- balance drops the money isn't taken off twice.
--
-- account_id is the Xero bank AccountID. amount_cents is signed: negative =
-- leaving the account, positive = arriving.
--
-- Additive only: a new table, nothing existing changes. Nothing is written
-- to Xero.

CREATE TABLE IF NOT EXISTS bank_balance_adjustments (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  amount_cents integer NOT NULL,
  note text,
  created_by_id varchar REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  done_at timestamp
);

CREATE INDEX IF NOT EXISTS bank_balance_adjustments_company_idx
  ON bank_balance_adjustments (company_id);
