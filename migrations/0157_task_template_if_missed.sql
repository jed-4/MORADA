-- Operational task repeats made on the day (feat/task-repeats-daily).
--
-- if_missed:  'carry' (default) moves yesterday's unfinished repeat to today,
--             so a person only ever has one; 'skip' drops an untouched missed
--             one and makes today's fresh.
-- repeat_mode: 'schedule' (default, today's behaviour) repeats on its days;
--             'after_done' makes the next one a set gap after the last is done.
--
-- Defaults keep every existing template behaving as it does now. Idempotent.
-- Apply to PROD and Replit-dev BEFORE deploying the code: template reads and
-- the daily repeat job name these columns.

ALTER TABLE task_templates
  ADD COLUMN IF NOT EXISTS if_missed text NOT NULL DEFAULT 'carry',
  ADD COLUMN IF NOT EXISTS repeat_mode text NOT NULL DEFAULT 'schedule';
