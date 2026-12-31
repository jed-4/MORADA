-- 0189: Knowledge Base wiki. Needs 0187.
--
--   sort_order    whole numbers -> decimals, so a page can be dropped between
--                 two others without renumbering the rest.
--   audience      who can see it: NULL = same as the page above (a section:
--                 all staff), 'site_office', 'office', or 'custom' (the roles
--                 in view_role_ids). It can only narrow what is above it.
--   knowledge_versions   earlier copies of a page, for History and Restore.
--   knowledge_templates  a company's own page templates.
--   knowledge_settings   which roles count as Office and as Site leads.
--   knowledge_files      uploads, so a file is only served to someone who can
--                        see a page it is on.
--
-- Safe to run twice. Adds columns and tables. Nothing is deleted.

ALTER TABLE knowledge_pages ALTER COLUMN sort_order TYPE double precision;
ALTER TABLE knowledge_pages ADD COLUMN IF NOT EXISTS icon text;
ALTER TABLE knowledge_pages ADD COLUMN IF NOT EXISTS cover_url text;
ALTER TABLE knowledge_pages ADD COLUMN IF NOT EXISTS audience text;
ALTER TABLE knowledge_pages ADD COLUMN IF NOT EXISTS file_names text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS knowledge_versions (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  page_id varchar NOT NULL REFERENCES knowledge_pages(id) ON DELETE CASCADE,
  title text NOT NULL,
  icon text,
  cover_url text,
  content_html text NOT NULL DEFAULT '',
  created_by_id varchar REFERENCES users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knowledge_versions_page_idx ON knowledge_versions (page_id, created_at);

CREATE TABLE IF NOT EXISTS knowledge_templates (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  icon text,
  content_html text NOT NULL DEFAULT '',
  created_by_id varchar REFERENCES users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knowledge_templates_company_idx ON knowledge_templates (company_id);

CREATE TABLE IF NOT EXISTS knowledge_settings (
  company_id varchar PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  office_role_ids text[] NOT NULL DEFAULT '{}',
  site_lead_role_ids text[] NOT NULL DEFAULT '{}',
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_files (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  content_type text NOT NULL,
  size integer NOT NULL DEFAULT 0,
  object_path text NOT NULL,
  uploaded_by_id varchar REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knowledge_files_company_idx ON knowledge_files (company_id);
