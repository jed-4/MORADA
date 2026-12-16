-- READ-ONLY. Library products saved from a selection that have NO image,
-- while the option they came from still has one (fix/selection-library-image).
--
-- Two ways a product was "saved from a selection" before the fix:
--   linked   — selection_options.product_id points at it (the server route;
--              nothing in the app called it, so expect few or none).
--   matched  — the old button POSTed /api/products from the browser and never
--              linked back, so match on the same company, the same name
--              (case/spacing ignored), the same SKU or, without SKUs, the
--              same brand, created no earlier than the option.
-- Only active library products (not template shadows, not archived).
-- Changes nothing. Run in Replit's Database tool (SQL runner) against prod.

WITH option_images AS (
  SELECT a.option_id, count(*)::int AS image_count
  FROM option_attachments a
  WHERE a.file_type = 'image' OR a.mime_type LIKE 'image/%'
  GROUP BY a.option_id
),
options AS (
  SELECT o.id AS option_id, o.name, o.brand, o.sku, o.product_id AS linked_product_id, o.created_at,
         s.id AS selection_id, s.name AS selection_name,
         p.id AS project_id, p.name AS project_name, p.company_id,
         oi.image_count
  FROM selection_options o
  JOIN option_images oi ON oi.option_id = o.id
  JOIN selections s ON s.id = o.selection_id
  JOIN projects p ON p.id = s.project_id
),
products_no_image AS (
  SELECT pr.*
  FROM products pr
  WHERE pr.source = 'library'
    AND coalesce(pr.is_active, true)
    AND NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = pr.id)
),
candidates AS (
  SELECT 'linked' AS how, pr.id AS product_id, o.*
  FROM products_no_image pr
  JOIN options o ON o.linked_product_id = pr.id
  UNION ALL
  SELECT 'matched' AS how, pr.id AS product_id, o.*
  FROM products_no_image pr
  JOIN options o
    ON o.company_id = pr.company_id
   AND lower(regexp_replace(trim(o.name), '\s+', ' ', 'g')) = lower(regexp_replace(trim(pr.name), '\s+', ' ', 'g'))
   AND pr.created_at >= o.created_at
   AND (
         (nullif(trim(o.sku), '') IS NOT NULL AND nullif(trim(pr.sku), '') IS NOT NULL
            AND lower(trim(o.sku)) = lower(trim(pr.sku)))
      OR ((nullif(trim(o.sku), '') IS NULL OR nullif(trim(pr.sku), '') IS NULL)
            AND lower(coalesce(trim(o.brand), '')) = lower(coalesce(trim(pr.brand), '')))
       )
  WHERE o.linked_product_id IS DISTINCT FROM pr.id
)
SELECT DISTINCT ON (c.product_id)
       c.how,
       c.product_id,
       pr.name        AS product_name,
       pr.brand       AS product_brand,
       pr.sku         AS product_sku,
       pr.created_at  AS product_created,
       co.name        AS company,
       c.project_name,
       c.selection_name,
       c.option_id,
       c.image_count  AS option_images
FROM candidates c
JOIN products pr ON pr.id = c.product_id
JOIN companies co ON co.id = c.company_id
-- One source option per product: a linked one first, else the option created
-- closest before the product was.
ORDER BY c.product_id, (c.how = 'linked') DESC, c.created_at DESC;
