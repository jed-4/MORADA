-- 0165 — Business → Accounting: what each Xero bank account is for.
--
-- One row per company per Xero bank account (AccountID). Morada-only: nothing
-- is written to Xero.
--
--   purpose       'operating' | 'profit' | 'savings' | 'tax' | 'loan_offset'
--                 | 'credit_card' | 'other'. Groups and labels the account on
--                 the dashboard and Accounting page. Which accounts make up
--                 OPERATING CASH stays in cashflow_settings.bank_account_ids
--                 (one source of truth, already used by the KPIs, Financial
--                 Summary and Cashflow); the page edits both together.
--   display_name  a short name shown instead of Xero's, e.g. "Amex" for
--                 "American Express® Platinum Business". NULL = Xero's name.
--   hidden        leave the account out of every list and of All accounts
--                 (e.g. a closed account Xero still reports).
--   sort_order    order on the page and in the widgets.
--
-- Additive only: a new table, nothing existing changes. No backfill — an
-- account with no row is "Other", shown by Xero's name, not hidden.

CREATE TABLE IF NOT EXISTS bank_account_settings (
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  purpose text NOT NULL DEFAULT 'other'
    CHECK (purpose IN ('operating', 'profit', 'savings', 'tax', 'loan_offset', 'credit_card', 'other')),
  display_name text,
  hidden boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, account_id)
);
