/**
 * Selections ⇄ Product Library images (fix/selection-library-image).
 *
 *  • Save to library with 0, 1 and several images: the files are COPIED into
 *    uploads/product-library/, order kept (first image stays first), and the
 *    other fields come across (category→group, specifications, notes, link).
 *  • The source option's image deleted, then the option, then the selection:
 *    the library image still loads.
 *  • Library → selection: images copied into uploads/selection-options/, and
 *    deleting the option's copy leaves the library image loading.
 *  • Duplicate: a second save answers 409; "update" updates in place and
 *    replaces the images; "new" makes a second product.
 *  • Another company: 404.
 *
 * Boots the real routes with strict auth (NODE_ENV=test) against the DEV
 * database, in one throwaway company that is deleted again. Images go to a
 * throwaway local object store.
 *
 * Run with:
 *   NODE_ENV=test LOCAL_OBJECT_STORAGE_DIR=/tmp/sel-lib-objects \
 *     npx tsx --env-file=.env server/__tests__/selection-library-image.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";
if (!process.env.LOCAL_OBJECT_STORAGE_DIR) {
  console.error("Refusing to run: set LOCAL_OBJECT_STORAGE_DIR so test images never reach a real bucket.");
  process.exit(1);
}

import express from "express";
import assert from "node:assert";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { pool } from "../db";
import {
  copyStoredImage, findDuplicateProduct, matchGroupId, objectImageStore, type ImageStore,
} from "../services/productLibraryCopy";

if (!/ep-jolly-tooth/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL is not the dev database.");
  process.exit(1);
}

let baseUrl = "";
let httpServer: any = null;
let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { failed++; console.error(`  ✗ ${name}\n      ${err?.message || err}`); }
}

function extractCookie(res: Response): string | null {
  for (const c of ((res.headers as any).getSetCookie?.() ?? []) as string[]) {
    if (c.startsWith("connect.sid=")) return c.split(";")[0];
  }
  return null;
}

async function api(method: string, path: string, opts: { cookie?: string | null; body?: any } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-Proto": "https",
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let body: any = null;
  try { body = buf.length ? JSON.parse(buf.toString("utf8")) : null; } catch { body = buf; }
  return { status: res.status, body, raw: res };
}

const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const password = "SelLibImage123!";
const userIds: string[] = [];
const companyIds: string[] = [];

async function register(label: string): Promise<string> {
  const email = `sel-lib-${label}-${unique}@sellibtest.local`;
  const r = await api("POST", "/api/auth/register", {
    body: { email, password, firstName: label, lastName: "Test", agreeToTerms: true },
  });
  assert.strictEqual(r.status, 200, `register ${label}: ${JSON.stringify(r.body)}`);
  userIds.push(r.body.user.id);
  return email;
}

async function login(email: string): Promise<string> {
  const r = await api("POST", "/api/auth/login", { body: { email, password } });
  assert.strictEqual(r.status, 200, `login ${email}: ${JSON.stringify(r.body)}`);
  const cookie = extractCookie(r.raw);
  assert.ok(cookie, "no session cookie");
  return cookie!;
}

const q = async (sql: string, params: any[] = []) => (await pool.query(sql, params)).rows as any[];

// A fake store for the pure tests.
function memStore(seed: Record<string, string> = {}): ImageStore & { files: Map<string, Buffer> } {
  const files = new Map(Object.entries(seed).map(([k, v]) => [k, Buffer.from(v)]));
  return {
    files,
    async read(p) { const b = files.get(p); return b ? { buffer: b, contentType: "image/png" } : null; },
    async write(name, buffer, _ct, companyId) { const p = `/objects/company/${companyId}/${name}`; files.set(p, buffer); return p; },
  };
}

async function main() {
  // ── Pure ─────────────────────────────────────────────────────────────────
  console.log("\nproductLibraryCopy (pure)\n");

  await test("copyStoredImage: own file copied to a NEW path; external URL kept; other company refused; missing skipped", async () => {
    const s = memStore({ "/objects/company/c1/uploads/a": "AAA" });
    const own = await copyStoredImage("/objects/company/c1/uploads/a", "c1", "product-library", s);
    assert.ok(own?.copied);
    assert.notStrictEqual(own!.filePath, "/objects/company/c1/uploads/a");
    assert.match(own!.filePath, /^\/objects\/company\/c1\/uploads\/product-library\/[0-9a-f-]+$/);
    assert.strictEqual(s.files.get(own!.filePath)!.toString(), "AAA");
    assert.deepStrictEqual(await copyStoredImage("https://cdn.example.com/x.jpg", "c1", "product-library", s), { filePath: "https://cdn.example.com/x.jpg", copied: false });
    assert.strictEqual(await copyStoredImage("/objects/company/c2/uploads/a", "c1", "product-library", s), null);
    assert.strictEqual(await copyStoredImage("/objects/company/c1/uploads/gone", "c1", "product-library", s), null);
  });

  await test("findDuplicateProduct: linked; name + SKU; name + brand when no SKU; different SKU is not a duplicate", () => {
    const lib = [
      { id: 1, name: "Zellige Lily", brand: "Tile Co", sku: "ZL-1", isActive: true, source: "library" },
      { id: 2, name: "Basin", brand: "Caroma", sku: null, isActive: true, source: "library" },
      { id: 3, name: "Old", brand: null, sku: null, isActive: false, source: "library" },
      { id: 4, name: "Shadow", brand: null, sku: null, isActive: true, source: "template_shadow" },
    ];
    assert.strictEqual(findDuplicateProduct({ name: "x", productId: 2 }, lib)?.id, 2);
    assert.strictEqual(findDuplicateProduct({ name: "  zellige  LILY ", sku: "zl-1" }, lib)?.id, 1);
    assert.strictEqual(findDuplicateProduct({ name: "Zellige Lily", sku: "ZL-2" }, lib), null);
    assert.strictEqual(findDuplicateProduct({ name: "Basin", brand: "caroma" }, lib)?.id, 2);
    assert.strictEqual(findDuplicateProduct({ name: "Basin", brand: "Reece" }, lib), null);
    assert.strictEqual(findDuplicateProduct({ name: "Old" }, lib), null, "archived product isn't a duplicate");
    assert.strictEqual(findDuplicateProduct({ name: "Shadow" }, lib), null, "template shadow isn't a duplicate");
  });

  await test("matchGroupId: same name ignoring case/spaces; never invents one", () => {
    const groups = [{ id: "g1", name: "Tapware", isActive: true }, { id: "g2", name: "Tiles", isActive: false }];
    assert.strictEqual(matchGroupId(" tapware ", groups), "g1");
    assert.strictEqual(matchGroupId("Tiles", groups), null);
    assert.strictEqual(matchGroupId("Lighting", groups), null);
    assert.strictEqual(matchGroupId(null, groups), null);
  });

  // ── HTTP ─────────────────────────────────────────────────────────────────
  const app = express();
  app.use(express.json({ limit: "5mb" }));
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log(`\nSave to library over HTTP (server on ${baseUrl})\n`);

  const adminEmail = await register("admin");
  const company = await storage.createCompany({ name: `Sel Lib Image Co ${unique}` } as any, userIds[0]);
  const companyId = company.id;
  companyIds.push(companyId);
  const admin = await login(adminEmail);
  const store = await objectImageStore();

  try {
    const project = await storage.createProject({ jobNumber: "T101", name: `P ${unique}`, companyId, ownerId: userIds[0], projectStatus: "construction", projectSubStatus: "construction_active" } as any);
    const [group] = await q(`INSERT INTO product_groups (company_id, name) VALUES ($1, 'Tiles') RETURNING id`, [companyId]);

    // An option with `n` images (distinct bytes), stored as real objects.
    async function makeOption(name: string, n: number, extra: Record<string, any> = {}) {
      const sel = await storage.createSelection({ projectId: project.id, name: `Sel ${name}` } as any);
      const opt = await storage.createSelectionOption({
        selectionId: sel.id, name, brand: "Tile Co", sku: `SKU-${name}`, category: "tiles",
        unitCost: 12_345, gstInclusive: true, markupPercent: 15, unitCharge: 14_197, unitType: "m2",
        url: "https://example.com/p", notes: "Order 10% extra", specifications: { finish: "Gloss", colour: "White" },
        ...extra,
      } as any);
      const atts: any[] = [];
      // Created out of order (sortOrder 2,0,1) so "keeps the order" is tested.
      const orders = [2, 0, 1, 3, 4].slice(0, n);
      for (let i = 0; i < n; i++) {
        const path = await store.write(`uploads/test-sel-lib/${unique}-${name}-${i}`, Buffer.from(`img-${name}-${orders[i]}`), "image/png", companyId);
        atts.push(await storage.createOptionAttachment({
          optionId: opt.id, fileName: `${orders[i]}.png`, filePath: path, fileType: "image", mimeType: "image/png", sortOrder: orders[i],
          thumbnailX: 10 + orders[i], thumbnailY: 50, thumbnailZoom: 100,
        } as any));
      }
      // And a spec sheet, which is not an image and must not come across.
      if (n > 0) {
        await storage.createOptionAttachment({ optionId: opt.id, fileName: "spec.pdf", filePath: "/objects/company/x/spec", fileType: "document", mimeType: "application/pdf", sortOrder: 9 } as any);
      }
      return { sel, opt, atts };
    }
    const productImages = async (productId: number) =>
      (await api("GET", `/api/products/${productId}`, { cookie: admin })).body.images as any[];
    const loads = async (path: string) => (await api("GET", path, { cookie: admin }));

    await test("0 images: product created with every field, linked back, no images", async () => {
      const { opt } = await makeOption("NoImg", 0);
      const r = await api("POST", `/api/selection-options/${opt.id}/save-to-library`, { cookie: admin, body: {} });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(r.body.imagesCopied, 0);
      const p = (await q(`SELECT * FROM products WHERE id = $1`, [r.body.id]))[0];
      assert.strictEqual(p.name, "NoImg");
      assert.strictEqual(p.brand, "Tile Co");
      assert.strictEqual(p.sku, "SKU-NoImg");
      assert.strictEqual(p.category, "tiles");
      assert.strictEqual(p.group_id, group.id, "category should land in the matching group");
      assert.strictEqual(p.default_unit_cost, 12_345);
      assert.strictEqual(p.gst_inclusive, true);
      assert.strictEqual(p.default_markup_percent, 15);
      assert.strictEqual(p.default_unit_charge, 14_197);
      assert.strictEqual(p.unit_type, "m2");
      assert.strictEqual(p.url, "https://example.com/p");
      assert.strictEqual(p.notes, "Order 10% extra");
      assert.deepStrictEqual(p.specifications, { finish: "Gloss", colour: "White" });
      assert.strictEqual(p.source, "library");
      assert.strictEqual((await productImages(r.body.id)).length, 0);
      const linked = (await q(`SELECT product_id FROM selection_options WHERE id = $1`, [opt.id]))[0];
      assert.strictEqual(linked.product_id, r.body.id);
    });

    let oneImg: { opt: any; atts: any[]; productId: number; sel: any } | null = null;
    await test("1 image: copied to the library's own storage, same bytes, crop kept", async () => {
      const { opt, atts, sel } = await makeOption("OneImg", 1);
      const r = await api("POST", `/api/selection-options/${opt.id}/save-to-library`, { cookie: admin, body: {} });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(r.body.imagesCopied, 1);
      const imgs = await productImages(r.body.id);
      assert.strictEqual(imgs.length, 1, "spec sheet must not become an image");
      assert.notStrictEqual(imgs[0].filePath, atts[0].filePath, "library must not point at the option's file");
      assert.match(imgs[0].filePath, new RegExp(`^/objects/company/${companyId}/uploads/product-library/`));
      assert.strictEqual(imgs[0].thumbnailX, atts[0].thumbnailX);
      const got = await loads(imgs[0].filePath);
      assert.strictEqual(got.status, 200);
      assert.strictEqual(Buffer.from(got.body).toString(), "img-OneImg-2");
      oneImg = { opt, atts, productId: r.body.id, sel };
    });

    await test("several images: all copied, option order kept (first stays first)", async () => {
      const { opt } = await makeOption("ThreeImg", 3);
      const r = await api("POST", `/api/selection-options/${opt.id}/save-to-library`, { cookie: admin, body: {} });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(r.body.imagesCopied, 3);
      const imgs = await productImages(r.body.id);
      assert.deepStrictEqual(imgs.map((i) => i.fileName), ["0.png", "1.png", "2.png"]);
      const first = await loads(imgs[0].filePath);
      assert.strictEqual(Buffer.from(first.body).toString(), "img-ThreeImg-0");
    });

    await test("source deleted afterwards (image, option, selection): library image still loads", async () => {
      assert.ok(oneImg, "depends on the 1-image test");
      const { opt, atts, productId, sel } = oneImg!;
      // Removes the option's stored object as well as the row.
      const d = await api("DELETE", `/api/selection-option-attachments/${atts[0].id}`, { cookie: admin });
      assert.strictEqual(d.status, 204, JSON.stringify(d.body));
      assert.strictEqual((await loads(atts[0].filePath)).status, 404, "option's own file should be gone");
      await storage.deleteSelectionOption(opt.id);
      await storage.deleteSelection(sel.id);
      const imgs = await productImages(productId);
      assert.strictEqual(imgs.length, 1);
      const got = await loads(imgs[0].filePath);
      assert.strictEqual(got.status, 200);
      assert.strictEqual(Buffer.from(got.body).toString(), "img-OneImg-2");
    });

    await test("duplicate: 409 prompt; update replaces in place; new makes a second product", async () => {
      const { opt } = await makeOption("Dupe", 1);
      const first = await api("POST", `/api/selection-options/${opt.id}/save-to-library`, { cookie: admin, body: {} });
      assert.strictEqual(first.status, 201);
      // Same name + SKU from a different option (not linked) still matches.
      const { opt: opt2 } = await makeOption("Dupe", 2, { notes: "changed" });
      const again = await api("POST", `/api/selection-options/${opt2.id}/save-to-library`, { cookie: admin, body: {} });
      assert.strictEqual(again.status, 409, JSON.stringify(again.body));
      assert.strictEqual(again.body.error, "duplicate");
      assert.strictEqual(again.body.product.id, first.body.id);
      const before = (await q(`SELECT count(*)::int n FROM products WHERE company_id = $1`, [companyId]))[0].n;

      const upd = await api("POST", `/api/selection-options/${opt2.id}/save-to-library`, { cookie: admin, body: { mode: "update", productId: first.body.id } });
      assert.strictEqual(upd.status, 200, JSON.stringify(upd.body));
      assert.strictEqual(upd.body.updated, true);
      assert.strictEqual(upd.body.id, first.body.id);
      assert.strictEqual((await q(`SELECT notes FROM products WHERE id = $1`, [first.body.id]))[0].notes, "changed");
      assert.strictEqual((await productImages(first.body.id)).length, 2, "images replaced by the option's two");
      assert.strictEqual((await q(`SELECT count(*)::int n FROM products WHERE company_id = $1`, [companyId]))[0].n, before);

      const asNew = await api("POST", `/api/selection-options/${opt2.id}/save-to-library`, { cookie: admin, body: { mode: "new" } });
      assert.strictEqual(asNew.status, 201, JSON.stringify(asNew.body));
      assert.notStrictEqual(asNew.body.id, first.body.id);
      assert.strictEqual((await q(`SELECT count(*)::int n FROM products WHERE company_id = $1`, [companyId]))[0].n, before + 1);
    });

    await test("library → selection: images copied to the option's own files; deleting them leaves the library's", async () => {
      const { opt } = await makeOption("Source", 2);
      const saved = await api("POST", `/api/selection-options/${opt.id}/save-to-library`, { cookie: admin, body: {} });
      assert.strictEqual(saved.status, 201);
      const libImgs = await productImages(saved.body.id);
      const target = await storage.createSelection({ projectId: project.id, name: `Target ${unique}` } as any);
      const r = await api("POST", `/api/selections/${target.id}/options/from-product`, { cookie: admin, body: { productId: saved.body.id } });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(r.body.attachments.length, 2, "response carries the new attachments");
      assert.strictEqual(r.body.notes, "Order 10% extra");
      assert.deepStrictEqual(r.body.specifications, { finish: "Gloss", colour: "White" });
      const optAtts = await storage.getOptionAttachments(r.body.id);
      // makeOption(…, 2) stores sortOrders 2 and 0 — the library keeps them in order.
      assert.deepStrictEqual(optAtts.map((a) => a.fileName), ["0.png", "2.png"]);
      for (const a of optAtts) {
        assert.match(a.filePath, new RegExp(`^/objects/company/${companyId}/uploads/selection-options/`));
        assert.ok(!libImgs.some((i) => i.filePath === a.filePath), "option must not share the library's file");
      }
      for (const a of optAtts) {
        assert.strictEqual((await api("DELETE", `/api/selection-option-attachments/${a.id}`, { cookie: admin })).status, 204);
      }
      for (const i of libImgs) assert.strictEqual((await loads(i.filePath)).status, 200, "library image broke");
    });

    await test("another company gets 404 and nothing is created", async () => {
      const { opt } = await makeOption("Private", 1);
      const otherEmail = await register("other");
      const otherCo = await storage.createCompany({ name: `Other Co ${unique}` } as any, userIds[userIds.length - 1]);
      companyIds.push(otherCo.id);
      const other = await login(otherEmail);
      const r = await api("POST", `/api/selection-options/${opt.id}/save-to-library`, { cookie: other, body: {} });
      assert.strictEqual(r.status, 404);
      assert.strictEqual((await q(`SELECT count(*)::int n FROM products WHERE company_id = $1`, [otherCo.id]))[0].n, 0);
    });
  } finally {
    for (const id of companyIds) await cleanupCompany(id);
    await q(`DELETE FROM sessions WHERE sess->>'userId' = ANY($1)`, [userIds]).catch(() => {});
    await q(`DELETE FROM users WHERE id = ANY($1)`, [userIds]).catch((e) => console.warn("[cleanup] users:", e.message));
  }
}

async function cleanupCompany(id: string) {
  const steps: [string, any[]][] = [
    [`DELETE FROM activities WHERE company_id = $1 OR project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM product_images WHERE product_id IN (SELECT id FROM products WHERE company_id = $1)`, [id]],
    [`UPDATE selection_options SET product_id = NULL WHERE product_id IN (SELECT id FROM products WHERE company_id = $1)`, [id]],
    [`DELETE FROM products WHERE company_id = $1`, [id]],
    [`DELETE FROM product_groups WHERE company_id = $1`, [id]],
    [`DELETE FROM selections WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM user_project_access WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM projects WHERE company_id = $1`, [id]],
    [`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM user_roles WHERE company_id = $1)`, [id]],
    [`UPDATE users SET role_id = NULL, company_id = NULL WHERE company_id = $1`, [id]],
    [`DELETE FROM user_roles WHERE company_id = $1`, [id]],
    [`DELETE FROM companies WHERE id = $1`, [id]],
  ];
  for (const [sql, params] of steps) {
    try { await pool.query(sql, params); } catch (err: any) { console.warn(`[cleanup] ${sql.slice(0, 50)}… skipped: ${err?.message || err}`); }
  }
}

main()
  .then(async () => {
    console.log(`\n${passed} passed, ${failed} failed`);
    httpServer?.close();
    await pool.end().catch(() => {});
    process.exit(failed > 0 ? 1 : 0);
  })
  .catch(async (err) => {
    console.error("FATAL", err);
    for (const id of companyIds) { try { await cleanupCompany(id); } catch {} }
    httpServer?.close();
    process.exit(1);
  });
