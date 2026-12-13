/**
 * Migration 0169 (minutes legacy backfill) against a real Postgres.
 *
 * Runs the migration file inside a transaction on the dev database, checks
 * what it did to rows made for the test, then ROLLS BACK — nothing it does
 * survives, whatever happens.
 *
 * Run with:  npx tsx --env-file=.env server/__tests__/minutes-backfill-0169.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pool } from "../db";

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e: any) { failed++; console.error(`  ✗ ${name}\n      ${e?.message || e}`); }
}

const sql = readFileSync(join(process.cwd(), "migrations/0169_minutes_legacy_backfill.sql"), "utf8");

async function main() {
  console.log("\nMigration 0169 — minutes legacy backfill (rolled back)\n");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const tag = `t0169-${Date.now()}`;
    const ins = async (title: string, attendees: unknown, location = "") => {
      const r = await client.query(
        `INSERT INTO minutes (title, meeting_date, attendees, location, updated_at)
         VALUES ($1, now(), $2::json, $3, '2020-06-15') RETURNING id`,
        [`${tag} ${title}`, JSON.stringify(attendees), location],
      );
      return r.rows[0].id as string;
    };
    const mixed = await ins("mixed", [{ name: "Jed Smith", userId: "u1" }, "Tim, Josh", "Lynne; Ailin\nOwen", "Ben & Karlie Hennessy"]);
    const clean = await ins("clean", ["Ailin", { name: "Ben", contactId: "c1" }]);
    const empty = await ins("empty", []);
    const notArray = await ins("not array", { name: "odd" });

    await client.query(sql);
    await client.query(sql); // a second run changes nothing

    const row = async (id: string) => (await client.query(`SELECT attendees, location, updated_at FROM minutes WHERE id = $1`, [id])).rows[0];

    await test("multi-name strings split in order; objects and couples untouched", async () => {
      assert.deepEqual((await row(mixed)).attendees, [
        { name: "Jed Smith", userId: "u1" }, "Tim", "Josh", "Lynne", "Ailin", "Owen", "Ben & Karlie Hennessy",
      ]);
    });

    await test("rows with nothing to split are left exactly as they were", async () => {
      assert.deepEqual((await row(clean)).attendees, ["Ailin", { name: "Ben", contactId: "c1" }]);
      assert.deepEqual((await row(empty)).attendees, []);
      assert.deepEqual((await row(notArray)).attendees, { name: "odd" });
    });

    await test("updated_at is not touched (lists sort by it)", async () => {
      assert.equal(new Date((await row(mixed)).updated_at).getUTCFullYear(), 2020);
    });

    await test("the prod-only id statements match nothing elsewhere", async () => {
      const r = await client.query(`SELECT count(*)::int AS n FROM minutes WHERE title LIKE $1 AND location LIKE 'On-site%'`, [`${tag}%`]);
      assert.equal(r.rows[0].n, 0);
    });
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
  console.log(`\n${passed} passed, ${failed} failed\n`);
}

main()
  .catch((e) => { console.error("FATAL", e); failed++; })
  .finally(async () => { await pool.end().catch(() => {}); process.exit(failed ? 1 : 0); });
