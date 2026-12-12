-- 0163 — Labour cost roles + labour forecasting (Budget → Forecast).
--
-- labour_cost_roles: a company's named labour roles (Carpenter, Site
-- Supervisor…) with an hourly COST rate in cents ex GST. Archived, never
-- deleted, so old assignments keep a name.
--
-- cost_codes.labour_role_id: the role a labour cost code is costed at.
--
-- project_labour_forecasts: per project + labour cost code, an optional role
-- override and the forecaster's input — % complete OR remaining hours (the
-- one last typed; the other is derived from hours spent).
--
-- Additive only. Run on prod + Replit-dev BEFORE publishing.

CREATE TABLE IF NOT EXISTS labour_cost_roles (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  hourly_rate_cents integer NOT NULL DEFAULT 0,
  is_archived boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS labour_cost_roles_company_idx ON labour_cost_roles (company_id);

ALTER TABLE cost_codes ADD COLUMN IF NOT EXISTS labour_role_id varchar REFERENCES labour_cost_roles(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS project_labour_forecasts (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id varchar NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  cost_code_id varchar NOT NULL REFERENCES cost_codes(id) ON DELETE CASCADE,
  labour_role_id varchar REFERENCES labour_cost_roles(id) ON DELETE SET NULL,
  percent_complete numeric(5, 2),
  remaining_hours numeric(10, 2),
  updated_at timestamp NOT NULL DEFAULT now(),
  updated_by_id varchar REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS project_labour_forecasts_project_code ON project_labour_forecasts (project_id, cost_code_id);
