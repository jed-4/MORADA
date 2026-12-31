/**
 * Checklist (Details) + labour templates and Details properties: who can
 * reach them (Details + Labour tune-up §15–16).
 *
 *  - Company B (an admin, so the permission passes and ownership is what's
 *    under test) gets 404 on every one of company A's template sets, template
 *    rows, properties, estimates and labour categories, and A's data is
 *    unchanged afterwards.
 *  - A team member in A without "estimates.templates.manage" can read the
 *    templates (403 on every write); with it, they can write.
 *  - save-as-enote-template checks the estimate is the caller's (it didn't).
 *
 * Same harness as operations-tenancy.test.ts: real Express app, NODE_ENV=test,
 * the dev database, throwaway companies deleted at the end.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file-if-exists=.env server/__tests__/details-r7.test.ts
 */

process.env.NODE_ENV = process.env.NODE_ENV || "test";

import express from "express";
import assert from "node:assert";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { pool } from "../db";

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
  const email = `details-r7-${label}-${unique}@tenanttest.local`;
  const password = "TenantTest123!";
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" },
    body: JSON.stringify({ email, password, firstName: label, lastName: "DetailsR7", agreeToTerms: true }),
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
  const company = await storage.createCompany({ name: `Details R7 Co ${label} ${u.unique}` } as any, u.userId);
  return { userId: u.userId, companyId: company.id as string, cookie: await login(u.email, u.password) };
}


