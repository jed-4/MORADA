-- 0147: indexes for the estimate, schedule and task reads.
--
-- Additive and idempotent: indexes only, no data touched, safe to re-run. Code
-- does not depend on it, so it can go on before or after the deploy.
--
-- estimate_items_estimate_id_idx was already created by hand on production on
-- 2026-12-01; IF NOT EXISTS skips it there (Postgres matches on the NAME, so
-- the name here must stay exactly that).
--
-- Plain CREATE INDEX, so the file can run in one transaction. It blocks writes
-- to each table while it builds: well under a second at current sizes.

-- Estimate load: lines, groups and details by estimate; estimates by project.
CREATE INDEX IF NOT EXISTS "estimate_items_estimate_id_idx" ON "estimate_items" ("estimate_id");
CREATE INDEX IF NOT EXISTS "estimate_groups_estimate_id_idx" ON "estimate_groups" ("estimate_id");
CREATE INDEX IF NOT EXISTS "estimate_enotes_estimate_id_idx" ON "estimate_enotes" ("estimate_id");
CREATE INDEX IF NOT EXISTS "estimates_project_id_idx" ON "estimates" ("project_id");

-- Foreign keys on estimate lines. Without these, deleting one parent line,
-- group, cost category or assembly reads the whole table to find its rows.
CREATE INDEX IF NOT EXISTS "estimate_items_parent_item_id_idx" ON "estimate_items" ("parent_item_id");
CREATE INDEX IF NOT EXISTS "estimate_items_group_id_idx" ON "estimate_items" ("group_id");
CREATE INDEX IF NOT EXISTS "estimate_items_cost_category_id_idx" ON "estimate_items" ("cost_category_id");
CREATE INDEX IF NOT EXISTS "estimate_items_assembly_id_idx" ON "estimate_items" ("assembly_id");

-- Which lines already have a PO (GET /api/estimates/:id/po-links).
CREATE INDEX IF NOT EXISTS "purchase_orders_source_estimate_id_idx" ON "purchase_orders" ("source_estimate_id");
CREATE INDEX IF NOT EXISTS "purchase_order_items_purchase_order_id_idx" ON "purchase_order_items" ("purchase_order_id");

-- Schedule load.
CREATE INDEX IF NOT EXISTS "schedules_project_id_idx" ON "schedules" ("project_id");
CREATE INDEX IF NOT EXISTS "schedule_items_schedule_id_idx" ON "schedule_items" ("schedule_id");
CREATE INDEX IF NOT EXISTS "schedule_items_parent_item_id_idx" ON "schedule_items" ("parent_item_id");

-- Tasks are rows of notes; every task list starts from company + type.
CREATE INDEX IF NOT EXISTS "notes_company_id_type_idx" ON "notes" ("company_id", "type");
