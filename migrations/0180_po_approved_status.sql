-- 0180 — Purchase order lifecycle: the internal "Approved" step.
--
--   Draft → Approved → Sent → Accepted → Invoiced → Partially Paid → Paid
--   (Cancelled from any status)
--
-- * Adds 'approved' to purchase_order_status: signed off internally, not yet
--   sent. Counts as committed in the forecast. Needs the existing
--   financial.purchase_orders "approve" action (no new permission row: the
--   action has been in the catalogue since the start, it just wasn't checked).
-- * Adds cancelled_at / cancelled_by_id / cancel_reason for the cancel dialog.
--
-- NO existing PO changes status. The supplier step is already stored as
-- 'accepted' (labelled "Accepted"), so there is nothing to rename, and no PO
-- becomes the new Approved. Nothing here touches Xero (no sync is triggered:
-- this is plain SQL, and the app only pushes/pulls POs on request or on its
-- own poll, which maps by status and only ever moves a PO forward).
--
-- Dry run first: scripts/sql/po-status-counts.sql (read-only) — run it
-- before AND after, the counts must match row for row.
-- Reverse: migrations/0180_po_approved_status.down.sql.
--
-- ALTER TYPE ... ADD VALUE can't be used in the same transaction that adds
-- it, so run this file on its own (psql runs each statement separately
-- unless --single-transaction is given; that is fine here too on PG 12+,
-- because nothing below USES the new value).
--
-- Safe to run twice. Additive only.

ALTER TYPE purchase_order_status ADD VALUE IF NOT EXISTS 'approved' AFTER 'draft';

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS cancelled_by_id varchar REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS cancel_reason text;
