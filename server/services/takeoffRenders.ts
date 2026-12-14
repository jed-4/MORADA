/**
 * Take-off plan page pre-render (revamp §4.6) — the server half.
 *
 * After a plan is uploaded, a background job renders every page of its PDF
 * to WebP (thumbnail + preview) with pdf.js on @napi-rs/canvas, saves them in
 * object storage beside a manifest, and the client lazy-loads them. A plan
 * from before this existed gets rendered the first time anyone asks for its
 * renders, so there is no backfill to run.
 *
 * One render at a time per process (PDFs can be 50 MB and canvases large), and
 * a plan already queued or rendering is never queued twice.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { ObjectStorageService } from "../replit_integrations/object_storage";
import {
  MAX_RENDERED_PAGES, PREVIEW_MAX_PX, TAKEOFF_RENDER_VERSION, THUMB_WIDTH_PX,
  needsRender, renderSize,
  type RenderedPage, type TakeoffRenderManifest,
} from "@shared/takeoffRenders";

const require = createRequire(import.meta.url);

export interface PlanForRender {
  id: string;
  companyId: string;
  objectPath: string;
}

const renderDir = (planId: string) => `uploads/takeoff-renders/${planId}`;
const manifestName = (planId: string) => `${renderDir(planId)}/manifest.json`;

/**
 * The plan PDF's path, but only when it belongs to the plan's own company.
 * The client supplies objectPath on create, so without this a plan could point
 * the renderer at another company's file.
 */
export function ownedSourcePath(plan: PlanForRender): string | null {
  const prefix = `/objects/company/${plan.companyId}/`;
  if (!plan.objectPath?.startsWith(prefix)) return null;
  const rest = plan.objectPath.slice(prefix.length);
  if (!rest || rest.split("/").some((s) => s === ".." || s === "")) return null;
  return `/objects/${rest}`; // the storage lookup's own form (company segment stripped)
}

let oss: ObjectStorageService | null = null;
const storage = () => (oss ??= new ObjectStorageService());

export async function readManifest(planId: string): Promise<TakeoffRenderManifest | null> {
  try {
    const buf = await storage().readObjectEntityAt(manifestName(planId));
    return buf ? (JSON.parse(buf.toString("utf8")) as TakeoffRenderManifest) : null;
  } catch {
    return null;
  }
}

async function writeManifest(plan: PlanForRender, m: TakeoffRenderManifest) {
  await storage().saveObjectEntityAt(manifestName(plan.id), Buffer.from(JSON.stringify(m)), "application/json", plan.companyId);
}

let pdfjsPromise: Promise<any> | null = null;
function loadPdfjs() {
  // The legacy build is the one pdf.js supports in Node; it finds
  // @napi-rs/canvas itself for its canvas factory.
  return (pdfjsPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs"));
}
const pdfjsAssets = () => {
  const root = dirname(require.resolve("pdfjs-dist/package.json"));
  return {
    standardFontDataUrl: join(root, "standard_fonts") + "/",
    cMapUrl: join(root, "cmaps") + "/",
  };
};

/** Render one PDF (bytes) to WebP pages. Pure of storage — exported for tests. */
export async function renderPdfPages(
  data: Uint8Array,
  onPage: (page: { pageNumber: number; widthPt: number; heightPt: number; thumb: Buffer; thumbSize: { width: number; height: number }; preview: Buffer; previewSize: { width: number; height: number } }) => Promise<void>,
): Promise<number> {
  const pdfjs = await loadPdfjs();
  const { createCanvas } = await import("@napi-rs/canvas");
  const doc = await pdfjs.getDocument({
    data,
    ...pdfjsAssets(),
    cMapPacked: true,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
  }).promise;
  try {
    const count = Math.min(doc.numPages, MAX_RENDERED_PAGES);
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n);
      try {
        const base = page.getViewport({ scale: 1 }); // rotation-aware, as the viewer measures
        const p = renderSize(base.width, base.height, { maxSide: PREVIEW_MAX_PX });
        const viewport = page.getViewport({ scale: p.scale });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx as any, canvas: canvas as any, viewport }).promise;
        const png = await canvas.encode("png");
        const preview = await sharp(png).webp({ quality: 82 }).toBuffer();
        const t = renderSize(base.width, base.height, { width: THUMB_WIDTH_PX });
        const thumb = await sharp(png).resize(t.width, t.height).webp({ quality: 75 }).toBuffer();
        await onPage({
          pageNumber: n,
          widthPt: base.width,
          heightPt: base.height,
          thumb, thumbSize: { width: t.width, height: t.height },
          preview, previewSize: { width: canvas.width, height: canvas.height },
        });
      } finally {
        page.cleanup();
      }
    }
    return doc.numPages;
  } finally {
    await doc.destroy();
  }
}

