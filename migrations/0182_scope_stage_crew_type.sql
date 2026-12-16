-- 0182 — Scope groups: stage type (Our crew / Subcontractor / Both).
--
--  * scope_stages.crew_type: who does the stage. Load Template copies a
--    template item tagged for a crew type only when it fits the group's type;
--    Both takes both versions. Changing it never deletes anything.
--  * Every existing group reads as 'both', which is exactly today's behaviour
--    (everything in the template is copied). The column default fills them;
--    no data is rewritten.
--  * Template groups keep their type inside scope_templates.template_data
--    (JSON), so nothing changes there.
--
-- Safe to run twice. Additive only: nothing is dropped, deleted or rewritten.

ALTER TABLE scope_stages ADD COLUMN IF NOT EXISTS crew_type text NOT NULL DEFAULT 'both';
