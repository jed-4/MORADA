/**
 * Estimates round 8: Details + Labour group status, Required / Not required,
 * fast entry, and the re-test fixes.
 *
 * Pure rules first (complete from Done, Mark all done + undo, the job total,
 * paste lines, the E2 count), then the real routes on the dev database:
 * category state, batch add (one request, blanks skipped), blanks refused,
 * the lock / archive rules for Details and Labour.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file-if-exists=.env server/__tests__/details-r8.test.ts
 */

process.env.NODE_ENV = process.env.NODE_ENV || "test";

import express from "express";
import assert from "node:assert";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { pool } from "../db";
import { detailProgress } from "../../shared/detailTick";
import {
  detailCategoryComplete, detailCategoryRequired, inferredDetailRequired, labourCategoryRequired, labourCategoryStatus,
  labourJobTotal, markAllDonePlan, pastedItemLines, requiredProgress,
} from "../../shared/detailCategory";

let baseUrl = "";
let httpServer: any = null;
let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ✗ ${name}\n      ${err?.message || err}`);
  }
}

async function api(method: string, path: string, cookie: string, body?: any) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https", Cookie: cookie },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json };
}

async function register(label: string) {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `details-r8-${label}-${unique}@tenanttest.local`;
  const password = "TenantTest123!";
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" },
    body: JSON.stringify({ email, password, firstName: label, lastName: "DetailsR8", agreeToTerms: true }),
  });
  const regText = await reg.text();
  assert.strictEqual(reg.status, 200, `register ${label}: ${regText}`);
  return { userId: JSON.parse(regText).user.id as string, email, password, unique };
}

async function login(email: string, password: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" },
    body: JSON.stringify({ email, password }),
  });
  assert.strictEqual(res.status, 200, `login ${email}`);
  const cookie = ((res.headers as any).getSetCookie?.() ?? [])
    .find((c: string) => c.startsWith("connect.sid="))?.split(";")[0];
  assert.ok(cookie, `no session cookie for ${email}`);
  return cookie as string;
}

async function createTenant(label: string) {
  const u = await register(label);
  const company = await storage.createCompany({ name: `Details R8 Co ${label} ${u.unique}` } as any, u.userId);
  return { userId: u.userId, companyId: company.id as string, cookie: await login(u.email, u.password) };
}



function pure() {
  console.log("Rules (pure)");
  const t = (name: string, fn: () => void) => { try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e: any) { failed++; console.error(`  ✗ ${name}\n      ${e?.message || e}`); } };
  t("complete is worked out from Done", () => {
    assert.strictEqual(detailCategoryComplete([{ required: true, completed: true }, { required: null, completed: true }]), true);
    assert.strictEqual(detailCategoryComplete([{ required: true, completed: true }, { required: null }]), false);
    assert.strictEqual(detailCategoryComplete([{ required: false }, { required: true, completed: true }]), true, "not-required rows don't count");
    assert.strictEqual(detailCategoryComplete([]), false, "nothing to do isn't complete");
  });
  t("E2: rows nobody ticked (required null) count — 76 rows read 0/76, not 0/0", () => {
    assert.deepStrictEqual(detailProgress(Array.from({ length: 76 }, () => ({ required: null }))), { done: 0, total: 76 });
  });
  t("the stored flag wins; with none, the r7 rule", () => {
    assert.strictEqual(detailCategoryRequired([{ categoryName: "A", required: null }], false), false);
    assert.strictEqual(detailCategoryRequired([{ categoryName: "A", required: false }], true), true);
    assert.strictEqual(inferredDetailRequired([{ categoryName: "A", required: null }]), true);
    assert.strictEqual(inferredDetailRequired([{ categoryName: "A", required: false }]), false);
    assert.strictEqual(inferredDetailRequired([{ categoryName: " ", required: true }]), false, "only a blank row = no items");
  });
  t("Mark all done: one write, undo puts each row's pair back", () => {
    const rows = [
      { id: "a", categoryName: "A", required: null, completed: false },
      { id: "b", categoryName: "B", required: true, completed: true },
      { id: "c", categoryName: "C", required: false, completed: false },
      { id: "d", categoryName: "D", required: true, completed: false },
      { id: "e", categoryName: "", required: null, completed: false },
    ];
    const plan = markAllDonePlan(rows);
    assert.deepStrictEqual(plan.ids.sort(), ["a", "c", "d"], "already-done and blank rows untouched");
    const back = new Map<string, any>();
    for (const u of plan.undo) for (const id of u.ids) back.set(id, u.changes);
    assert.deepStrictEqual(back.get("a"), { required: null, completed: false });
    assert.deepStrictEqual(back.get("c"), { required: false, completed: false });
    assert.deepStrictEqual(back.get("d"), { required: true, completed: false });
    assert.ok(plan.undo.length <= 4, "grouped, never one write per row");
  });
  t("Not required drops out of the totals", () => {
    const by = new Map<string, any[]>([["Req", [{ categoryName: "x", required: true, completed: true }, { categoryName: "y", required: null }]], ["Off", [{ categoryName: "z", required: true }]]]);
    assert.deepStrictEqual(requiredProgress(by, c => c === "Req"), { done: 1, total: 2 });
    const cats = [{ isRequired: true, totalHours: 200 }, { isRequired: false, totalHours: 30 }, { isRequired: true, status: "not_required", totalHours: 8 }, { isRequired: true, totalHours: 38 }];
    assert.deepStrictEqual(labourJobTotal(cats), { hours: 238, notRequired: 2 });
    assert.strictEqual(labourCategoryRequired({ status: "not_required" }), false, "the old status still reads as not required");
    assert.strictEqual(labourCategoryStatus("not_required"), "not_complete");
  });
  t("paste 5 lines → 5 items, blank lines skipped", () => {
    assert.deepStrictEqual(pastedItemLines("Frame\n\n  Sheet  \r\nTape\n\t\nSand\nPaint\n"), ["Frame", "Sheet", "Tape", "Sand", "Paint"]);
    assert.deepStrictEqual(pastedItemLines("   \n\n"), []);
  });
}

async function main() {
  pure();
  const app = express();
  app.use(express.json());
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log(`\nEstimates round 8 routes (server on ${baseUrl})\n`);
  await (storage as any).ensureBuiltInPermissionsExist?.().catch(() => {});

  const A = await createTenant("A");
  try {
    const project = await storage.createProject({ jobNumber: "T101", name: "R8 Project", companyId: A.companyId, ownerId: A.userId, projectSubStatus: "lead_new" } as any);
    const est = await storage.createEstimate({ name: "R8 Estimate", projectId: project.id } as any);
    await storage.seedEstimateChecklist(est.id, A.companyId);
    await storage.setupProjectLabour(project.id, A.companyId);
    const count = async () => (await pool.query(`SELECT count(*)::int n FROM estimate_enotes WHERE estimate_id = $1`, [est.id])).rows[0].n;

    console.log("Details category state");
    await test("starts empty; PUT sets Not required, then Required (upsert, one row)", async () => {
      const g = await api("GET", `/api/estimates/${est.id}/enotes/category-state`, A.cookie);
      assert.strictEqual(g.status, 200);
      assert.deepStrictEqual(g.body, []);
      const off = await api("PUT", `/api/estimates/${est.id}/enotes/category-state`, A.cookie, { groupName: "Roofing", isRequired: false });
      assert.strictEqual(off.status, 200, JSON.stringify(off.body));
      const on = await api("PUT", `/api/estimates/${est.id}/enotes/category-state`, A.cookie, { groupName: "Roofing", isRequired: true });
      assert.strictEqual(on.status, 200);
      const after = await api("GET", `/api/estimates/${est.id}/enotes/category-state`, A.cookie);
      assert.deepStrictEqual(after.body, [{ groupName: "Roofing", isRequired: true }]);
      const bad = await api("PUT", `/api/estimates/${est.id}/enotes/category-state`, A.cookie, { groupName: "Roofing", isRequired: "no" });
      assert.strictEqual(bad.status, 400);
    });

    console.log("Fast entry");
    await test("batch: 5 lines + blanks → 5 rows in one request", async () => {
      const before = await count();
      const r = await api("POST", `/api/estimates/${est.id}/enotes/batch`, A.cookie, { groupName: "Paste test", names: ["One", "", "Two", "  ", "Three", "Four", "Five"] });
      assert.ok([200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`);
      assert.strictEqual(r.body.length, 5);
      assert.strictEqual(await count(), before + 5);
      const names = (await pool.query(`SELECT category_name FROM estimate_enotes WHERE estimate_id = $1 AND group_name = 'Paste test' ORDER BY sort_order`, [est.id])).rows.map((x: any) => x.category_name);
      assert.deepStrictEqual(names, ["One", "Two", "Three", "Four", "Five"]);
    });
    await test("blank items are never saved (Details POST / PATCH, Labour POST)", async () => {
      const before = await count();
      const c = await api("POST", `/api/estimates/${est.id}/enotes`, A.cookie, { groupName: "G", categoryName: "   " });
      assert.strictEqual(c.status, 400);
      const one = (await api("GET", `/api/estimates/${est.id}/enotes`, A.cookie)).body.find((x: any) => x.categoryName?.trim());
      const p = await api("PATCH", `/api/estimates/${est.id}/enotes/${one.id}`, A.cookie, { categoryName: " " });
      assert.strictEqual(p.status, 400);
      const empty = await api("POST", `/api/estimates/${est.id}/enotes/batch`, A.cookie, { groupName: "G", names: ["", " "] });
      assert.ok([200, 201, 400].includes(empty.status));
      assert.strictEqual(await count(), before, "no row was written");
      const bundle = await api("GET", `/api/projects/${project.id}/labour-estimate?include=categories`, A.cookie);
      const cat = bundle.body.categories[0];
      const lt = await api("POST", `/api/labour-estimate-categories/${cat.id}/tasks`, A.cookie, { description: "  " });
      assert.strictEqual(lt.status, 400);
    });

    console.log("Labour Required");
    await test("isRequired saves on the labour category and defaults to true", async () => {
      const bundle = await api("GET", `/api/projects/${project.id}/labour-estimate?include=categories`, A.cookie);
      const cat = bundle.body.categories[0];
      assert.strictEqual(cat.isRequired, true);
      const r = await api("PATCH", `/api/labour-estimates/${bundle.body.estimate.id}/categories/${cat.id}`, A.cookie, { isRequired: false });
      assert.ok([200, 204].includes(r.status), String(r.status));
      const after = await api("GET", `/api/projects/${project.id}/labour-estimate?include=categories`, A.cookie);
      assert.strictEqual(after.body.categories.find((c: any) => c.id === cat.id).isRequired, false);
    });

    console.log("Locked / archived");
    const second = await storage.createEstimate({ name: "R8 Rev B", projectId: project.id } as any);
    await pool.query(`UPDATE estimates SET is_locked = true WHERE id = $1`, [est.id]);
    await test("E1: one revision still open → Labour stays editable (readOnly false)", async () => {
      const b = await api("GET", `/api/projects/${project.id}/labour-estimate?include=categories`, A.cookie);
      assert.strictEqual(b.body.readOnly, false);
      assert.strictEqual(b.body.readOnlyReason, null);
    });
    await pool.query(`UPDATE estimates SET is_locked = true WHERE id = $1`, [second.id]);
    await test("E1: every estimate locked → readOnly, reason 'locked'; Details writes 423", async () => {
      const b = await api("GET", `/api/projects/${project.id}/labour-estimate?include=categories`, A.cookie);
      assert.strictEqual(b.body.readOnly, true);
      assert.strictEqual(b.body.readOnlyReason, "locked");
      const put = await api("PUT", `/api/estimates/${est.id}/enotes/category-state`, A.cookie, { groupName: "Roofing", isRequired: false });
      assert.strictEqual(put.status, 423);
      const batch = await api("POST", `/api/estimates/${est.id}/enotes/batch`, A.cookie, { groupName: "G", names: ["x"] });
      assert.strictEqual(batch.status, 423);
    });
    await test("E1: no labour set up yet + all locked → the bundle still says readOnly (Set up labour off)", async () => {
      const p2 = await storage.createProject({ jobNumber: "T102", name: "R8 Empty", companyId: A.companyId, ownerId: A.userId, projectSubStatus: "lead_new" } as any);
      const e2 = await storage.createEstimate({ name: "Doorway-like", projectId: p2.id } as any);
      await pool.query(`UPDATE estimates SET is_locked = true WHERE id = $1`, [e2.id]);
      const b = await api("GET", `/api/projects/${p2.id}/labour-estimate?include=categories,layout`, A.cookie);
      assert.strictEqual(b.status, 200);
      assert.strictEqual(b.body.estimate, null);
      assert.strictEqual(b.body.readOnly, true);
      const setUp = await api("POST", `/api/projects/${p2.id}/labour-estimate`, A.cookie, {});
      assert.strictEqual(setUp.status, 423, `set-up is refused too → ${setUp.status}`);
    });
    await test("E3: every estimate archived → reason 'archived'", async () => {
      await pool.query(`UPDATE estimates SET is_locked = false, status = 'archived' WHERE id = ANY($1)`, [[est.id, second.id]]);
      const b = await api("GET", `/api/projects/${project.id}/labour-estimate?include=categories`, A.cookie);
      assert.strictEqual(b.body.readOnly, true);
      assert.strictEqual(b.body.readOnlyReason, "archived");
    });
  } finally {
    await cleanup([A.companyId]);
  }
}

