-- 0159 — Financial Summary: keep the last Xero read in the database.
--
-- The dashboard now reads Xero twice a day (4am and 12pm Sydney time) plus
-- whenever someone presses Refresh, instead of every 15 minutes. The figures
-- from the last read live here, so a server restart or deploy no longer sends
-- every widget back to Xero at once (which is what tripped the rate limit).
--
-- One row per company. `raw` is the figures read from Xero (bank balances,
-- unpaid invoices and bills, P&L, GST documents); `part_at` is when each of
-- those was read (epoch ms). `cache_key` is the BAS period + financial year +
-- Xero connection the read was for; a change starts afresh.
--
-- Additive only: a new table, nothing existing changes. Read-only copy of
-- Xero data; nothing is written back to Xero.

CREATE TABLE IF NOT EXISTS xero_dashboard_snapshots (
  company_id varchar PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  cache_key text NOT NULL,
  raw jsonb NOT NULL,
  part_at jsonb NOT NULL,
  updated_at timestamp NOT NULL DEFAULT now()
);
