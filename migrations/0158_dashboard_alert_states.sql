-- 0158 — Alerts & Reminders widget: per-user Snooze 7d / Dismiss.
--
-- One row per person per alert they've snoozed or dismissed. `alert_key`
-- names the thing ("asset_compliance:<id>", "client_invoice:<id>", …);
-- `fingerprint` is what the alert was about when it was dismissed (usually
-- its due date), so a renewed rego or a re-dated invoice comes back on its
-- own instead of staying hidden for ever.
--
-- Additive only: a new table, nothing existing changes.

CREATE TABLE IF NOT EXISTS dashboard_alert_states (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id varchar NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alert_key text NOT NULL,
  fingerprint text,
  snoozed_until timestamp,
  dismissed_at timestamp,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS dashboard_alert_states_user_key_uq
  ON dashboard_alert_states (user_id, alert_key);

CREATE INDEX IF NOT EXISTS dashboard_alert_states_company_idx
  ON dashboard_alert_states (company_id);
