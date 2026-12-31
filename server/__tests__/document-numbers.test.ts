/**
 * Document numbers: the format, and handing them out safely.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file-if-exists=.env server/__tests__/document-numbers.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import { eq, inArray } from "drizzle-orm";
import * as schema from "@shared/schema";
import {
  DOCUMENT_TYPES, DOCUMENT_TYPE_INFO, cleanOverride, defaultRule, formatNumber, numberSettingsProblem, numberStem,
  numberWithRevision, resolveNumberSettings, sequenceIn, supplierLetter, supplierRfqNumber,
} from "@shared/documentNumbers";
import { documentFileName } from "@shared/documentFileName";
import { extractPONumbers, poKind, poNumberKey } from "@shared/poNumber";
import { db, pool } from "../db";
import { storage } from "../storage";
import { numberWaitingDefects } from "../services/defects";
import {
  DocumentNumberError, JobNumberRequiredError, createNumbered, getNumberSettingsView, overrideNumber, peekNumber,
  saveNumberSettings, searchDocuments,
} from "../services/documentNumbers";

let passed = 0;
const failures: string[] = [];
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { failures.push(name); console.log(`  ✗ ${name}\n      ${err?.message}`); }
}

// ── the format ──────────────────────────────────────────────────────────────
await test("every type gives the standard number for job 6702", () => {
  const s = resolveNumberSettings(null);
  const got = DOCUMENT_TYPES.map((t) => formatNumber(numberStem(s[t], "6702"), 1, s[t].padding));
  assert.deepEqual(got, [
    "6702-EST-001", "6702-PROP-001", "6702-RFQ-001", "6702-SEL-001", "6702-PO-001", "6702-SPO-001", "6702-SUB-001",
    "6702-VO-001", "6702-CI-001", "6702-CN-001", "BILL-001", "6702-DEF-001", "6702-RFI-001", "6702-MIN-001",
  ]);
  assert.equal(numberSettingsProblem(s), null);
});
await test("a sequence is read whatever its padding or suffix, but never from the old year format", () => {
  assert.equal(sequenceIn("6702-CI-05", "6702-CI-"), 5);
  assert.equal(sequenceIn("4504-VO-011-7c51", "4504-VO-"), 11);
  assert.equal(sequenceIn("4504-VO-011-1616", "4504-VO-"), 11);
  assert.equal(sequenceIn("BILL-2175", "BILL-"), 2175);
  assert.equal(sequenceIn("PO-2026-162", "PO-"), null);
  assert.equal(sequenceIn("16702-CI-05", "6702-CI-"), null);
  assert.equal(sequenceIn("6702-CI-1234567", "6702-CI-"), null);
});
await test("revisions and supplier letters go after the number", () => {
  assert.equal(numberWithRevision("6702-EST-001", 1), "6702-EST-001");
  assert.equal(numberWithRevision("6702-EST-001", 2), "6702-EST-001 Rev B");
  assert.equal(supplierRfqNumber("6702-RFQ-001", "A"), "6702-RFQ-001-A");
  assert.equal(supplierRfqNumber("30 G-RFQ-007", null), "30G-RFQ-007");
  assert.deepEqual([1, 26, 27].map(supplierLetter), ["A", "Z", "AA"]);
});
await test("bad settings are refused", () => {
  const s = resolveNumberSettings(null);
  assert.match(numberSettingsProblem({ ...s, variation: { ...s.variation, prefix: "V O" } })!, /Variations/);
  assert.match(numberSettingsProblem({ ...s, variation: { ...s.variation, prefix: "CI" } })!, /can't share/);
  assert.match(numberSettingsProblem({ ...s, bill: { ...s.bill, scope: "project" } })!, /company-wide/);
  assert.ok("error" in cleanOverride("6702 & 1"));
  assert.deepEqual(cleanOverride(" 6702-CI-014 "), { number: "6702-CI-014" });
});
await test("PDF names carry the number once", () => {
  assert.equal(documentFileName({ project: "30 Golfers Parade, Gerringong", number: "6702-VO-001", type: "VO" }), "30-Golfers-6702-VO-001.pdf");
  assert.equal(documentFileName({ project: "30 Golfers Parade", number: "30 G-RFQ-007", type: "RFQ" }), "30-Golfers-RFQ-007.pdf");
});
await test("a supplier's invoice quoting a new PO number is still matched", () => {
  assert.deepEqual(extractPONumbers("Your order 6702-SPO-001, thanks"), [poNumberKey("6702-SPO-001")]);
  assert.deepEqual(extractPONumbers("PO: 6702 PO 1"), [poNumberKey("6702-PO-001")]);
  assert.deepEqual(extractPONumbers("po 2026/111"), [poNumberKey("PO-2026-111")]);
  assert.notEqual(poNumberKey("6702-PO-001"), poNumberKey("6703-PO-001"));
  assert.notEqual(poNumberKey("6702-PO-001"), poNumberKey("6702-SPO-001"));
});

// ── handing them out ────────────────────────────────────────────────────────
const tag = `numtest-${Date.now()}`;
const [company] = await db.insert(schema.companies).values({ name: tag } as any).returning();
const [other] = await db.insert(schema.companies).values({ name: `${tag}-b` } as any).returning();
const project = async (companyId: string, name: string, jobNumber: string | null) =>
  (await db.insert(schema.projects).values({ companyId, name, jobNumber } as any).returning())[0];
const job = await project(company.id, "30 Golfers Parade", "6702");
const noJob = await project(company.id, "No job yet", null);
const foreign = await project(other.id, "Someone else's", "6702");
const c = company.id;
const [user] = await db.insert(schema.users).values({ companyId: c, username: tag, email: `${tag}@example.com`, userCategory: "team" } as any).returning();
const variation = (projectId: string, override?: string, companyId = c) =>
  createNumbered("variation", { companyId, projectId, override }, async (tx, variationNumber) =>
    (await tx.insert(schema.variations).values({ projectId, variationNumber, name: "V" } as any).returning())[0]);
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as any; } };

await test("20 saves at once get 20 different numbers, in one run", async () => {
  const rows = await Promise.all(Array.from({ length: 20 }, () => variation(job.id)));
  assert.deepEqual(rows.map((r) => r.variationNumber).sort(),
    Array.from({ length: 20 }, (_, i) => `6702-VO-${String(i + 1).padStart(3, "0")}`));
});
await test("a save that fails doesn't burn a number, and looking doesn't either", async () => {
  await code(createNumbered("variation", { companyId: c, projectId: job.id }, async () => { throw new Error("no"); }));
  assert.equal(await peekNumber("variation", c, job.id), "6702-VO-021");
  assert.equal(await peekNumber("variation", c, job.id), "6702-VO-021");
  assert.equal((await variation(job.id)).variationNumber, "6702-VO-021");
});
await test("another company with the same job number has its own run", async () => {
  assert.equal((await variation(foreign.id, undefined, other.id)).variationNumber, "6702-VO-001");
  assert.ok((await code(variation(foreign.id))) instanceof DocumentNumberError, "a foreign project must be refused");
});
await test("a project with no job number is blocked", async () => {
  assert.ok((await code(variation(noJob.id))) instanceof JobNumberRequiredError);
});
await test("new numbers carry on past old ones with other padding", async () => {
  await db.insert(schema.clientInvoices).values({ companyId: c, projectId: job.id, name: "Old", invoiceNumber: "6702-CI-13", invoiceDate: new Date(), dueDate: new Date() } as any);
  assert.equal(await peekNumber("client_invoice", c, job.id), "6702-CI-014");
});
await test("a typed-in number: taken ones refused, used ones skipped, only drafts can change", async () => {
  const e = await code(variation(job.id, "6702-VO-003"));
  assert.equal(e?.message, "6702-VO-003 is already used");
  const v = await variation(job.id, "6702-VO-030");
  assert.equal(await peekNumber("variation", c, job.id), "6702-VO-031");
  assert.equal(await overrideNumber("variation", v.id, c, "6702-VO-040"), "6702-VO-040");
  assert.equal((await code(overrideNumber("variation", v.id, other.id, "X-1")))?.status, 404);
  await db.update(schema.variations).set({ status: "approved" }).where(eq(schema.variations.id, v.id));
  assert.match((await code(overrideNumber("variation", v.id, c, "6702-VO-041")))?.message, /locked/);
});
await test("settings change the next document, and the next bill number can't go backwards", async () => {
  await db.insert(schema.bills).values({ companyId: c, billNumber: "BILL-2175", billDate: new Date(), dueDate: new Date() } as any);
  const ensure = () => storage.updateSystemConfiguration(c, {});
  const { settings, sampleJob, nextNumbers } = await getNumberSettingsView(c);
  assert.equal(sampleJob?.jobNumber, "6702");
  assert.equal(nextNumbers.bill, 2176);
  settings.variation = { ...defaultRule("variation"), prefix: "VAR", padding: 4 };
  await saveNumberSettings(c, { settings }, ensure);
  assert.equal(await peekNumber("variation", c, job.id), "6702-VAR-0001");
  assert.match((await code(saveNumberSettings(c, { settings, nextNumbers: { bill: 2175 } }, ensure)))?.message, /BILL-2175 is already used/);
  await saveNumberSettings(c, { settings, nextNumbers: { bill: 3000 } }, ensure);
  assert.equal(await peekNumber("bill", c, null), "BILL-3000");
  assert.equal(await peekNumber("bill", other.id, null), "BILL-001");
});
await test("⌘K finds by full number, part number and project, within the company and what the user may see", async () => {
  const all = new Set(DOCUMENT_TYPES);
  const nums = async (q: string, allowed = all, who = c) => (await searchDocuments(who, q, allowed)).map((h) => h.number);
  assert.equal((await nums("6702-CI-13"))[0], "6702-CI-13");
  assert.equal((await nums("vo-003"))[0], "6702-VO-003");
  assert.ok((await nums("Golfers")).length > 0);
  assert.deepEqual(await nums("CI-13", new Set(["variation"] as const) as any), []);
  assert.deepEqual(await nums("CI-13", all, other.id), []);
});
await test("suppliers on an RFQ are lettered in order; older RFQs stay as they are", async () => {
  const make = (rfqNumber: string) => storage.createRFQ({ companyId: c, projectId: job.id, title: "T", rfqNumber, description: "D", ownerId: user.id, ownerName: "T", createdBy: user.id, createdByName: "T" } as any);
  const rfq = await make("6702-RFQ-001");
  await storage.addRfqChildren(rfq.id, [], [{ supplierName: "One" }, { supplierName: "Two" }] as any);
  await storage.createRFQRecipient({ rfqId: rfq.id, supplierName: "Three" } as any);
  assert.deepEqual((await storage.getRFQRecipients(rfq.id)).map((r) => [r.supplierName, r.letter]).sort(), [["One", "A"], ["Three", "C"], ["Two", "B"]]);
  const old = await make("30 G-RFQ-007");
  await db.insert(schema.rfqRecipients).values({ rfqId: old.id, supplierName: "Old" } as any);
  assert.equal((await storage.createRFQRecipient({ rfqId: old.id, supplierName: "New" } as any)).letter, null);
});
await test("⌘K leaves out projects the person hasn't been given", async () => {
  const all = new Set(DOCUMENT_TYPES);
  assert.deepEqual(await searchDocuments(c, "6702-VO-003", all, "someone-else", new Set()), []);
  assert.equal((await searchDocuments(c, "6702-VO-003", all, "someone-else", new Set([job.id])))[0]?.number, "6702-VO-003");
});
await test("defects raised without a job number wait, then are numbered in order", async () => {
  const [late] = await db.insert(schema.projects).values({ name: "Late Job", companyId: c, ownerId: user.id } as any).returning();
  const raise = async (title: string) => (await db.insert(schema.defects).values({ projectId: late.id, companyId: c, title, createdById: user.id } as any).returning())[0];
  await raise("First"); await raise("Second");
  await db.update(schema.projects).set({ jobNumber: "6799" }).where(eq(schema.projects.id, late.id));
  assert.equal(await numberWaitingDefects(c, late.id), 2);
  const rows = await db.select({ n: schema.defects.defectNumber }).from(schema.defects).where(eq(schema.defects.projectId, late.id));
  assert.deepEqual(rows.map((r) => r.n).sort(), ["6799-DEF-001", "6799-DEF-002"]);
  assert.equal(await numberWaitingDefects(c, late.id), 0);
});
await test("PO list tabs: site, sub and ordinary POs", () => {
  assert.equal(poKind({ poType: "site", isSubPo: true }), "site");
  assert.equal(poKind({ poType: "main", isSubPo: true }), "sub");
  assert.equal(poKind({ poType: "main", isSubPo: null }), "po");
});
await test("the labels exist for every type", () => {
  for (const t of DOCUMENT_TYPES) assert.ok(DOCUMENT_TYPE_INFO[t].label);
});

// Only what this file made.
for (const cid of [c, other.id]) {
  const ids = (await db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.companyId, cid))).map((p) => p.id);
  await db.delete(schema.rfqs).where(eq(schema.rfqs.companyId, cid));
  await db.delete(schema.bills).where(eq(schema.bills.companyId, cid));
  await db.delete(schema.clientInvoices).where(eq(schema.clientInvoices.companyId, cid));
  if (ids.length) await db.delete(schema.projects).where(inArray(schema.projects.id, ids));
  await db.delete(schema.users).where(eq(schema.users.companyId, cid));
  await db.delete(schema.companies).where(eq(schema.companies.id, cid)).catch(() => undefined);
}
await pool.end();
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
