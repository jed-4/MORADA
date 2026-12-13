-- 0168 — Files attached to a note.
--
-- Notes → 📎 (or dropping a file on a note) uploads to object storage with the
-- presigned flow note images already use; this row ties the file to its note.
-- Reads go through the note's own visibility check (server/routes.ts,
-- /api/notes/:id/attachments). Deleting the note deletes its rows.
-- New table only; safe to re-run.

CREATE TABLE IF NOT EXISTS note_attachments (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id varchar NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  company_id varchar NOT NULL,
  file_name text NOT NULL,
  object_path text NOT NULL,
  file_size integer,
  mime_type text,
  uploaded_by_id varchar REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS note_attachments_note_id_idx ON note_attachments (note_id);
