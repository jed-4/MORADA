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
 * Run with:  NODE_ENV=test npx tsx --env-file-if-exists=.env server/__tests__/details-templates-tenancy.test.ts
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
  const email = `details-tpl-${label}-${unique}@tenanttest.local`;
  const password = "TenantTest123!";
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" },
    body: JSON.stringify({ email, password, firstName: label, lastName: "DetailsTpl", agreeToTerms: true }),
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
  const company = await storage.createCompany({ name: `Details Tpl Co ${label} ${u.unique}` } as any, u.userId);
  return { userId: u.userId, companyId: company.id as string, cookie: await login(u.email, u.password) };
}

async function main() {
  const app = express();
  app.use(express.json());
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log(`\nDetails / labour template access tests (server on ${baseUrl})\n`);

  // The new permission is inserted by the startup seeder; make sure it's there.
  // (registerRoutes may be seeding it at the same moment — a duplicate is fine.)
  await (storage as any).ensureBuiltInPermissionsExist?.().catch(() => {});

  const A = await createTenant("A");
  const B = await createTenant("B");
  try {
    const projectA = await storage.createProject({ jobNumber: "T101", name: "Tpl A Project", companyId: A.companyId, ownerId: A.userId, projectSubStatus: "lead_new" } as any);
    const estimateA = await storage.createEstimate({ name: "Estimate A", projectId: projectA.id } as any);
    await storage.seedEstimateChecklist(estimateA.id, A.companyId);
    await storage.setupProjectLabour(projectA.id, A.companyId);
    const labourA = await storage.getLabourEstimate(projectA.id);
    const catsA = await storage.getLabourEstimateCategories(labourA.id);
    const catA = catsA[0];

    const enoteSetA = await storage.createEnoteTemplateSet({ companyId: A.companyId, name: "A checklist" });
    const enoteRowA = await storage.createEnoteTemplate({ companyId: A.companyId, templateSetId: enoteSetA.id, groupName: "G", categoryName: "Row A" });
    const labourSetA = await storage.createLabourTemplateSet({ companyId: A.companyId, name: "A labour" });
    const labourRowA = await storage.createLabourTaskTemplate({ companyId: A.companyId, templateSetId: labourSetA.id, categoryName: "Cat", description: "Row A" });
    const defA = await api("POST", "/api/detail-field-defs", A.cookie, { label: "A only", type: "text", options: [] });
    assert.strictEqual(defA.status, 201, `A creates a property: ${JSON.stringify(defA.body)}`);

    const enoteSetB = await storage.createEnoteTemplateSet({ companyId: B.companyId, name: "B checklist" });
    const labourSetB = await storage.createLabourTemplateSet({ companyId: B.companyId, name: "B labour" });

    console.log("Cross-company (B → A): 404");
    const cases: Array<[string, string, string, any?]> = [
      ["read A's checklist template rows", "GET", `/api/enote-template-sets/${enoteSetA.id}/rows`],
      ["read A's labour template rows", "GET", `/api/labour-template-sets/${labourSetA.id}/rows`],
      ["rename A's checklist template", "PATCH", `/api/enote-template-sets/${enoteSetA.id}`, { name: "pwned" }],
      ["delete A's checklist template", "DELETE", `/api/enote-template-sets/${enoteSetA.id}`],
      ["rename A's labour template", "PATCH", `/api/labour-template-sets/${labourSetA.id}`, { name: "pwned" }],
      ["delete A's labour template", "DELETE", `/api/labour-template-sets/${labourSetA.id}`],
      ["edit A's checklist template row", "PATCH", `/api/enote-templates/${enoteRowA.id}`, { categoryName: "pwned" }],
      ["delete A's checklist template row", "DELETE", `/api/enote-templates/${enoteRowA.id}`],
      ["edit A's labour template row", "PATCH", `/api/labour-task-templates/${labourRowA.id}`, { description: "pwned" }],
      ["delete A's labour template row", "DELETE", `/api/labour-task-templates/${labourRowA.id}`],
      ["edit A's property", "PATCH", `/api/detail-field-defs/${defA.body.id}`, { label: "pwned", type: "text", options: [] }],
      ["delete A's property", "DELETE", `/api/detail-field-defs/${defA.body.id}`],
      ["save A's estimate as a template", "POST", `/api/estimates/${estimateA.id}/save-as-enote-template`, { name: "stolen" }],
      ["apply a template to A's estimate", "POST", `/api/estimates/${estimateA.id}/apply-enote-template/${enoteSetB.id}`, { replaceExisting: true }],
      ["apply A's template to B's own estimate", "POST", `/api/estimates/__B_EST__/apply-enote-template/${enoteSetA.id}`, { replaceExisting: false }],
      ["apply the default checklist to A's estimate", "POST", `/api/estimates/${estimateA.id}/enotes/apply-default`],
      ["copy A's labour category to a template", "POST", `/api/labour-estimate-categories/${catA.id}/copy-to-template`, { templateSetId: labourSetB.id }],
      ["apply a labour template to A's category", "POST", `/api/labour-estimate-categories/${catA.id}/apply-template`, { templateSetId: labourSetB.id }],
      ["apply a labour template to A's labour", "POST", `/api/labour-estimates/${labourA.id}/apply-template/${labourSetB.id}`],
      ["read A's project labour", "GET", `/api/projects/${projectA.id}/labour-estimate?include=categories,selectedTasks`],
    ];
    const projectB = await storage.createProject({ jobNumber: "T102", name: "Tpl B Project", companyId: B.companyId, ownerId: B.userId, projectSubStatus: "lead_new" } as any);
    const estimateB = await storage.createEstimate({ name: "Estimate B", projectId: projectB.id } as any);
    for (const [name, method, path, body] of cases) {
      await test(`B cannot ${name}`, async () => {
        const r = await api(method, path.replace("__B_EST__", estimateB.id), B.cookie, body);
        assert.strictEqual(r.status, 404, `${method} ${path} → ${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`);
      });
    }
    await test("B can't file a template row under A's set", async () => {
      const r1 = await api("POST", "/api/enote-templates", B.cookie, { templateSetId: enoteSetA.id, groupName: "G", categoryName: "x" });
      assert.strictEqual(r1.status, 404, `enote → ${r1.status}`);
      const r2 = await api("POST", "/api/labour-task-templates", B.cookie, { templateSetId: labourSetA.id, categoryName: "C", description: "x" });
      assert.strictEqual(r2.status, 404, `labour → ${r2.status}`);
    });
    await test("B's lists never show A's templates or properties", async () => {
      const sets = await api("GET", "/api/enote-template-sets", B.cookie);
      assert.ok(!sets.body.some((s: any) => s.id === enoteSetA.id));
      const lsets = await api("GET", "/api/labour-template-sets", B.cookie);
      assert.ok(!lsets.body.some((s: any) => s.id === labourSetA.id));
      const defs = await api("GET", "/api/detail-field-defs", B.cookie);
      assert.ok(!defs.body.some((d: any) => d.id === defA.body.id));
    });
    await test("A's data is unchanged", async () => {
      const r = await api("GET", `/api/enote-template-sets/${enoteSetA.id}/rows`, A.cookie);
      assert.strictEqual(r.status, 200);
      assert.ok(r.body.some((x: any) => x.categoryName === "Row A"));
      const sets = await api("GET", "/api/labour-template-sets", A.cookie);
      assert.ok(sets.body.some((s: any) => s.id === labourSetA.id && s.name === "A labour"));
      const defs = await api("GET", "/api/detail-field-defs", A.cookie);
      assert.ok(defs.body.some((d: any) => d.id === defA.body.id && d.label === "A only"));
    });

    console.log("Team member in A without estimates.templates.manage");
    const member = await register("Member");
    const perms = await storage.getPermissions();
    const estPerm = perms.find((x) => x.key === "financial.estimate");
    const tplPerm = perms.find((x) => x.key === "estimates.templates.manage");
    assert.ok(estPerm && tplPerm, "permission catalogue is missing financial.estimate or estimates.templates.manage");
    const role = await storage.createUserRole({ name: `Estimator ${member.unique}`, companyId: A.companyId, userCategory: "team", isBuiltIn: false } as any);
    await storage.setRolePermissions(role.id, [{ permissionId: estPerm!.id, allowedActions: ["view", "add", "edit", "delete"] }]);
    await storage.updateUser(member.userId, { companyId: A.companyId, roleId: role.id, userCategory: "team" } as any);
    const memberCookie = await login(member.email, member.password);

    await test("can read the templates and properties", async () => {
      for (const path of ["/api/enote-template-sets", "/api/labour-template-sets", "/api/detail-field-defs", `/api/enote-template-sets/${enoteSetA.id}/rows`]) {
        const r = await api("GET", path, memberCookie);
        assert.strictEqual(r.status, 200, `${path} → ${r.status}`);
      }
    });
    await test("gets 403 on every write", async () => {
      const writes: Array<[string, string, any?]> = [
        ["POST", "/api/enote-template-sets", { name: "x" }],
        ["PATCH", `/api/enote-template-sets/${enoteSetA.id}`, { name: "x" }],
        ["POST", "/api/labour-template-sets", { name: "x" }],
        ["PATCH", `/api/enote-templates/${enoteRowA.id}`, { categoryName: "x" }],
        ["DELETE", `/api/labour-task-templates/${labourRowA.id}`],
        ["POST", "/api/detail-field-defs", { label: "x", type: "text", options: [] }],
        ["DELETE", `/api/detail-field-defs/${defA.body.id}`],
        ["POST", `/api/estimates/${estimateA.id}/save-as-enote-template`, { name: "x" }],
      ];
      for (const [method, path, body] of writes) {
        const r = await api(method, path, memberCookie, body);
        assert.strictEqual(r.status, 403, `${method} ${path} → ${r.status}`);
      }
    });
    await test("can still apply a template to an estimate (an estimate edit, not a template edit)", async () => {
      const r = await api("POST", `/api/estimates/${estimateA.id}/apply-enote-template/${enoteSetA.id}`, memberCookie, { replaceExisting: false });
      assert.strictEqual(r.status, 200, `→ ${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`);
    });
    await test("with the permission ticked, can write", async () => {
      await storage.setRolePermissions(role.id, [
        { permissionId: estPerm!.id, allowedActions: ["view", "add", "edit", "delete"] },
        { permissionId: tplPerm!.id, allowedActions: ["edit"] },
      ]);
      const r = await api("PATCH", `/api/enote-template-sets/${enoteSetA.id}`, memberCookie, { name: "A checklist (edited)" });
      assert.strictEqual(r.status, 200, `→ ${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`);
    });

    console.log("No writes on GET");
    await test("opening Details on an empty estimate creates nothing", async () => {
      const empty = await storage.createEstimate({ name: "Empty", projectId: projectB.id } as any);
      const r = await api("GET", `/api/estimates/${empty.id}/enotes`, B.cookie);
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.body, []);
      const again = await api("GET", `/api/estimates/${empty.id}/enotes`, B.cookie);
      assert.deepStrictEqual(again.body, []);
    });
    await test("opening Labour on a project without one creates nothing", async () => {
      const r = await api("GET", `/api/projects/${projectB.id}/labour-estimate?include=categories,selectedTasks`, B.cookie);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body.estimate, null);
      assert.strictEqual(await storage.getLabourEstimate(projectB.id), undefined);
    });
    await test("Apply default fills an empty checklist from the Default template", async () => {
      const empty = await storage.createEstimate({ name: "Empty 2", projectId: projectB.id } as any);
      const r = await api("POST", `/api/estimates/${empty.id}/enotes/apply-default`, B.cookie);
      assert.ok(r.status === 200 || r.status === 201, `→ ${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`);
      const rows = await api("GET", `/api/estimates/${empty.id}/enotes`, B.cookie);
      assert.ok(rows.body.length > 50, `only ${rows.body.length} rows`);
    });
    await test("Set up labour creates the categories once", async () => {
      const r1 = await api("POST", `/api/projects/${projectB.id}/labour-estimate`, B.cookie, {});
      assert.ok(r1.status === 200 || r1.status === 201, `→ ${r1.status}`);
      const r2 = await api("POST", `/api/projects/${projectB.id}/labour-estimate`, B.cookie, {});
      assert.ok(r2.status === 200 || r2.status === 201);
      const got = await api("GET", `/api/projects/${projectB.id}/labour-estimate?include=categories,selectedTasks`, B.cookie);
      assert.strictEqual(got.body.categories.length, 33);
    });
    await test("one-trip labour: hours count only full rows; allTasks returns every category's rows", async () => {
      const first = (await api("GET", `/api/projects/${projectB.id}/labour-estimate?include=categories`, B.cookie)).body.categories[1];
      const add = (b: any) => api("POST", `/api/labour-estimate-categories/${first.id}/tasks`, B.cookie, b);
      assert.ok([200, 201].includes((await add({ description: "Frames", numMen: 2, hoursPerMan: 5 })).status));
      await add({ description: "Prompt only", numMen: 1, hoursPerMan: 0 });
      const got = await api("GET", `/api/projects/${projectB.id}/labour-estimate?include=categories,selectedTasks,allTasks&categoryId=${first.id}`, B.cookie);
      assert.strictEqual(got.status, 200);
      const cat = got.body.categories.find((c: any) => c.id === first.id);
      assert.strictEqual(cat.totalHours, 10, "the 0-hour prompt adds nothing");
      assert.strictEqual(got.body.selectedTasks.categoryId, first.id);
      assert.strictEqual(got.body.selectedTasks.tasks.length, 2);
      assert.strictEqual(Object.keys(got.body.tasksByCategory).length, 33);
      assert.strictEqual(got.body.tasksByCategory[first.id].length, 2);
      const again = await api("GET", `/api/projects/${projectB.id}/labour-estimate?include=categories`, B.cookie);
      assert.strictEqual(again.body.categories.length, 33, "reading wrote nothing");
    });
    await test("ticking Done stamps who and when; unticking clears it", async () => {
      const rows = await api("GET", `/api/estimates/${estimateA.id}/enotes`, A.cookie);
      const row = rows.body[0];
      const on = await api("PATCH", `/api/estimates/${estimateA.id}/enotes/${row.id}`, A.cookie, { completed: true, required: true });
      assert.strictEqual(on.status, 200);
      assert.strictEqual(on.body.completedBy, A.userId);
      assert.ok(on.body.completedAt);
      const off = await api("PATCH", `/api/estimates/${estimateA.id}/enotes/${row.id}`, A.cookie, { completed: false });
      assert.strictEqual(off.body.completedBy, null);
      assert.strictEqual(off.body.completedAt, null);
      const forged = await api("PATCH", `/api/estimates/${estimateA.id}/enotes/${row.id}`, A.cookie, { completedBy: B.userId, completedAt: "2020-01-01" });
      assert.strictEqual(forged.status, 200);
      assert.strictEqual(forged.body.completedBy, null, "completedBy can't be set from the body");
    });
    await test("RFQ date takes a real date and refuses free text", async () => {
      const rows = await api("GET", `/api/estimates/${estimateA.id}/enotes`, A.cookie);
      const row = rows.body[1];
      const ok = await api("PATCH", `/api/estimates/${estimateA.id}/enotes/${row.id}`, A.cookie, { rfqDate: "2026-12-12" });
      assert.strictEqual(ok.body.rfqDate, "2026-12-12");
      const bad = await api("PATCH", `/api/estimates/${estimateA.id}/enotes/${row.id}`, A.cookie, { rfqDate: "next week" });
      assert.strictEqual(bad.status, 400);
    });
  } finally {
    await cleanup([A.companyId, B.companyId]);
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
    [`DELETE FROM labour_task_templates WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM labour_template_sets WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM detail_field_defs WHERE company_id = ANY($1)`, [companyIds]],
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
  console.log(`\ndetails-templates-tenancy: ${passed} passed, ${failed} failed`);
  process.exit(code);
}

main()
  .then(() => shutdown(failed > 0 ? 1 : 0))
  .catch((err) => { console.error("\nFATAL: test harness crashed\n", err); shutdown(1); });
