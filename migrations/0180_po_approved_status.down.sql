-- Reverses 0180. Not run automatically.
--
-- Postgres can't drop an enum value cheaply, so 'approved' stays in the type
-- but nothing is left on it: every Approved PO goes back to Draft (it hadn't
-- been sent, so Draft is the honest place for it). Their approval stamps are
-- cleared so a later re-approval starts clean.
--
-- Run scripts/sql/po-status-counts.sql before and after.

BEGIN;
UPDATE purchase_orders
   SET status = 'draft', approved_at = NULL, approved_by_id = NULL, updated_at = now()
 WHERE status = 'approved';
ALTER TABLE purchase_orders DROP COLUMN IF EXISTS cancel_reason;
ALTER TABLE purchase_orders DROP COLUMN IF EXISTS cancelled_by_id;
ALTER TABLE purchase_orders DROP COLUMN IF EXISTS cancelled_at;
COMMIT;
