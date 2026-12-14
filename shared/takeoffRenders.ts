/**
 * Pre-rendered take-off plan pages (revamp §4.6).
 *
 * Each uploaded plan PDF is rendered once on the server to two WebP images per
 * page — a small thumbnail for the Plans tab and the page picker, and a
 * preview the viewer shows while pdf.js loads the real page. The images only
 * ever stand in for the PDF on screen: measuring still uses the page size
 * pdf.js reports, so nothing about scale or geometry depends on them.
 *
 * The manifest lives in object storage beside the images, so this needs no
 * database column.
 */

export const TAKEOFF_RENDER_VERSION = 1;
/** Thumbnail width in px — 2× the Plans tab's tile, so it's sharp on retina. */
export const THUMB_WIDTH_PX = 360;
/** Preview's longest side in px. */
export const PREVIEW_MAX_PX = 2400;
/** Past this many pages only the first N are rendered; the rest use pdf.js. */
export const MAX_RENDERED_PAGES = 150;

export interface RenderedImage {
  /** /objects/company/<id>/... — served by the normal object route. */
  path: string;
  width: number;
  height: number;
}

export interface RenderedPage {
  pageNumber: number;
  /** Rotation-aware page width/height in PDF points (viewport at scale 1). */
  widthPt: number;
  heightPt: number;
  thumb: RenderedImage;
  preview: RenderedImage;
}

export type RenderStatus = "rendering" | "ready" | "failed";

export interface TakeoffRenderManifest {
  version: number;
  status: RenderStatus;
  /** The plan PDF this was made from — a different objectPath means stale. */
  sourcePath: string;
  pageCount: number;
  pages: RenderedPage[];
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

/** What GET .../renders returns: the manifest, or "not yet". */
export type TakeoffRendersResponse =
  | { status: "none" }
  | TakeoffRenderManifest;

/** Pixel size for a page of widthPt × heightPt scaled to a target width / longest side. */
export function renderSize(widthPt: number, heightPt: number, opts: { width?: number; maxSide?: number }): { scale: number; width: number; height: number } {
  const w = Math.max(1, widthPt);
  const h = Math.max(1, heightPt);
  const scale = opts.width ? opts.width / w : (opts.maxSide ?? PREVIEW_MAX_PX) / Math.max(w, h);
  return { scale, width: Math.round(w * scale), height: Math.round(h * scale) };
}

/** A "rendering" manifest older than this is from a process that died. */
export const STALE_RENDERING_MS = 10 * 60 * 1000;

/** Should the server (re)render this plan? */
export function needsRender(
  manifest: TakeoffRenderManifest | null,
  sourcePath: string,
  now: number = Date.now(),
): boolean {
  if (!manifest) return true;
  if (manifest.version !== TAKEOFF_RENDER_VERSION) return true;
  if (manifest.sourcePath !== sourcePath) return true;
  if (manifest.status === "rendering") return now - new Date(manifest.startedAt).getTime() > STALE_RENDERING_MS;
  return false; // ready, or failed (don't retry a broken PDF on every view)
}

/** The rendered page, if this manifest is usable for it. */
export function renderedPage(
  renders: TakeoffRendersResponse | null | undefined,
  pageNumber: number,
): RenderedPage | null {
  if (!renders || renders.status !== "ready") return null;
  return renders.pages.find((p) => p.pageNumber === pageNumber) ?? null;
}
