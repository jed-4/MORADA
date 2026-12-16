-- Estimates round 8 (D8): READ-ONLY. Counts the empty "Item name…" rows
-- (blank / whitespace names) in Details items and Labour tasks.
-- Details is per estimate; Labour is per project (shared across revisions).
-- Safe on prod: SELECT only. The cleanup is scripts/r8-blank-rows-cleanup.sql.

SELECT 'details' AS kind, e.id AS estimate_or_project_id, p.name AS project, e.name AS estimate, count(*) AS blank_rows
FROM estimate_enotes n
JOIN estimates e ON e.id = n.estimate_id
JOIN projects p ON p.id = e.project_id
WHERE btrim(coalesce(n.category_name, '')) = ''
GROUP BY e.id, p.name, e.name
UNION ALL
SELECT 'labour', p.id, p.name, '(all revisions)', count(*)
FROM labour_estimate_tasks t
JOIN labour_estimate_categories c ON c.id = t.category_id
JOIN labour_estimates le ON le.id = c.labour_estimate_id
JOIN projects p ON p.id = le.project_id
WHERE btrim(coalesce(t.description, '')) = ''
  AND btrim(coalesce(t.sub_heading, '')) = ''  -- a sub-heading row is meant to have no item
GROUP BY p.id, p.name
ORDER BY 1, 5 DESC;
