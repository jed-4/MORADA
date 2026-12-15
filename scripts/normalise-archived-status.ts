/**
 * One archived status (estimates round 3 §5).
 *
 *   npx tsx scripts/normalise-archived-status.ts            # dry run: lists, writes nothing
 *   npx tsx scripts/normalise-archived-status.ts --apply    # rewrites them to "archived"
 *
 * Some companies had an "Archive" status beside "Archived". Estimates in
 * "Archive" showed under In progress and counted as Active (10 Wilson: 3 Active,
 * 1 Archived — should be 0 and 4). The app now reads "archive" as archived
 * (shared/estimateStatus.ts), and this script makes the rows say so too.
 *
 * Matches any spelling of archive/archived that isn't exactly "archived"
 * ("Archive", "ARCHIVED", " archived "). Idempotent: a second run finds nothing.
 * Every affected estimate id is printed, with its project and old status.
 * Only the estimates' status changes — not updated_at, the lock, or prices.
 * Field Settings options are left alone (the pill already shows "Archived").
 */
import "dotenv/config";
import pg from "pg";

const APPLY = process.argv.includes("--apply");

const FIND = `
  SELECT e.id, e.name, e.version, e.status, p.name AS project, p.company_id
    FROM estimates e
    LEFT JOIN projects p ON p.id = e.project_id
   WHERE lower(trim(e.status)) IN ('archive', 'archived')
     AND e.status <> 'archived'
   ORDER BY p.name, e.name, e.version`;

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query(FIND);
    console.log(`${APPLY ? "APPLY" : "DRY RUN"} — estimates whose status becomes "archived": ${rows.length}\n`);
    for (const r of rows) {
      const rev = `Rev ${String.fromCharCode(64 + (r.version ?? 1))}`;
      console.log(`  ${r.id}  ${r.project ?? "(no project)"} · ${r.name} · ${rev} · "${r.status}" → "archived"`);
    }
    if (!rows.length) {
      console.log("Nothing to change.");
      return;
    }
    if (!APPLY) {
      console.log("\nNothing written. Check the list, then run again with --apply.");
      return;
    }
    await client.query("BEGIN");
    const ids = rows.map((r) => r.id);
    const res = await client.query(
      `UPDATE estimates SET status = 'archived'
        WHERE id = ANY($1::varchar[])
          AND lower(trim(status)) IN ('archive', 'archived')
          AND status <> 'archived'`,
      [ids],
    );
    await client.query("COMMIT");
    console.log(`\nUpdated ${res.rowCount} estimate${res.rowCount === 1 ? "" : "s"}. Affected ids:`);
    console.log(ids.join("\n"));
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
