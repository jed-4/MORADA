/**
 * Take-off page pre-render (§4.6). Run with:
 *   npx tsx server/__tests__/takeoff-renders.test.ts
 * Uses a temp local object store; no database.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const storeDir = mkdtempSync(join(tmpdir(), "takeoff-renders-"));
process.env.LOCAL_OBJECT_STORAGE_DIR = storeDir;
delete process.env.PRIVATE_OBJECT_DIR;

const { PDFDocument, StandardFonts, degrees } = await import("pdf-lib");
const shared = await import("@shared/takeoffRenders");
const svc = await import("../services/takeoffRenders");
const { ObjectStorageService } = await import("../replit_integrations/object_storage");

let passed = 0;
let failed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

async function makePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const a3 = doc.addPage([1190.55, 841.89]);
  a3.drawText("SHEET 1", { x: 80, y: 740, size: 28, font });
  const rotated = doc.addPage([841.89, 1190.55]);
  rotated.setRotation(degrees(90));
  return Buffer.from(await doc.save());
}

await test("render sizes", () => {
  assert.deepEqual(shared.renderSize(1190.55, 841.89, { width: 360 }), { scale: 360 / 1190.55, width: 360, height: 255 });
  const p = shared.renderSize(841.89, 1190.55, { maxSide: 2400 });
  assert.equal(p.height, 2400);
  assert.equal(p.width, 1697);
});

await test("needsRender: missing, other file, old version, dead render; not ready/failed", () => {
  const now = Date.parse("2026-12-14T10:00:00Z");
  const m = { version: shared.TAKEOFF_RENDER_VERSION, status: "ready" as const, sourcePath: "/a", pageCount: 1, pages: [], startedAt: "2026-12-14T09:59:00Z" };
  assert.equal(shared.needsRender(null, "/a", now), true);
  assert.equal(shared.needsRender(m, "/a", now), false);
  assert.equal(shared.needsRender(m, "/b", now), true);
  assert.equal(shared.needsRender({ ...m, version: 0 }, "/a", now), true);
  assert.equal(shared.needsRender({ ...m, status: "failed" }, "/a", now), false);
  assert.equal(shared.needsRender({ ...m, status: "rendering" }, "/a", now), false);
  assert.equal(shared.needsRender({ ...m, status: "rendering", startedAt: "2026-12-14T09:40:00Z" }, "/a", now), true);
});

await test("source path must be the plan's own company", () => {
  assert.equal(svc.ownedSourcePath({ id: "p", companyId: "c1", objectPath: "/objects/company/c1/uploads/x" }), "/objects/uploads/x");
  assert.equal(svc.ownedSourcePath({ id: "p", companyId: "c1", objectPath: "/objects/company/c2/uploads/x" }), null);
  assert.equal(svc.ownedSourcePath({ id: "p", companyId: "c1", objectPath: "/objects/company/c1/../c2/uploads/x" }), null);
  assert.equal(svc.ownedSourcePath({ id: "p", companyId: "c1", objectPath: "https://evil/x.pdf" }), null);
});

await test("renders pages to WebP, rotation-aware", async () => {
  const seen: { n: number; w: number; h: number; thumb: number }[] = [];
  const count = await svc.renderPdfPages(new Uint8Array(await makePdf()), async (pg) => {
    assert.equal(pg.thumb.subarray(8, 12).toString("ascii"), "WEBP");
    assert.equal(pg.preview.subarray(8, 12).toString("ascii"), "WEBP");
    seen.push({ n: pg.pageNumber, w: Math.round(pg.widthPt), h: Math.round(pg.heightPt), thumb: pg.thumbSize.width });
  });
  assert.equal(count, 2);
  // Page 2 is portrait paper with /Rotate 90: it renders (and measures) landscape.
  assert.deepEqual(seen, [{ n: 1, w: 1191, h: 842, thumb: 360 }, { n: 2, w: 1191, h: 842, thumb: 360 }]);
});

const waitFor = async (fn: () => Promise<boolean>, ms = 20000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("timed out");
};

await test("end to end: first ask queues, then ready; delete removes the images", async () => {
  const oss = new ObjectStorageService();
  const objectPath = await oss.uploadObjectEntity(await makePdf(), "application/pdf", "co1");
  const plan = { id: "plan-e2e", companyId: "co1", objectPath };

  const first = await svc.getPlanRenders(plan);
  assert.ok(first.status === "none" || first.status === "rendering");
  await waitFor(async () => (await svc.getPlanRenders(plan)).status === "ready");
  const m = await svc.getPlanRenders(plan);
  assert.equal(m.status, "ready");
  if (m.status !== "ready") return;
  assert.equal(m.pageCount, 2);
  assert.equal(m.pages[0].thumb.path, "/objects/company/co1/uploads/takeoff-renders/plan-e2e/p1-thumb.webp");
  // The serving route strips the company segment and reads the same file.
  const served = await oss.getObjectEntityFile("/objects/uploads/takeoff-renders/plan-e2e/p1-thumb.webp");
  const [bytes] = await served.download();
  assert.equal(bytes.subarray(8, 12).toString("ascii"), "WEBP");

  // A different file on the plan means the old images are stale.
  assert.equal((await svc.getPlanRenders({ ...plan, objectPath: objectPath + "x" })).status, "none");

  await svc.deletePlanRenders(plan.id);
  assert.equal(await oss.readObjectEntityAt("uploads/takeoff-renders/plan-e2e/p1-thumb.webp"), null);
  assert.equal(await svc.readManifest(plan.id), null);
});

await test("another company's file is never read", async () => {
  const oss = new ObjectStorageService();
  const theirs = await oss.uploadObjectEntity(await makePdf(), "application/pdf", "other-co");
  const plan = { id: "plan-xtenant", companyId: "co1", objectPath: theirs };
  svc.queuePlanRender(plan);
  await waitFor(async () => (await svc.readManifest(plan.id))?.status === "failed");
  const m = await svc.readManifest(plan.id);
  assert.equal(m?.pages.length, 0);
  assert.match(m?.error ?? "", /isn't in this company's storage/);
});

await test("fixed-name storage refuses '..'", async () => {
  const oss = new ObjectStorageService();
  await assert.rejects(() => oss.saveObjectEntityAt("uploads/../../.env", Buffer.from("x"), "text/plain", "co1"));
});

rmSync(storeDir, { recursive: true, force: true });
console.log(`takeoff renders: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
