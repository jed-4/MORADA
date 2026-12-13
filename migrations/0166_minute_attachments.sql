-- 0166 — Meeting minutes: attachments (site photos, markups, PDFs).
--
-- A jsonb list on the minute itself:
--   [{ name, objectPath, mimeType, size, uploadedAt, uploadedById }]
-- Files are uploaded through /api/uploads/file like every other upload and
-- attached with the signed grant it returns. A list on the row, not a table:
-- business-level minutes have no project, so project_files cannot hold them,
-- and nothing else ever reads a minute's attachments.
--
-- Additive only. Existing minutes get an empty list.

ALTER TABLE minutes ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb;