async function cleanup(companyIds: string[]) {
  const est = `SELECT e.id FROM estimates e JOIN projects p ON p.id = e.project_id WHERE p.company_id = ANY($1)`;
  const stmts: Array<[string, any[]]> = [
    [`DELETE FROM estimate_enotes WHERE estimate_id IN (${est})`, [companyIds]],
    [`DELETE FROM estimate_detail_categories WHERE estimate_id IN (${est})`, [companyIds]],
    [`DELETE FROM estimates WHERE id IN (${est})`, [companyIds]],
    [`DELETE FROM labour_estimates WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM enote_templates WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM enote_template_sets WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM detail_field_defs WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM detail_field_groups WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM company_ui_layouts WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM activities WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM projects WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM user_roles WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM sessions WHERE sess->>'userId' IN (SELECT id FROM users WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM company_settings WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM users WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM user_roles WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM companies WHERE id = ANY($1)`, [companyIds]],
  ];
  for (const [sql, params] of stmts) {
    try { await pool.query(sql, params); } catch (err: any) { console.warn(`[cleanup] skipped: ${err?.message || err}`); }
  }
}

async function shutdown(code: number) {
  try { await new Promise<void>((resolve) => httpServer?.close(() => resolve())); } catch {}
  try { await pool.end(); } catch {}
  console.log(`\ndetails-r8: ${passed} passed, ${failed} failed`);
  process.exit(code);
}

main()
  .then(() => shutdown(failed > 0 ? 1 : 0))
  .catch((err) => { console.error("\nFATAL: test harness crashed\n", err); shutdown(1); });
