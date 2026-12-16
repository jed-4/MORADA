-- Cost code references that point at a code nobody can see (READ-ONLY).
--
-- Two kinds:
--   missing  = the reference matches no cost_codes row at all (true orphan:
--              hard-deleted, or a text column holding a dead id)
--   archived = the row exists but is_active = false — "Archive" sets that, and
--              GET /api/cost-codes only returns is_active = true, so the code
--              disappears from Cost Codes (even with Show archived), Settings →
--              Budget and every picker while lines still point at it.
--
-- One row per (table, project, code, kind) with a count. Change nothing.

WITH refs AS (
  SELECT 'estimate_items' AS tbl, e.project_id, ei.cost_code AS ref
    FROM estimate_items ei JOIN estimates e ON e.id = ei.estimate_id
   WHERE ei.cost_code IS NOT NULL AND ei.cost_code <> ''
  UNION ALL
  SELECT 'estimate_groups', e.project_id, eg.default_cost_code
    FROM estimate_groups eg JOIN estimates e ON e.id = eg.estimate_id
   WHERE eg.default_cost_code IS NOT NULL
  UNION ALL
  SELECT 'variation_items', v.project_id, vi.cost_code
    FROM variation_items vi JOIN variations v ON v.id = vi.variation_id
   WHERE vi.cost_code IS NOT NULL AND vi.cost_code <> ''
  UNION ALL
  SELECT 'allowance_items', e.project_id, ai.cost_code
    FROM allowance_items ai
    JOIN estimate_items ei ON ei.id = ai.estimate_item_id
    JOIN estimates e ON e.id = ei.estimate_id
   WHERE ai.cost_code IS NOT NULL AND ai.cost_code <> ''
  UNION ALL
  SELECT 'budget_line_items', b.project_id, bli.cost_code_id
    FROM budget_line_items bli JOIN budgets b ON b.id = bli.budget_id
   WHERE bli.cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'labour_hours_budget', project_id, cost_code_id
    FROM labour_hours_budget WHERE cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'project_labour_forecasts', project_id, cost_code_id
    FROM project_labour_forecasts
  UNION ALL
  SELECT 'bill_line_items', bl.project_id, bli.cost_code_id
    FROM bill_line_items bli JOIN bills bl ON bl.id = bli.bill_id
   WHERE bli.cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'purchase_orders', project_id, cost_code_id
    FROM purchase_orders WHERE cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'purchase_order_items', po.project_id, poi.cost_code_id
    FROM purchase_order_items poi JOIN purchase_orders po ON po.id = poi.purchase_order_id
   WHERE poi.cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'timesheets', project_id, cost_code_id
    FROM timesheets WHERE cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'timesheet_cost_codes', t.project_id, tcc.cost_code_id
    FROM timesheet_cost_codes tcc JOIN timesheets t ON t.id = tcc.timesheet_id
  UNION ALL
  SELECT 'client_invoice_items', ci.project_id, cii.cost_code_id
    FROM client_invoice_items cii JOIN client_invoices ci ON ci.id = cii.invoice_id
   WHERE cii.cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'schedule_items', s.project_id, si.cost_code_id
    FROM schedule_items si JOIN schedules s ON s.id = si.schedule_id
   WHERE si.cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'scope_items', project_id, cost_code_id
    FROM scope_items WHERE cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'scope_stages.labour_trackers', ss.project_id, lt->>'costCodeId'
    FROM scope_stages ss, jsonb_array_elements(COALESCE(ss.labour_trackers, '[]'::jsonb)) lt
  UNION ALL
  SELECT 'defects', project_id, cost_code_id
    FROM defects WHERE cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'defects.backcharge', project_id, backcharge_cost_code_id
    FROM defects WHERE backcharge_cost_code_id IS NOT NULL
  UNION ALL
  SELECT 'rfq_items', r.project_id, ri.cost_code_id
    FROM rfq_items ri JOIN rfqs r ON r.id = ri.rfq_id
   WHERE ri.cost_code_id IS NOT NULL
),
scoped AS (
  SELECT r.tbl, r.project_id, p.company_id, p.name AS project_name, r.ref
    FROM refs r JOIN projects p ON p.id = r.project_id
),
classified AS (
  SELECT s.*,
         cc.code, cc.title, cc.is_active, cc.is_archived,
         CASE
           WHEN cc.id IS NULL
            -- older variation lines hold the code TEXT ("300"), not an id
            AND NOT EXISTS (SELECT 1 FROM cost_codes c2
                             WHERE c2.company_id = s.company_id AND c2.code = s.ref)
             THEN 'missing'
           WHEN cc.id IS NOT NULL AND cc.is_active = false THEN 'archived'
         END AS kind
    FROM scoped s
    LEFT JOIN cost_codes cc ON cc.id = s.ref
)
SELECT co.name AS company, project_name, tbl, kind,
       COALESCE(code || ' - ' || title, ref) AS cost_code,
       COUNT(*) AS lines
  FROM classified c JOIN companies co ON co.id = c.company_id
 WHERE kind IS NOT NULL
 GROUP BY co.name, project_name, tbl, kind, code, title, ref
 ORDER BY co.name, project_name, kind, cost_code, tbl;
