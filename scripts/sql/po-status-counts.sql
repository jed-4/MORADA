-- READ-ONLY. PO status counts, for the 0180 dry run (run before and after).
-- Changes nothing.

-- 1. Every status value in use, and how many POs use each.
SELECT status::text AS status, count(*) AS pos,
       count(*) FILTER (WHERE xero_purchase_order_id IS NOT NULL) AS linked_to_xero
  FROM purchase_orders
 GROUP BY 1
 ORDER BY 1;

-- 2. The enum's values (0180 adds 'approved' after 'draft').
SELECT e.enumlabel AS value, e.enumsortorder AS sort
  FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
 WHERE t.typname = 'purchase_order_status'
 ORDER BY e.enumsortorder;

-- 3. POs a trade ACCEPTED (signed through the accept link) that now read Sent.
--    Until this branch, server/index.ts set every 'accepted' PO back to
--    'sent' on each server start, so these were very likely Accepted before
--    the last publish. Repair (only with Jed's OK) is in
--    scripts/sql/po-restore-accepted.sql.
SELECT po.po_number, po.status::text, s.signer_name, s.signed_at
  FROM purchase_orders po
  JOIN purchase_order_signatures s ON s.purchase_order_id = po.id
 WHERE po.status = 'sent'
 ORDER BY s.signed_at;
