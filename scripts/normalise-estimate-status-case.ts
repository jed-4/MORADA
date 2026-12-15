/**
 * One spelling per estimate status (estimates round 6 §9).
 *
 *   npx tsx scripts/normalise-estimate-status-case.ts            # dry run: lists, writes nothing
 *   npx tsx scripts/normalise-estimate-status-case.ts --apply    # rewrites them
 *
 * Some estimates store a status in another case or with stray characters
 * ("REVIEW", " Review", "Review" + a zero-width space). The app now reads them
 * all as the one status (shared/estimateStatus.ts normaliseStatusText); this
 * script makes the rows say so too, so nothing else keyed on the raw text
 * (reports, exports, SQL) sees two.
 *
 * Rewrites a row only when its cleaned-up text IS one of the statuses
 * (draft, pricing, review, sent, approved, contract, archived) or a legacy
 * spelling of one ("Contracted" → contract, "Archive" → archived). Custom
 * Field Settings statuses are listed under "left alone" and never changed.
 * Idempotent: a second run finds nothing. Every affected id is printed.
 * Only the status column changes — not updated_at, the lock or prices.
 */
import "dotenv/config";
import pg from "pg";
import { ESTIMATE_STATUSES, canonicalEstimateStatus } from "../shared/estimateStatus";

const APPLY = process.argv.includes("--apply");
const KNOWN = new Set<string>(ESTIMATE_STATUSES.map((s) => s.key));

/** What the row should say, or null to leave it (already right, or custom). */
export function statusFix(raw: string | null | undefined): string | null {
  const canonical = canonicalEstimateStatus(raw);
  if (!KNOWN.has(canonical)) return null;
  return raw === canonical ? null : canonical;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query(`
      SELECT e.id, e.name, e.version, e.status, p.name AS project
        FROM estimates e
        LEFT JOIN projects p ON p.id = e.project_id
       WHERE e.status IS NULL
          OR e.status NOT IN ('draft', 'pricing', 'review', 'sent', 'approved', 'contract', 'archived')
       ORDER BY p.name, e.name, e.version`);
    const fixes = rows
      .map((r) => ({ ...r, to: statusFix(r.status) }))
      .filter((r) => r.to !== null);
    const custom = rows.filter((r) => statusFix(r.status) === null && r.status != null);

    console.log(`${APPLY ? "APPLY" : "DRY RUN"} — estimates whose status is rewritten: ${fixes.length}\n`);
    for (const r of fixes) {
      const rev = `Rev ${String.fromCharCode(64 + (r.version ?? 1))}`;
      console.log(`  ${r.id}  ${r.project ?? "(no project)"} · ${r.name} · ${rev} · ${JSON.stringify(r.status)} → "${r.to}"`);
    }
    if (custom.length) {
      console.log(`\nLeft alone (custom Field Settings statuses): ${custom.length}`);
      for (const r of custom) console.log(`  ${r.id}  ${r.project ?? "(no project)"} · ${r.name} · ${JSON.stringify(r.status)}`);
    }
    if (!fixes.length) {
      console.log("\nNothing to change.");
      return;
    }
    if (!APPLY) {
      console.log("\nNothing written. Check the list, then run again with --apply.");
      return;
    }
    await client.query("BEGIN");
    let n = 0;
    for (const r of fixes) {
      // Only if it still says what we read — never overwrite a change made since.
      const res = await client.query(`UPDATE estimates SET status = $2 WHERE id = $1 AND status IS NOT DISTINCT FROM $3`, [r.id, r.to, r.status]);
      n += res.rowCount ?? 0;
    }
    await client.query("COMMIT");
    console.log(`\nUpdated ${n} estimate${n === 1 ? "" : "s"}. Affected ids:`);
    console.log(fixes.map((r) => r.id).join("\n"));
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.includes("normalise-estimate-status-case")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
