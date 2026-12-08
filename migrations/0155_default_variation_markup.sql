-- Company default Global Markup % for new variations (feat/variation-markup-default).
--
-- Until now every new variation started with Global Markup blank (0%), and
-- nothing filled it in: whoever wrote the variation had to remember to type
-- it, or it went out at cost. This adds a company-wide default, set in
-- Settings, that new variations are seeded with. It's a separate figure from
-- the builder's margin on estimates, because contracts often charge variations
-- at their own rate.
--
-- Nullable, no backfill: NULL means "no default", which is exactly today's
-- behaviour. Existing variations are not touched. Idempotent.
--
-- Apply to PROD and Replit-dev BEFORE deploying the code — company settings
-- reads name this column.

ALTER TABLE company_settings
  ADD COLUMN IF NOT EXISTS default_variation_markup_percent double precision;
