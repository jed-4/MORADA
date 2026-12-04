-- 0151: client-invoice tax rates (additive, safe to run any time before the deploy).
--
-- 1. company_settings.client_invoice_default_xero_tax_type — the Xero sales
--    rate new invoice lines start on (Settings → Integrations → Xero). Null =
--    "GST on Income" (OUTPUT), which is what every line used before.
-- 2. client_invoice_items.xero_tax_type — a custom line's own Xero rate. Custom
--    lines only had a GST on/off flag, and "off" was pushed as TaxType NONE,
--    which many Xero orgs don't have. Null = decide from the GST flag.
--
-- Apply to prod AND Replit-dev (the publish step diffs them).

ALTER TABLE company_settings
  ADD COLUMN IF NOT EXISTS client_invoice_default_xero_tax_type text;

ALTER TABLE client_invoice_items
  ADD COLUMN IF NOT EXISTS xero_tax_type text;
