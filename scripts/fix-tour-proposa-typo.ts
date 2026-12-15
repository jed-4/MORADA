/**
 * Round 3 §19: a Contingency line's note reads "factored into tour proposa".
 * The words are line text (copied between estimates), not app copy, so the
 * fix is data. Dry run by default; --apply rewrites it. Idempotent.
 *
 *   npx tsx scripts/fix-tour-proposa-typo.ts [--apply]
 */
import "dotenv/config";
import pg from "pg";

const APPLY = process.argv.includes("--apply");
const TABLES = ["estimate_items", "price_list_items"] as const;
const BAD = "tour proposa ";
const GOOD = "your proposal ";

async function main() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    for (const t of TABLES) {
      const { rows } = await client.query(`SELECT id FROM ${t} WHERE description LIKE '%' || $1 || '%'`, [BAD]);
      console.log(`${APPLY ? "APPLY" : "DRY RUN"} ${t}: ${rows.length}`);
      rows.forEach((r) => console.log(`  ${r.id}`));
      if (APPLY && rows.length) {
        const res = await client.query(`UPDATE ${t} SET description = replace(description, $1, $2) WHERE description LIKE '%' || $1 || '%'`, [BAD, GOOD]);
        console.log(`  updated ${res.rowCount}`);
      }
    }
  } finally {
    await client.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
