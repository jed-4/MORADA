-- 0164 — Rename the "Operational Tasks" permission.
--
-- The app now calls repeating task templates "Repeating tasks" (#592), and
-- this permission covers every task template, not only repeating ones. The
-- permission seeder only inserts missing rows, so the new name in
-- server/storage.ts never reaches an existing database: this does.
--
-- One shared row (permissions is not per company). Text only; the key
-- `operations.tasks` and every role's ticks are unchanged. Safe to re-run.

UPDATE permissions
SET name = 'Task Templates & Repeating Tasks',
    description = 'Task templates, including repeating tasks that make the team''s to-dos'
WHERE key = 'operations.tasks';
