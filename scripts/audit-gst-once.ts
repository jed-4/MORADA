/**
 * Which estimates' totals move under round 3's "GST once" rule — and is every
 * Approved / Contracted estimate still frozen? (Round 3 §4; round 5 §20.)
 *
 *   npx tsx scripts/audit-gst-once.ts [--csv <file>]
 *
 * READ ONLY: it SELECTs and writes nothing, so it is safe on production.
 * Needs migration 0174 (estimates.legacy_gst).
 *
 * Round 3: a working estimate (Draft → Sent, Archived) takes GST =
 * round(Ex GST × 10%), once, Total = Ex GST + GST. Only an estimate with a
 * line typed in inc GST can move (by a cent or so). An estimate frozen by
 * 0174 / 0176 (Approved / Contracted before round 3) keeps the old rule.
 *
 * Three lists: open estimates that move (expected); frozen ones that would
 * have moved (shown at the old total — unchanged); and Approved / Contracted
 * estimates that are NOT frozen and differ — approved after round 3 (fine:
 * approved at the new total) or a row 0174 missed by spelling (0176 fixes
 * 'contracted'; anything else listed here needs a look).
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { inArray } from "drizzle-orm";
import { db, pool } from "../server/db";
import * as schema from "../shared/schema";
import { computeEstimateSummary, gstRuleFor } from "../shared/pricing";
import { estimateLifecycle } from "../shared/estimateStatus";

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

  const estimates = await db
    .select({
      id: schema.estimates.id,
      name: schema.estimates.name,
      status: schema.estimates.status,
      version: schema.estimates.version,
      projectId: schema.estimates.projectId,
      projectMarkupPercent: schema.estimates.projectMarkupPercent,
      taxRate: schema.estimates.taxRate,
      legacyGst: schema.estimates.legacyGst,
      approvedAt: schema.estimates.approvedAt,
    })
    .from(schema.estimates);
  const ids = estimates.map((e) => e.id);
  if (!ids.length) {
    console.log("No estimates.");
    await pool.end();
    return;
  }
  const projects = await db
    .select({ id: schema.projects.id, name: schema.projects.name })
    .from(schema.projects)
    .where(inArray(schema.projects.id, Array.from(new Set(estimates.map((e) => e.projectId).filter(Boolean))) as string[]));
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

  type Row = { id: string; project: string; name: string; rev: string; status: string; frozen: boolean; signed: boolean; approvedAt: string; oldGst: number; newGst: number; oldTotal: number; newTotal: number; exGst: number; diff: number };
  const rows: Row[] = [];
  for (const e of estimates) {
    const items = byEstimate.get(e.id) ?? [];
    const opts = { projectMarkupPercent: e.projectMarkupPercent, taxRate: e.taxRate, estimateId: e.id };
    const before = computeEstimateSummary(items, { ...opts, gstRule: "frozen" });
    const after = computeEstimateSummary(items, { ...opts, gstRule: "once" });
    rows.push({
      id: e.id,
      project: projectName.get(e.projectId) ?? "(no project)",
      name: e.name,
      rev: `Rev ${String.fromCharCode(64 + (e.version ?? 1))}`,
      status: e.status ?? "draft",
      frozen: gstRuleFor(e) === "frozen",
      signed: ["approved", "contract"].includes(estimateLifecycle(e.status)),
      approvedAt: e.approvedAt ? new Date(e.approvedAt).toISOString().slice(0, 16) : "—",
      exGst: cents(after.totalExTax),
      oldGst: cents(before.taxAmount),
      newGst: cents(after.taxAmount),
      oldTotal: cents(before.total),
      newTotal: cents(after.total),
      diff: cents(after.total) - cents(before.total),
    });
  }
  rows.sort((a, b) => Number(a.frozen) - Number(b.frozen) || Math.abs(b.diff) - Math.abs(a.diff) || a.project.localeCompare(b.project));

  const moving = rows.filter((r) => !r.frozen && !r.signed && r.diff !== 0);
  // Approved / Contracted but NOT frozen, whose total differs between the
  // rules: either approved after round 3 (approved at the new total — fine)
  // or a row 0174 missed (an older spelling — 0176 fixes 'contracted').
  const signedNotFrozen = rows.filter((r) => !r.frozen && r.signed && r.diff !== 0);
  const frozen = rows.filter((r) => r.frozen && r.diff !== 0);
  console.log(`Estimates checked:                       ${rows.length}`);
  console.log(`Open estimates whose total moves (OK):    ${moving.length}`);
  console.log(`Frozen that would move:                  ${frozen.length} — shown at the old total, unchanged`);
  const print = (r: Row) =>
    console.log(`  ${r.project} · ${r.name} · ${r.rev} · ${r.status} · Ex ${plain(r.exGst)} · GST ${plain(r.oldGst)} → ${plain(r.newGst)} · Total ${plain(r.oldTotal)} → ${plain(r.newTotal)} (${money(r.diff)})  [${r.id}]`);
  console.log(`Approved/Contracted NOT frozen that differ: ${signedNotFrozen.length} — check each (approved after round 3 = fine)\n`);
  if (moving.length) { console.log("MOVES:"); moving.forEach(print); console.log(""); }
  if (signedNotFrozen.length) {
    console.log("APPROVED / CONTRACTED, NOT FROZEN (status as stored · approved at):");
    signedNotFrozen.forEach((r) => { print(r); console.log(`      status "${r.status}" · approved ${r.approvedAt}`); });
    console.log("");
  }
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
