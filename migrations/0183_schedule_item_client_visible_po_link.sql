-- 0183 — Schedule items: shown to the client or not, and purchase orders tied to one.
--
--  * schedule_items.client_visible: whether the item shows on the client
--    portal's schedule. Every existing item reads as true, which is exactly
--    today's behaviour. Hiding a phase hides what's inside it.
--  * purchase_orders.schedule_item_id: the schedule item a PO is for. Deleting
--    the item only unties the PO.
--
-- Safe to run twice. Additive only: nothing is dropped, deleted or rewritten.

ALTER TABLE schedule_items ADD COLUMN IF NOT EXISTS client_visible boolean NOT NULL DEFAULT true;

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS schedule_item_id varchar
  REFERENCES schedule_items(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS purchase_orders_schedule_item_id_idx ON purchase_orders (schedule_item_id);
