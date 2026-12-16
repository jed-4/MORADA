/**
 * Selection option ⇄ Product Library copying (fix/selection-library-image).
 *
 * Two jobs:
 *
 *  1. Field mapping both ways, in one place, so a field added to one side is
 *     not quietly dropped by the other. "Save to Product Library" used to go
 *     through the generic POST /api/products from the browser and lost the
 *     images, category, specifications, notes and the option → product link.
 *
 *  2. IMAGE FILES ARE COPIED, never shared. Both directions used to copy only
 *     the file path, so an option and a library product pointed at the same
 *     stored object. Deleting the image on either side
 *     (DELETE /api/selection-option-attachments/:id removes the stored object)
 *     broke the other. Each side now gets its own object under its own folder:
 *       uploads/product-library/<uuid>     — library product images
 *       uploads/selection-options/<uuid>   — option images picked from the library
 *
 * The object store is injected so the logic is testable without storage.
 */
import { randomUUID } from "node:crypto";

export type LibraryImageFolder = "product-library" | "selection-options";

export interface ImageStore {
  /** Bytes + content type of a stored object, or null when it does not exist. */
  read(objectPath: string): Promise<{ buffer: Buffer; contentType: string } | null>;
  /** Save under uploads/<folder>/<name>; returns the /objects/company/... path. */
  write(relativeName: string, buffer: Buffer, contentType: string, companyId: string): Promise<string>;
}

export type CopiedImage = { filePath: string; copied: boolean };

/**
 * Copy one stored image into `folder` for `companyId`.
 *
 *  • An external URL (https://…) is not ours to copy and does not depend on
 *    the option or project, so it is kept as is (copied: false).
 *  • A stored object of ANOTHER company is refused — the path is the only
 *    thing that says whose file it is.
 *  • A stored object that can't be read returns null: the caller skips it and
 *    reports it, rather than pointing the library at a file it doesn't own.
 */
export async function copyStoredImage(
  filePath: string,
  companyId: string,
  folder: LibraryImageFolder,
  store: ImageStore,
): Promise<CopiedImage | null> {
  if (!filePath) return null;
  if (!filePath.startsWith("/objects/")) return { filePath, copied: false };
  const m = filePath.match(/^\/objects\/company\/([^/]+)\//);
  if (m && m[1] !== companyId) return null;
  let src: { buffer: Buffer; contentType: string } | null = null;
  try {
    src = await store.read(filePath);
  } catch {
    src = null;
  }
  if (!src) return null;
  const path = await store.write(`uploads/${folder}/${randomUUID()}`, src.buffer, src.contentType, companyId);
  return { filePath: path, copied: true };
}

/** The real store: Replit object storage (or the local disk store in dev). */
export async function objectImageStore(): Promise<ImageStore> {
  const { ObjectStorageService } = await import("../replit_integrations/object_storage/objectStorage");
  const svc = new ObjectStorageService();
  return {
    async read(objectPath) {
      // Same step as the serving route: the bucket is flat, so the company
      // segment comes off before the lookup.
      const flat = objectPath.replace(/^\/objects\/company\/[^/]+\//, "/objects/");
      let file: any;
      try {
        file = await svc.getObjectEntityFile(flat);
      } catch {
        return null;
      }
      const [buffer] = await file.download();
      let contentType = "application/octet-stream";
      try {
        const [meta] = await file.getMetadata();
        if (meta?.contentType) contentType = meta.contentType;
      } catch { /* keep the default */ }
      return { buffer, contentType };
    },
    write(relativeName, buffer, contentType, companyId) {
      return svc.saveObjectEntityAt(relativeName, buffer, contentType, companyId);
    },
  };
}

// ── Field mapping ────────────────────────────────────────────────────────────

const blank = (v: any) => (v === null || v === undefined || (typeof v === "string" && v.trim() === "") ? undefined : v);

/** What a library product takes from a selection option. Money is stripped by the caller per viewer. */
export function productFieldsFromOption(option: any, groupId?: string | null) {
  return {
    name: String(option.name ?? "").trim(),
    brand: blank(option.brand) ?? null,
    sku: blank(option.sku) ?? null,
    description: blank(option.description) ?? null,
    category: blank(option.category) ?? null,
    subcategory: blank(option.subcategory) ?? null,
    ...(groupId ? { groupId } : {}),
    defaultUnitCost: option.unitCost ?? null,
    gstInclusive: option.gstInclusive === true,
    defaultMarkupPercent: option.markupPercent ?? null,
    defaultUnitCharge: option.unitCharge ?? null,
    unitType: option.unitType ?? "ea",
    url: blank(option.url) ?? null,
    notes: blank(option.notes) ?? null,
    specifications: option.specifications && Object.keys(option.specifications).length > 0 ? option.specifications : null,
  };
}

/** The non-money fields an option takes from a library product (pricing is fromProductPricing in routes.ts). */
export function optionFieldsFromProduct(product: any) {
  return {
    name: product.name,
    brand: product.brand ?? undefined,
    sku: product.sku ?? undefined,
    description: product.description ?? undefined,
    category: product.category ?? undefined,
    subcategory: product.subcategory ?? undefined,
    unitType: product.unitType ?? "ea",
    url: product.url ?? undefined,
    notes: product.notes ?? undefined,
    specifications: product.specifications ?? undefined,
  };
}

/**
 * Pick the library group for an option's free-text category: an active group
 * with the same name (case and spacing ignored), else none. Never creates one.
 */
export function matchGroupId(category: string | null | undefined, groups: Array<{ id: string; name: string; isActive?: boolean | null }>): string | null {
  const key = norm(category);
  if (!key) return null;
  const hit = groups.find((g) => g.isActive !== false && norm(g.name) === key);
  return hit?.id ?? null;
}

// ── Duplicates ───────────────────────────────────────────────────────────────

const norm = (s: any) => (typeof s === "string" ? s.trim().toLowerCase().replace(/\s+/g, " ") : "");

/**
 * The library product this option would duplicate, or null.
 *
 *  • The product the option is already linked to (saved before, or picked
 *    from the library), when it is still active.
 *  • Otherwise same name AND the same SKU; when either side has no SKU, the
 *    same brand/supplier; when both have neither, the name alone.
 */
export function findDuplicateProduct<P extends { id: number; name: string; brand?: string | null; sku?: string | null; isActive?: boolean | null; source?: string | null }>(
  option: { name?: string | null; brand?: string | null; sku?: string | null; productId?: number | null },
  products: P[],
): P | null {
  const live = products.filter((p) => p.isActive !== false && (p.source ?? "library") === "library");
  if (option.productId != null) {
    const linked = live.find((p) => p.id === option.productId);
    if (linked) return linked;
  }
  const name = norm(option.name);
  if (!name) return null;
  const sku = norm(option.sku);
  const brand = norm(option.brand);
  for (const p of live) {
    if (norm(p.name) !== name) continue;
    const pSku = norm(p.sku);
    const pBrand = norm(p.brand);
    if (sku && pSku) { if (sku === pSku) return p; continue; }
    if (brand || pBrand) { if (brand === pBrand) return p; continue; }
    return p;
  }
  return null;
}
