/**
 * Which estimates' totals move when GST is worked out once on Ex GST?
 * (Estimates round 3 §4 — Jed 12-15.)
 *
 *   npx tsx scripts/audit-gst-once.ts [--csv <file>]
 *
 * READ ONLY: it SELECTs and writes nothing, so it is safe on production, and
 * it runs BEFORE or AFTER migration 0174 (it doesn't read estimates.legacy_gst).
 *
 * What changed: an estimate with a line typed in inc GST used to keep the typed
 * inc-GST amount in its total, with GST = total − Ex GST (#189). Now every
 * working estimate (Draft → Sent, Archived) takes GST = round(Ex GST × 10%),
 * once, and Total = Ex GST + GST. Estimates already Approved or Contracted keep
 * the old rule (0174 flags them), so they are listed but marked "frozen — no
 * change". Only estimates with at least one typed inc-GST line can move.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { inArray, isNotNull } from "drizzle-orm";
import { db, pool } from "../server/db";
import * as schema from "../shared/schema";
import { computeEstimateSummary } from "../shared/pricing";

// The pricing columns (same set as server/storage.ts estimatePricingColumns —
// importing storage would run its start-up writes).
const estimatePricingColumns = {
  unitCostExTax: schema.estimateItems.unitCostExTax,
  unitCostIncTax: schema.estimateItems.unitCostIncTax,
  quantity: schema.estimateItems.quantity,
  markupPercent: schema.estimateItems.markupPercent,
  wastagePercent: schema.estimateItems.wastagePercent,
  priceIncTax: schema.estimateItems.priceIncTax,
  taxAmount: schema.estimateItems.taxAmount,
};

const money = (c: number) => `${c < 0 ? "−" : c > 0 ? "+" : ""}$${(Math.abs(c) / 100).toLocaleString("en-AU", { minimumFractionDigits: 2 })}`;
const plain = (c: number) => `$${(c / 100).toLocaleString("en-AU", { minimumFractionDigits: 2 })}`;
const cents = (d: number) => Math.round(d * 100);

async function main() {
  const csvArg = process.argv.indexOf("--csv");
  const csvPath = csvArg >= 0 ? process.argv[csvArg + 1] : null;

  // Only estimates with a typed inc-GST line can differ.
  const typed = await db
    .selectDistinct({ estimateId: schema.estimateItems.estimateId })
    .from(schema.estimateItems)
    .where(isNotNull(schema.estimateItems.unitCostIncTax));
  const ids = typed.map((r) => r.estimateId);
  if (!ids.length) {
    console.log("No estimate has a typed inc-GST line — nothing moves.");
    await pool.end();
    return;
  }

  const estimates = await db
    .select({
      id: schema.estimates.id,
      name: schema.estimates.name,
      status: schema.estimates.status,
      version: schema.estimates.version,
      projectId: schema.estimates.projectId,
      projectMarkupPercent: schema.estimates.projectMarkupPercent,
      taxRate: schema.estimates.taxRate,
    })
    .from(schema.estimates)
    .where(inArray(schema.estimates.id, ids));
  const projects = await db
    .select({ id: schema.projects.id, name: schema.projects.name })
    .from(schema.projects)
    .where(inArray(schema.projects.id, Array.from(new Set(estimates.map((e) => e.projectId)))));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const lines = await db
    .select({ estimateId: schema.estimateItems.estimateId, ...estimatePricingColumns })
    .from(schema.estimateItems)
    .where(inArray(schema.estimateItems.estimateId, ids));
  const byEstimate = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = byEstimate.get(l.estimateId) ?? [];
    arr.push(l);
    byEstimate.set(l.estimateId, arr);
  }

  type Row = { id: string; project: string; name: string; rev: string; status: string; frozen: boolean; oldGst: number; newGst: number; oldTotal: number; newTotal: number; exGst: number; diff: number };
  const rows: Row[] = [];
  for (const e of estimates) {
    const items = byEstimate.get(e.id) ?? [];
    const opts = { projectMarkupPercent: e.projectMarkupPercent, taxRate: e.taxRate, estimateId: e.id };
    const before = computeEstimateSummary(items, { ...opts, gstRule: "frozen" });
    const after = computeEstimateSummary(items, { ...opts, gstRule: "once" });
    const s = String(e.status ?? "").trim().toLowerCase();
    rows.push({
      id: e.id,
      project: projectName.get(e.projectId) ?? "(no project)",
      name: e.name,
      rev: `Rev ${String.fromCharCode(64 + (e.version ?? 1))}`,
      status: e.status ?? "draft",
      frozen: s === "approved" || s === "contract",
      exGst: cents(after.totalExTax),
      oldGst: cents(before.taxAmount),
      newGst: cents(after.taxAmount),
      oldTotal: cents(before.total),
      newTotal: cents(after.total),
      diff: cents(after.total) - cents(before.total),
    });
  }
  rows.sort((a, b) => Number(a.frozen) - Number(b.frozen) || Math.abs(b.diff) - Math.abs(a.diff) || a.project.localeCompare(b.project));

  const moving = rows.filter((r) => !r.frozen && r.diff !== 0);
  const frozen = rows.filter((r) => r.frozen && r.diff !== 0);
  console.log(`Estimates with a typed inc-GST line: ${rows.length}`);
  console.log(`Open estimates whose total moves:   ${moving.length}`);
  console.log(`Approved/Contract that WOULD move:  ${frozen.length} (frozen by 0174 — no change shown)\n`);
  const print = (r: Row) =>
    console.log(`  ${r.project} · ${r.name} · ${r.rev} · ${r.status} · Ex ${plain(r.exGst)} · GST ${plain(r.oldGst)} → ${plain(r.newGst)} · Total ${plain(r.oldTotal)} → ${plain(r.newTotal)} (${money(r.diff)})  [${r.id}]`);
  if (moving.length) { console.log("MOVES:"); moving.forEach(print); console.log(""); }
  if (frozen.length) { console.log("FROZEN (unchanged on screen):"); frozen.forEach(print); }

  if (csvPath) {
    const head = "estimate_id,project,name,rev,status,frozen,ex_gst,old_gst,new_gst,old_total,new_total,diff_cents";
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const body = rows.map((r) => [r.id, esc(r.project), esc(r.name), r.rev, r.status, r.frozen, r.exGst, r.oldGst, r.newGst, r.oldTotal, r.newTotal, r.diff].join(","));
    writeFileSync(csvPath, [head, ...body].join("\n"));
    console.log(`\nCSV: ${csvPath}`);
  }
  await pool.end();
}

main().catch(async (e) => {
  console.error(e);
  await pool.end().catch(() => {});
  process.exit(1);
});
