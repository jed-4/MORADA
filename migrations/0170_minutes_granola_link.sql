-- 0170 — link one legacy minute to its Granola note (data only).
--
-- "22 Boanyo - Partial OC walkthrough with inspector 17 Nov 2026"
-- (e03b58d0…) says it came from Granola but holds no link. The Granola note
-- from that walk-through (17 Nov 2026, partial OC with the certifier) is
-- not_2zamc8amslqdqn. The minute's Source field reads recording_url, so it
-- now opens the original.
--
-- Guarded: only while that minute still has no recording link. Safe to run
-- twice. Does not touch updated_at. Prod only matters; elsewhere it is a no-op.

UPDATE minutes
SET recording_url = 'https://notes.granola.ai/d/not_2zamc8amslqdqn'
WHERE id = 'e03b58d0-4026-48df-87a5-efb783643a7a'
  AND coalesce(btrim(recording_url), '') = '';
