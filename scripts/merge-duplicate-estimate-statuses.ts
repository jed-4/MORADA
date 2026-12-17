/**
 * Merge custom estimate statuses named like a built-in (estimates round 9b §4.5).
 *
 *   npx tsx scripts/merge-duplicate-estimate-statuses.ts            # dry run: lists, writes nothing
 *   npx tsx scripts/merge-duplicate-estimate-statuses.ts --apply    # moves estimates, switches duplicates off
 *
 * NOT RUN. For Jed to review, run the dry run on prod, and decide.
 *
 * Some companies added a Field Settings option called "Pricing" or "Review"
 * beside the built-in Pricing and Review, so the chip offered both. For each
 * ACTIVE estimate.status option that is not a built-in key, whose name reads
 * as one of the four WORKING built-ins (Draft, Pricing, Review, Sent — case,
 * spaces and invisible characters ignored), this:
 *   1. moves that company's estimates stored with the option's key to the
 *      built-in key (only the status column; not updated_at, the lock or prices);
 *   2. switches the duplicate option off (is_active = false). The row stays.
 *
 * Left alone on purpose, and listed so you can decide:
 *   - an option named "Approved", "Contracted" or "Archived": those statuses
 *     are only ever set by their actions (Approve, Mark as Contract, Archive),
 *     so moving estimates into them here would skip those actions;
 *   - every other custom option ("Action", "Scope & Categories", "Revise Fdp"…)
 *     with how many estimates sit on it.
 *
 * Idempotent: a second run finds nothing to merge (the duplicates are off and
 * no estimate still carries their key). Every estimate it moves is printed
 * with its project, revision and old → new status. One transaction.
 */
import "dotenv/config";
import pg from "pg";

const APPLY = process.argv.includes("--apply");

const WORKING: Record<string, string> = { draft: "draft", pricing: "pricing", review: "review", sent: "sent" };
const LIFECYCLE_NAMES = new Set(["approved", "contract", "contracted", "archived", "archive"]);
const BUILTIN_KEYS = new Set(["draft", "pricing", "review", "sent", "approved", "contract", "archived"]);
const LEGACY_KEYS = new Set(["working", "locked", "archive", "contracted"]);

const norm = (s: string | null | undefined) =>
  (s ?? "").replace(/[​-‍⁠﻿]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const OPTIONS = `
  SELECT c.id AS company_id, c.name AS company, fo.id, fo.key, fo.name
    FROM field_categories fc
    JOIN companies c ON c.id = fc.company_id
    JOIN field_options fo ON fo.category_id = fc.id AND fo.company_id = fc.company_id
   WHERE fc.key = 'estimate.status' AND fo.is_active = true
   ORDER BY c.name, fo.sort_order`;

const ESTIMATES_ON = `
  SELECT e.id, e.name, e.version, e.status, p.name AS project
    FROM estimates e
    JOIN projects p ON p.id = e.project_id
   WHERE p.company_id = $1 AND e.status = $2
   ORDER BY p.name, e.name, e.version`;

const rev = (v: number | null) => `Rev ${String.fromCharCode(64 + (v ?? 1))}`;

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const host = (() => { try { return new URL(process.env.DATABASE_URL!).hostname; } catch { return "?"; } })();
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    console.log(`${APPLY ? "APPLY" : "DRY RUN"} — database host ${host}\n`);
    const { rows: options } = await client.query(OPTIONS);
    const merges: Array<{ companyId: string; company: string; optionId: string; key: string; name: string; to: string; estimates: any[] }> = [];
    const leftAlone: string[] = [];

    for (const o of options) {
      const k = norm(o.key);
      if (BUILTIN_KEYS.has(k) || LEGACY_KEYS.has(k)) continue; // a built-in's own settings row
      const n = norm(o.name);
      const { rows: on } = await client.query(ESTIMATES_ON, [o.company_id, o.key]);
      if (WORKING[n]) {
        merges.push({ companyId: o.company_id, company: o.company, optionId: o.id, key: o.key, name: o.name, to: WORKING[n], estimates: on });
      } else {
        const why = LIFECYCLE_NAMES.has(n) ? "named like an action-only status — not moved" : "custom";
        leftAlone.push(`  ${o.company} · "${o.name}" (key ${o.key}) · ${on.length} estimate${on.length === 1 ? "" : "s"} · ${why}`);
      }
    }

    console.log(`Duplicates to merge: ${merges.length}`);
    for (const m of merges) {
      console.log(`\n  ${m.company} · option "${m.name}" (key ${m.key}, id ${m.optionId}) → built-in "${m.to}" · ${m.estimates.length} estimate${m.estimates.length === 1 ? "" : "s"}`);
      for (const e of m.estimates) console.log(`    ${e.id}  ${e.project} · ${e.name} · ${rev(e.version)} · "${e.status}" → "${m.to}"`);
    }
    console.log(`\nLeft alone (your call): ${leftAlone.length}`);
    for (const l of leftAlone) console.log(l);

    if (!merges.length) { console.log("\nNothing to merge."); return; }
    if (!APPLY) { console.log("\nNothing written. Check the list, then run again with --apply."); return; }

    await client.query("BEGIN");
    let moved = 0;
    for (const m of merges) {
      const r = await client.query(
        `UPDATE estimates e SET status = $3
           FROM projects p
          WHERE p.id = e.project_id AND p.company_id = $1 AND e.status = $2`,
        [m.companyId, m.key, m.to],
      );
      moved += r.rowCount ?? 0;
      await client.query(
        `UPDATE field_options SET is_active = false, updated_at = now() WHERE id = $1 AND company_id = $2 AND is_active = true`,
        [m.optionId, m.companyId],
      );
      console.log(`  merged "${m.name}" (${m.company}): ${r.rowCount} estimate(s) → "${m.to}", option switched off`);
    }
    await client.query("COMMIT");
    console.log(`\nDone. ${moved} estimate${moved === 1 ? "" : "s"} moved; ${merges.length} option${merges.length === 1 ? "" : "s"} switched off.`);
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