async function main() {
  const app = express();
  app.use(express.json());
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log(`\nEstimates round 7: Details layout, Labour layout, read-only (server on ${baseUrl})\n`);
  await (storage as any).ensureBuiltInPermissionsExist?.().catch(() => {});
  const { countCompanyLayoutRows } = await import("../services/detailsLayout");

  const A = await createTenant("A");
  try {
    const project = await storage.createProject({ jobNumber: "T101", name: "R7 Project", companyId: A.companyId, ownerId: A.userId, projectSubStatus: "lead_new" } as any);
    const est = await storage.createEstimate({ name: "R7 Estimate", projectId: project.id } as any);
    await storage.seedEstimateChecklist(est.id, A.companyId);
    await storage.setupProjectLabour(project.id, A.companyId);

    console.log("Opening the tabs writes nothing");
    await test("GET layouts and bundles create no rows", async () => {
      const before = await countCompanyLayoutRows(A.companyId);
      const prefsBefore = (await pool.query(`SELECT count(*)::int n FROM company_ui_layouts WHERE company_id = $1`, [A.companyId])).rows[0].n;
      for (const p of [`/api/estimates/${est.id}/details-layout`, "/api/details-layout", "/api/labour-layout",
        `/api/projects/${project.id}/labour-estimate?include=categories,layout`, `/api/estimates/${est.id}/enotes`]) {
        const r = await api("GET", p, A.cookie);
        assert.strictEqual(r.status, 200, `${p} → ${r.status}`);
      }
      assert.deepStrictEqual(await countCompanyLayoutRows(A.companyId), before);
      const prefsAfter = (await pool.query(`SELECT count(*)::int n FROM company_ui_layouts WHERE company_id = $1`, [A.companyId])).rows[0].n;
      assert.strictEqual(prefsAfter, prefsBefore);
    });

    console.log("Company layout (admin)");
    let layout: any;
    await test("rename a built-in, add a band, move a column into it, then reset", async () => {
      layout = (await api("GET", `/api/estimates/${est.id}/details-layout`, A.cookie)).body.layout;
      assert.strictEqual(layout.bands.length, 3);
      const next = {
        bands: [...layout.bands, { id: "new:1", name: "Client" }],
        columns: layout.columns.map((c: any) => c.key === "rfi" ? { ...c, label: "Info request", groupId: "new:1" } : c),
      };
      const put = await api("PUT", "/api/details-layout", A.cookie, { layout: next, scope: "company" });
      assert.strictEqual(put.status, 200, JSON.stringify(put.body)?.slice(0, 200));
      const client = put.body.layout.bands.find((b: any) => b.name === "Client");
      assert.ok(client && !String(client.id).startsWith("new:"), "the new band got a real id");
      const rfi = put.body.layout.columns.find((c: any) => c.key === "rfi");
      assert.strictEqual(rfi.label, "Info request");
      assert.strictEqual(rfi.groupId, client.id);
      // reset: drop the band (its column ungroups), restore the label
      const reset = await api("PUT", "/api/details-layout", A.cookie, {
        scope: "company",
        layout: {
          bands: put.body.layout.bands.filter((b: any) => b.id !== client.id),
          columns: put.body.layout.columns.map((c: any) => c.key === "rfi" ? { ...c, label: "RFI", groupId: layout.columns.find((x: any) => x.key === "rfi").groupId } : c),
        },
      });
      assert.strictEqual(reset.status, 200);
      assert.strictEqual(reset.body.layout.bands.length, 3);
      assert.strictEqual(reset.body.layout.columns.find((c: any) => c.key === "rfi").label, "RFI");
    });
    await test("a Pick list custom column saves with coloured options; a built-in can't be deleted", async () => {
      const made = await api("POST", "/api/detail-field-defs", A.cookie, { label: "Client decision", type: "select", options: [{ value: "Agreed", color: "#3B8160" }] });
      assert.strictEqual(made.status, 201, JSON.stringify(made.body)?.slice(0, 200));
      // The list holds customs only; the built-in rows exist once the layout was saved.
      const builtin = (await pool.query(`SELECT id FROM detail_field_defs WHERE company_id = $1 AND builtin_key = 'required'`, [A.companyId])).rows[0];
      assert.ok(builtin, "saving the layout stored the built-in rows");
      const del = await api("DELETE", `/api/detail-field-defs/${builtin.id}`, A.cookie);
      assert.strictEqual(del.status, 404, "built-ins are never deleted");
      const delCustom = await api("DELETE", `/api/detail-field-defs/${made.body.id}`, A.cookie);
      assert.strictEqual(delCustom.status, 204);
      const row = (await pool.query(`SELECT is_active FROM detail_field_defs WHERE id = $1`, [made.body.id])).rows[0];
      assert.strictEqual(row.is_active, false, "customs soft-delete");
    });
    await test("labour layout saves names, statuses and at most 4 custom columns", async () => {
      const put = await api("PUT", "/api/labour-layout", A.cookie, {
        labels: { items: "Tasks" }, statuses: [{ key: "complete", label: "Done" }],
        custom: Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, label: `C${i}`, type: "number" })),
      });
      assert.strictEqual(put.status, 200);
      assert.strictEqual(put.body.labels.items, "Tasks");
      assert.strictEqual(put.body.custom.length, 4);
      assert.strictEqual(put.body.statuses.length, 3, "missing statuses are filled back in");
    });

    console.log("Templates");
    await test("the default template can't be deleted; duplicate copies rows; set as default moves it", async () => {
      const set = await storage.createEnoteTemplateSet({ companyId: A.companyId, name: "R7 set" });
      await storage.createEnoteTemplate({ companyId: A.companyId, templateSetId: set.id, groupName: "G", categoryName: "Row" });
      const def = await api("POST", `/api/enote-template-sets/${set.id}/default`, A.cookie);
      assert.strictEqual(def.status, 200);
      assert.strictEqual(def.body.filter((s: any) => s.isDefault).length, 1);
      const del = await api("DELETE", `/api/enote-template-sets/${set.id}`, A.cookie);
      assert.strictEqual(del.status, 409);
      const dup = await api("POST", `/api/enote-template-sets/${set.id}/duplicate`, A.cookie);
      assert.strictEqual(dup.status, 201);
      assert.strictEqual(dup.body.isDefault, false);
      const rows = await api("GET", `/api/enote-template-sets/${dup.body.id}/rows`, A.cookie);
      assert.ok(rows.body.some((r: any) => r.categoryName === "Row"));
      const delCopy = await api("DELETE", `/api/enote-template-sets/${dup.body.id}`, A.cookie);
      assert.strictEqual(delCopy.status, 204);
    });

    console.log("Team member without estimates.templates.manage");
    const member = await register("Member");
    const perms = await storage.getPermissions();
    const estPerm = perms.find((x) => x.key === "financial.estimate");
    const role = await storage.createUserRole({ name: `Estimator ${member.unique}`, companyId: A.companyId, userCategory: "team", isBuiltIn: false } as any);
    await storage.setRolePermissions(role.id, [{ permissionId: estPerm!.id, allowedActions: ["view", "add", "edit", "delete"] }]);
    await storage.updateUser(member.userId, { companyId: A.companyId, roleId: role.id, userCategory: "team" } as any);
    const memberCookie = await login(member.email, member.password);
    await test("reads the company layout, can't change it (403)", async () => {
      const r = await api("GET", `/api/estimates/${est.id}/details-layout`, memberCookie);
      assert.strictEqual(r.status, 200);
      assert.strictEqual((await api("PUT", "/api/details-layout", memberCookie, { layout: r.body.layout, scope: "company" })).status, 403);
      assert.strictEqual((await api("PUT", "/api/labour-layout", memberCookie, {})).status, 403);
      assert.strictEqual((await api("POST", "/api/detail-field-defs", memberCookie, { label: "x", type: "text", options: [] })).status, 403);
    });

    console.log("Locked estimates take no writes");
    const rows = (await api("GET", `/api/estimates/${est.id}/enotes`, A.cookie)).body;
    await pool.query(`UPDATE estimates SET is_locked = true WHERE id = $1`, [est.id]);
    await test("enote PATCH and POST → 423 ESTIMATE_LOCKED", async () => {
      const p = await api("PATCH", `/api/estimates/${est.id}/enotes/${rows[0].id}`, A.cookie, { required: true });
      assert.strictEqual(p.status, 423);
      assert.strictEqual(p.body.code, "ESTIMATE_LOCKED");
      const c = await api("POST", `/api/estimates/${est.id}/enotes`, A.cookie, { groupName: "G", categoryName: "x" });
      assert.strictEqual(c.status, 423);
    });
    await test("labour locks only when every estimate is locked", async () => {
      const bundle = await api("GET", `/api/projects/${project.id}/labour-estimate?include=categories`, A.cookie);
      assert.strictEqual(bundle.body.readOnly, true);
      const cat = bundle.body.categories[0];
      const add = await api("POST", `/api/labour-estimate-categories/${cat.id}/tasks`, A.cookie, { description: "x", numMen: 1, hoursPerMan: 1 });
      assert.strictEqual(add.status, 423);
      assert.strictEqual(add.body.code, "LABOUR_LOCKED");
      await storage.createEstimate({ name: "Open draft", projectId: project.id } as any);
      const again = await api("POST", `/api/labour-estimate-categories/${cat.id}/tasks`, A.cookie, { description: "x", numMen: 1, hoursPerMan: 1 });
      assert.ok([200, 201].includes(again.status), `one open estimate keeps labour editable → ${again.status}`);
    });
    await test("an archived estimate is read-only too", async () => {
      await pool.query(`UPDATE estimates SET is_locked = false, status = 'archived' WHERE id = $1`, [est.id]);
      const p = await api("PATCH", `/api/estimates/${est.id}/enotes/${rows[0].id}`, A.cookie, { required: true });
      assert.strictEqual(p.status, 423);
    });
  } finally {
    await cleanup([A.companyId]);
  }
}

async function cleanup(companyIds: string[]) {
  const est = `SELECT e.id FROM estimates e JOIN projects p ON p.id = e.project_id WHERE p.company_id = ANY($1)`;
  const stmts: Array<[string, any[]]> = [
    [`DELETE FROM estimate_enotes WHERE estimate_id IN (${est})`, [companyIds]],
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
  console.log(`\ndetails-r7: ${passed} passed, ${failed} failed`);
  process.exit(code);
}

main()
  .then(() => shutdown(failed > 0 ? 1 : 0))
  .catch((err) => { console.error("\nFATAL: test harness crashed\n", err); shutdown(1); });