async function renderPlan(plan: PlanForRender): Promise<void> {
  const source = ownedSourcePath(plan);
  const startedAt = new Date().toISOString();
  const base = { version: TAKEOFF_RENDER_VERSION, sourcePath: plan.objectPath, startedAt };
  if (!source) {
    await writeManifest(plan, { ...base, status: "failed", pageCount: 0, pages: [], error: "Plan file isn't in this company's storage" });
    return;
  }
  await writeManifest(plan, { ...base, status: "rendering", pageCount: 0, pages: [] });
  try {
    const file = await storage().getObjectEntityFile(source);
    const [bytes] = await file.download();
    const pages: RenderedPage[] = [];
    const dir = renderDir(plan.id);
    const pageCount = await renderPdfPages(new Uint8Array(bytes), async (pg) => {
      const thumbPath = await storage().saveObjectEntityAt(`${dir}/p${pg.pageNumber}-thumb.webp`, pg.thumb, "image/webp", plan.companyId);
      const previewPath = await storage().saveObjectEntityAt(`${dir}/p${pg.pageNumber}-preview.webp`, pg.preview, "image/webp", plan.companyId);
      pages.push({
        pageNumber: pg.pageNumber, widthPt: pg.widthPt, heightPt: pg.heightPt,
        thumb: { path: thumbPath, ...pg.thumbSize },
        preview: { path: previewPath, ...pg.previewSize },
      });
    });
    await writeManifest(plan, { ...base, status: "ready", pageCount, pages, finishedAt: new Date().toISOString() });
    console.log(`[takeoff-render] plan ${plan.id}: ${pages.length}/${pageCount} pages in ${Date.now() - new Date(startedAt).getTime()}ms`);
  } catch (e: any) {
    console.error(`[takeoff-render] plan ${plan.id} failed:`, e);
    await writeManifest(plan, { ...base, status: "failed", pageCount: 0, pages: [], error: String(e?.message ?? e).slice(0, 300) }).catch(() => {});
  }
}

// ── The queue: one at a time, no duplicates ────────────────────────────────
const queued = new Map<string, PlanForRender>();
let running: string | null = null;

async function drain() {
  if (running) return;
  const next = queued.values().next();
  if (next.done) return;
  const plan = next.value;
  queued.delete(plan.id);
  running = plan.id;
  try { await renderPlan(plan); } finally {
    running = null;
    setImmediate(drain);
  }
}

/** Queue a render; returns at once. Safe to call repeatedly. */
export function queuePlanRender(plan: PlanForRender): void {
  if (running === plan.id) return;
  queued.set(plan.id, { id: plan.id, companyId: plan.companyId, objectPath: plan.objectPath });
  setImmediate(drain);
}

/**
 * The renders for a plan, queueing a render when there are none (an older
 * plan), they're for a different file, or an earlier render died mid-way.
 */
export async function getPlanRenders(plan: PlanForRender): Promise<TakeoffRenderManifest | { status: "none" }> {
  const m = await readManifest(plan.id);
  if (needsRender(m, plan.objectPath) && !queued.has(plan.id) && running !== plan.id) {
    queuePlanRender(plan);
  }
  if (!m || m.sourcePath !== plan.objectPath) return { status: "none" };
  return m;
}

/** Remove a deleted plan's images and manifest (best-effort). */
export async function deletePlanRenders(planId: string): Promise<void> {
  const m = await readManifest(planId);
  const dir = renderDir(planId);
  const names = [manifestName(planId)];
  for (const p of m?.pages ?? []) names.push(`${dir}/p${p.pageNumber}-thumb.webp`, `${dir}/p${p.pageNumber}-preview.webp`);
  await Promise.all(names.map((n) => storage().deleteObjectEntityAt(n)));
}
