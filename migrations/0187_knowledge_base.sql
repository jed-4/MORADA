-- 0187: Knowledge Base (Company area). Every item is a page and any page can
-- hold more pages. Separate from the Operations Library, which is for SOPs
-- with sign-off.
--
--   view_role_ids  NULL = same as the page above (top level: the whole team).
--                  A list = only those roles, and an EMPTY list = admins only.
--                  A page can only narrow what the page above allows.
--   version        goes up on every save, so two people editing the same page
--                  can't silently overwrite each other.
--   deleted_at     deleting a page takes the pages inside it, and can be undone.
--
-- Safe to run twice. Only adds a table. Nothing is changed or deleted.

CREATE TABLE IF NOT EXISTS knowledge_pages (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  parent_id varchar REFERENCES knowledge_pages(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'Untitled',
  content_html text NOT NULL DEFAULT '',
  content_text text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  view_role_ids text[],
  version integer NOT NULL DEFAULT 1,
  created_by_id varchar REFERENCES users(id) ON DELETE SET NULL,
  updated_by_name text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  deleted_at timestamp
);

CREATE INDEX IF NOT EXISTS knowledge_pages_company_idx ON knowledge_pages (company_id);
CREATE INDEX IF NOT EXISTS knowledge_pages_parent_idx ON knowledge_pages (parent_id);
