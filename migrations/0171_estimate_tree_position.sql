-- 0171 — Estimates revamp PR 2: fractional ordering for the estimate tree.
--
-- Adds `position` (a fractional-indexing key, compared byte-wise) to groups
-- and lines, and backfills it from today's integer `order` so nothing moves.
-- A move now writes one row: the moved one gets a key between its new
-- neighbours. `order` stays and is derived from position on read
-- (shared/estimateTree.ts withDerivedOrder) for the legacy readers.
--
-- Keys follow fractional-indexing's format: 'a' + 1 base-62 digit for ranks
-- 0..61, 'b' + 2 digits for 62..3843, 'c' + 3 digits beyond. Digits are
-- 0-9A-Za-z, which sort correctly byte-wise. Ranks are per container:
-- groups by parent_group_id, lines by (group_id) for top-level lines and by
-- parent_item_id for sub-items.
--
-- Safe to re-run: it only fills rows whose position is still NULL. Run it
-- before the new code goes live, so the first move finds every row keyed.
-- Additive only. Run on Mac dev, Replit dev and prod BEFORE publishing PR 2.

ALTER TABLE estimate_groups ADD COLUMN IF NOT EXISTS position text;
ALTER TABLE estimate_items  ADD COLUMN IF NOT EXISTS position text;

CREATE OR REPLACE FUNCTION pg_temp.fi_key(n bigint) RETURNS text AS $$
DECLARE
  digits constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  d text := '';
  width int;
  head text;
  v bigint := n;
  i int;
BEGIN
  IF n < 62 THEN width := 1; head := 'a';
  ELSIF n < 3844 THEN width := 2; head := 'b';
  ELSE width := 3; head := 'c';
  END IF;
  FOR i IN 1..width LOOP
    d := substr(digits, (v % 62)::int + 1, 1) || d;
    v := v / 62;
  END LOOP;
  RETURN head || d;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

WITH ranked AS (
  SELECT id, row_number() OVER (
           PARTITION BY estimate_id, parent_group_id
           ORDER BY "order", id
         ) - 1 AS rk
  FROM estimate_groups
)
UPDATE estimate_groups g
   SET position = pg_temp.fi_key(r.rk)
  FROM ranked r
 WHERE g.id = r.id AND g.position IS NULL;

WITH ranked AS (
  SELECT id, row_number() OVER (
           PARTITION BY estimate_id,
                        CASE WHEN parent_item_id IS NULL THEN 'l:' || coalesce(group_id, '') ELSE 'i:' || parent_item_id END
           ORDER BY "order", id
         ) - 1 AS rk
  FROM estimate_items
)
UPDATE estimate_items i
   SET position = pg_temp.fi_key(r.rk)
  FROM ranked r
 WHERE i.id = r.id AND i.position IS NULL;

-- Check: both counts of unpositioned rows should be 0.
SELECT 'groups' AS t, count(*) FILTER (WHERE position IS NULL) AS unpositioned, count(*) AS total FROM estimate_groups
UNION ALL
SELECT 'items', count(*) FILTER (WHERE position IS NULL), count(*) FROM estimate_items;
