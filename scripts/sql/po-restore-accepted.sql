-- WRITES. Only run after Jed approves the list from po-status-counts.sql §3.
--
-- Puts back to Accepted every PO a trade accepted through the accept link
-- that the old boot-time "status collapse" (server/index.ts, removed in this
-- branch) moved back to Sent. Only POs still on 'sent' are touched: anything
-- that has since moved on (invoiced, paid, cancelled) is left alone.
-- Logs one activity row per PO. No Xero sync is triggered.

BEGIN;
WITH fixed AS (
  UPDATE purchase_orders po
     SET status = 'accepted', updated_at = now()
   WHERE po.status = 'sent'
     AND EXISTS (SELECT 1 FROM purchase_order_signatures s WHERE s.purchase_order_id = po.id)
  RETURNING po.id, po.po_number, po.project_id, po.company_id
)
INSERT INTO activities (project_id, company_id, user_name, activity_type, action, description, entity_id, entity_name, metadata)
SELECT project_id, company_id, 'Data fix', 'purchase_order', 'status_changed',
       po_number || ': Sent → Accepted (restored: the trade had accepted it)', id, po_number,
       json_build_object('from', 'sent', 'to', 'accepted', 'source', 'po-restore-accepted.sql')
  FROM fixed;
COMMIT;
