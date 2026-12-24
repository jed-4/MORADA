-- 0184 — Checklists: sub-items, item due dates, Pass/Fail, sign-off, template links.
--
--  * checklist_instance_items: parent_item_id (one level of sub-items),
--    due_date, qa_result ('pass' | 'fail'; N/A stays the item's own status),
--    linked task / schedule item, and the template item it came from.
--  * checklist_instance_groups: the template checklist it came from, whether
--    its status was picked by hand, and who signed it off and when.
--  * checklist_template_items: parent_item_id, so sub-items survive a template.
--
-- Safe to run twice. Nothing is dropped or deleted. The one UPDATE fills the
-- new status_manual column only: a checklist someone marked Done (or In
-- Progress) by hand keeps that status instead of following its ticks.

ALTER TABLE checklist_instance_items ADD COLUMN IF NOT EXISTS parent_item_id varchar
  REFERENCES checklist_instance_items(id) ON DELETE CASCADE;
ALTER TABLE checklist_instance_items ADD COLUMN IF NOT EXISTS due_date timestamp;
ALTER TABLE checklist_instance_items ADD COLUMN IF NOT EXISTS qa_result text;
ALTER TABLE checklist_instance_items ADD COLUMN IF NOT EXISTS linked_task_id varchar;
ALTER TABLE checklist_instance_items ADD COLUMN IF NOT EXISTS linked_schedule_item_id varchar;
ALTER TABLE checklist_instance_items ADD COLUMN IF NOT EXISTS source_template_item_id varchar
  REFERENCES checklist_template_items(id) ON DELETE SET NULL;

ALTER TABLE checklist_instance_groups ADD COLUMN IF NOT EXISTS source_template_group_id varchar
  REFERENCES checklist_template_groups(id) ON DELETE SET NULL;
ALTER TABLE checklist_instance_groups ADD COLUMN IF NOT EXISTS status_manual boolean NOT NULL DEFAULT false;
ALTER TABLE checklist_instance_groups ADD COLUMN IF NOT EXISTS signed_off_at timestamp;
ALTER TABLE checklist_instance_groups ADD COLUMN IF NOT EXISTS signed_off_by varchar
  REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE checklist_instance_groups ADD COLUMN IF NOT EXISTS signed_off_by_name text;
ALTER TABLE checklist_instance_groups ADD COLUMN IF NOT EXISTS signature_data text;

ALTER TABLE checklist_template_items ADD COLUMN IF NOT EXISTS parent_item_id varchar
  REFERENCES checklist_template_items(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS checklist_instance_items_parent_idx ON checklist_instance_items (parent_item_id);
CREATE INDEX IF NOT EXISTS checklist_template_items_parent_idx ON checklist_template_items (parent_item_id);

UPDATE checklist_instance_groups g SET status_manual = true
WHERE g.status_manual = false
  AND (
    (g.status = 'completed' AND EXISTS (
      SELECT 1 FROM checklist_instance_items i
      WHERE i.group_id = g.id AND i.parent_item_id IS NULL AND i.status NOT IN ('completed', 'na')))
    OR
    (g.status = 'in_progress'
      AND EXISTS (SELECT 1 FROM checklist_instance_items i WHERE i.group_id = g.id)
      AND NOT EXISTS (
        SELECT 1 FROM checklist_instance_items i
        WHERE i.group_id = g.id AND i.parent_item_id IS NULL AND i.status IN ('completed', 'na')))
  );
