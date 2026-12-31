/**
 * Cost codes in use, over HTTP (fix/cost-code-in-use).
 *
 *  • DELETE refuses a code anything uses: 409 with the counts, nothing deleted.
 *  • Replace with… moves every reference in one go (estimate lines, variation
 *    lines incl. the old code-TEXT form, bill lines, PO lines, timesheets,
 *    labour forecast inputs — merging a clash), logs it, deletes the code.
 *    Admins only.
 *  • DELETE works for a code nothing uses.
 *  • An archived labour code still in use: listed by GET /api/cost-codes only
 *    with ?include=archived, and in Settings → Budget's "Archived, still in
 *    use"; it can still be given a role, and the Forecast row then costs it.
 *  • Forecast setup count (labourCostingStatus): effective role with a rate;
 *    $0 / 0 h codes don't count.
 *  • GET labour-hours-budget writes nothing when nothing changed.
 *
 * Boots the real routes with strict auth (NODE_ENV=test) against the DEV
 * database, in one throwaway company that is deleted again.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file=.env server/__tests__/cost-code-in-use-http.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import express from "express";
import assert from "node:assert";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { pool } from "../db";
import { labourCostingStatus } from "@shared/projectCost";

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
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body, raw: res };
}

const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const password = "CostCodeInUse123!";
const userIds: string[] = [];
let companyId = "";

async function register(label: string): Promise<string> {
  const email = `cc-in-use-${label}-${unique}@costcodetest.local`;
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
const one = async (sql: string, params: any[] = []) => (await q(sql, params))[0];

async function main() {
  // ── Pure: the Forecast setup count ───────────────────────────────────────
  console.log("\nlabourCostingStatus\n");
  const lab = (o: Partial<{ budgetedHours: number; hoursSpent: number; rateCents: number | null }>) => ({
    budgetedHours: 0, hoursSpent: 0, rateCents: null, ...o,
  }) as any;
  await test("effective role with a rate = costed; no rate = missing, named; $0 / 0 h ignored", () => {
    const s = labourCostingStatus([
      { costCodeId: "a", label: "120 - Carpentry", revisedBudgetCents: 50_000, labour: lab({ budgetedHours: 10, rateCents: 6500 }) },
      { costCodeId: "b", label: "127 - Labour - Work to Existing", revisedBudgetCents: 8_000, labour: lab({ budgetedHours: 1 }) },
      { costCodeId: "c", label: "128 - Nothing here", revisedBudgetCents: 0, labour: lab({}) },
      { costCodeId: "d", label: "129 - Hours only", revisedBudgetCents: 0, labour: lab({ hoursSpent: 2 }) },
      { costCodeId: "e", label: "300 - Not labour", revisedBudgetCents: 9_000, labour: null },
    ]);
    assert.deepStrictEqual({ total: s.total, costed: s.costed }, { total: 3, costed: 1 });
    assert.deepStrictEqual(s.missing.map((m) => m.costCodeId), ["b", "d"]);
  });

  // ── HTTP ─────────────────────────────────────────────────────────────────
  const app = express();
  app.use(express.json({ limit: "5mb" }));
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log(`\nCost codes in use over HTTP (server on ${baseUrl})\n`);

  const adminEmail = await register("admin");
  const adminId = userIds[0];
  const company = await storage.createCompany({ name: `Cost Code In Use Co ${unique}` } as any, adminId);
  companyId = company.id;
  const admin = await login(adminEmail);

  try {
    const p1 = await storage.createProject({ jobNumber: "T101", name: `P1 ${unique}`, companyId, ownerId: adminId, projectStatus: "construction", projectSubStatus: "construction_active" } as any);
    const p2 = await storage.createProject({ jobNumber: "T102", name: `P2 ${unique}`, companyId, ownerId: adminId, projectStatus: "construction", projectSubStatus: "construction_active" } as any);

    // A non-admin team member: may delete / archive, may not Replace.
    const role = await storage.createUserRole({ companyId, name: `Estimator ${unique}`, userCategory: "team", isBuiltIn: false } as any);
    const staffEmail = await register("staff");
    await pool.query(`UPDATE users SET company_id = $1, role_id = $2, user_category = 'team' WHERE id = $3`, [companyId, role.id, userIds[1]]);
    const staff = await login(staffEmail);

    const cat = await one(`INSERT INTO cost_categories (company_id, code, title) VALUES ($1, '302', 'Labour On-Site') RETURNING id`, [companyId]);
    const mkCode = (code: string, title: string, isLabour = false) =>
      one(`INSERT INTO cost_codes (company_id, code, title, category_id, is_labour) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [companyId, code, title, cat.id, isLabour]);
    const old = await mkCode("127", "Labour - Work to Existing", true);
    const target = await mkCode("126", "Labour - General", true);
    const spare = await mkCode("199", "Never used");

    // References to 127 on both jobs.
    const est1 = await one(`INSERT INTO estimates (project_id, name, status) VALUES ($1, 'Contract', 'contract') RETURNING id`, [p1.id]);
    const est2 = await one(`INSERT INTO estimates (project_id, name) VALUES ($1, 'Rev B') RETURNING id`, [p2.id]);
    await q(`INSERT INTO estimate_items (estimate_id, name, cost_code, quantity, unit_cost_ex_tax) VALUES ($1, 'LABOUR - Work To Existing', $2, 1, 80)`, [est1.id, old.id]);
    await q(`INSERT INTO estimate_items (estimate_id, name, cost_code, quantity) VALUES ($1, 'Demo', $2, 2)`, [est2.id, old.id]);
    const v = await one(`INSERT INTO variations (project_id, name, variation_number) VALUES ($1, 'V1', 'V-001') RETURNING id`, [p1.id]);
    await q(`INSERT INTO variation_items (variation_id, description, cost_code) VALUES ($1, 'by id', $2), ($1, 'by code text', '127')`, [v.id, old.id]);
    const bill = await one(`INSERT INTO bills (project_id, company_id, bill_number, bill_date) VALUES ($1, $2, $3, now()) RETURNING id`, [p1.id, companyId, `B-${unique}`]);
    await q(`INSERT INTO bill_line_items (bill_id, description, cost_code_id) VALUES ($1, 'Labour hire', $2)`, [bill.id, old.id]);
    const ts = await one(`INSERT INTO timesheets (user_id, project_id, date, duration, status, cost_code_id) VALUES ($1, $2, now(), '3', 'approved', $3) RETURNING id`, [adminId, p1.id, old.id]);
    // Forecast inputs on BOTH codes on P1 (a clash Replace has to merge), and on 127 only on P2.
    await q(`INSERT INTO project_labour_forecasts (project_id, cost_code_id) VALUES ($1, $2), ($1, $3), ($4, $2)`, [p1.id, old.id, target.id, p2.id]);

    await test("GET usage counts every table, projects and estimates", async () => {
      const r = await api("GET", `/api/cost-codes/${old.id}/usage`, { cookie: staff });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      const by = Object.fromEntries(r.body.byTable.map((t: any) => [t.table, t.count]));
      assert.deepStrictEqual(by, { estimate_items: 2, variation_items: 2, project_labour_forecasts: 2, bill_line_items: 1, timesheets: 1 });
      assert.strictEqual(r.body.projects, 2);
      assert.strictEqual(r.body.estimates, 2);
      assert.strictEqual(r.body.message, "127 is used on 2 projects and 2 estimates");
    });

    await test("DELETE an in-use code → 409 with the counts; nothing deleted", async () => {
      const r = await api("DELETE", `/api/cost-codes/${old.id}`, { cookie: staff });
      assert.strictEqual(r.status, 409, JSON.stringify(r.body));
      assert.strictEqual(r.body.error, "in_use");
      assert.match(r.body.message, /^127 is used on 2 projects/);
      assert.strictEqual(r.body.usage.total, 8);
      assert.ok(await one(`SELECT 1 FROM cost_codes WHERE id = $1`, [old.id]), "code was deleted");
    });

    await test("another company can't see or delete it (404)", async () => {
      const otherEmail = await register("other");
      const otherCo = await storage.createCompany({ name: `Other Co ${unique}` } as any, userIds[userIds.length - 1]);
      try {
        const other = await login(otherEmail);
        assert.strictEqual((await api("GET", `/api/cost-codes/${old.id}/usage`, { cookie: other })).status, 404);
        assert.strictEqual((await api("DELETE", `/api/cost-codes/${old.id}`, { cookie: other })).status, 404);
      } finally {
        await cleanupCompany(otherCo.id);
      }
    });

    // Archive it (what happened on 30 Golfers).
    assert.strictEqual((await api("POST", `/api/cost-codes/${old.id}/archive`, { cookie: staff })).status, 200);

    await test("archived: hidden from GET /api/cost-codes, listed with ?include=archived", async () => {
      const plain = await api("GET", "/api/cost-codes", { cookie: staff });
      assert.ok(!plain.body.some((c: any) => c.id === old.id));
      const all = await api("GET", "/api/cost-codes?include=archived", { cookie: staff });
      const row = all.body.find((c: any) => c.id === old.id);
      assert.ok(row, "missing with include=archived");
      assert.strictEqual(row.isArchived, true);
    });

    const rate = await one(`INSERT INTO labour_cost_roles (company_id, name, hourly_rate_cents) VALUES ($1, 'Carpenter', 8000) RETURNING id`, [companyId]);

    await test("Settings → Budget lists it under Archived, still in use, and it can be given a role", async () => {
      const r = await api("GET", "/api/labour-cost-roles", { cookie: admin });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.ok(!r.body.labourCodes.some((c: any) => c.id === old.id));
      const a = r.body.archivedLabourCodesInUse.find((c: any) => c.id === old.id);
      assert.ok(a, "not in archivedLabourCodesInUse");
      assert.match(a.usage, /^127 is used on/);
      const put = await api("PUT", "/api/labour-cost-roles/assignment", { cookie: admin, body: { costCodeId: old.id, labourRoleId: rate.id } });
      assert.strictEqual(put.status, 200, JSON.stringify(put.body));
    });

    await test("the archived code still works on the job: Forecast row is costed and tagged Archived", async () => {
      const r = await api("GET", `/api/projects/${p1.id}/cost-summary`, { cookie: admin });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      const row = r.body.rows.find((x: any) => x.costCodeId === old.id);
      assert.ok(row, "no row for 127");
      assert.strictEqual(row.costCodeArchived, true);
      assert.strictEqual(row.labour?.rateCents, 8000);
      const s = labourCostingStatus(r.body.rows);
      assert.ok(!s.missing.some((m) => m.costCodeId === old.id), "127 still counted as missing");
    });

    await test("labour-hours-budget: archived code in use keeps its row; a second read writes nothing", async () => {
      const r1 = await api("GET", `/api/projects/${p1.id}/labour-hours-budget`, { cookie: admin });
      assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));
      const row = r1.body.find((x: any) => x.costCodeId === old.id);
      assert.ok(row, "127 dropped from labour hours");
      assert.strictEqual(Number(row.budgetedHours), 1);
      assert.strictEqual(Number(row.approvedHours), 3);
      const before = (await q(`SELECT id FROM labour_hours_budget WHERE project_id = $1 ORDER BY id`, [p1.id])).map((x) => x.id);
      const r2 = await api("GET", `/api/projects/${p1.id}/labour-hours-budget`, { cookie: admin });
      assert.strictEqual(r2.status, 200);
      const after = (await q(`SELECT id FROM labour_hours_budget WHERE project_id = $1 ORDER BY id`, [p1.id])).map((x) => x.id);
      assert.deepStrictEqual(after, before, "rows were rewritten on a plain read");
      // An input changes → the next read rewrites.
      await q(`UPDATE timesheets SET duration = '5' WHERE id = $1`, [ts.id]);
      const r3 = await api("GET", `/api/projects/${p1.id}/labour-hours-budget`, { cookie: admin });
      assert.strictEqual(Number(r3.body.find((x: any) => x.costCodeId === old.id).approvedHours), 5);
    });

    await test("Replace is admin-only (403 for a team member, nothing moved)", async () => {
      const r = await api("POST", `/api/cost-codes/${old.id}/replace`, { cookie: staff, body: { targetId: target.id } });
      assert.strictEqual(r.status, 403, JSON.stringify(r.body));
      assert.strictEqual((await one(`SELECT count(*)::int n FROM estimate_items WHERE cost_code = $1`, [old.id])).n, 2);
    });

    await test("Replace refuses an archived or missing target", async () => {
      const r = await api("POST", `/api/cost-codes/${target.id}/replace`, { cookie: admin, body: { targetId: old.id } });
      assert.strictEqual(r.status, 400, JSON.stringify(r.body));
      const r2 = await api("POST", `/api/cost-codes/${old.id}/replace`, { cookie: admin, body: { targetId: "nope" } });
      assert.strictEqual(r2.status, 400, JSON.stringify(r2.body));
    });

    await test("Replace moves every reference, merges the forecast clash, logs it, deletes the code", async () => {
      const r = await api("POST", `/api/cost-codes/${old.id}/replace`, { cookie: admin, body: { targetId: target.id } });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      // The 8 seeded lines, plus the budget line and labour-hours row the
      // reads above stored for 127.
      const moved = Object.fromEntries(r.body.moved.map((m: any) => [m.table, m.count]));
      assert.deepStrictEqual(moved, {
        estimate_items: 2, variation_items: 2, budget_line_items: 1, labour_hours_budget: 1,
        project_labour_forecasts: 2, bill_line_items: 1, timesheets: 1,
      });
      assert.strictEqual(r.body.total, 10);
      assert.strictEqual(r.body.source, "deleted");
      assert.strictEqual((await one(`SELECT count(*)::int n FROM budget_line_items WHERE cost_code_id = $1`, [old.id])).n, 0);
      assert.strictEqual(await one(`SELECT 1 FROM cost_codes WHERE id = $1`, [old.id]), undefined, "old code not deleted");
      const n = async (sql: string) => (await one(sql, [target.id])).n;
      assert.strictEqual(await n(`SELECT count(*)::int n FROM estimate_items WHERE cost_code = $1`), 2);
      assert.strictEqual(await n(`SELECT count(*)::int n FROM variation_items WHERE cost_code = $1`), 2);
      assert.strictEqual(await n(`SELECT count(*)::int n FROM bill_line_items WHERE cost_code_id = $1`), 1);
      assert.strictEqual(await n(`SELECT count(*)::int n FROM timesheets WHERE cost_code_id = $1`), 1);
      // P1 had inputs on both → one row; P2's moved across.
      assert.strictEqual(await n(`SELECT count(*)::int n FROM project_labour_forecasts WHERE cost_code_id = $1`), 2);
      const log = await one(`SELECT description, metadata FROM activities WHERE company_id = $1 AND action = 'cost_code_replaced'`, [companyId]);
      assert.ok(log, "no activity log");
      assert.match(log.description, /Replaced cost code 127 - Labour - Work to Existing with 126 - Labour - General on 10 lines/);
      assert.strictEqual(log.metadata.total, 10);
    });

    await test("DELETE a code nothing uses → 204, gone", async () => {
      const r = await api("DELETE", `/api/cost-codes/${spare.id}`, { cookie: staff });
      assert.strictEqual(r.status, 204, JSON.stringify(r.body));
      assert.strictEqual(await one(`SELECT 1 FROM cost_codes WHERE id = $1`, [spare.id]), undefined);
    });

    await test("Merge now moves every reference too, and keeps the source archived", async () => {
      const src = await mkCode("140", "Old merge source");
      await q(`INSERT INTO estimate_items (estimate_id, name, cost_code) VALUES ($1, 'M', $2)`, [est1.id, src.id]);
      await q(`INSERT INTO bill_line_items (bill_id, description, cost_code_id) VALUES ($1, 'M', $2)`, [bill.id, src.id]);
      const r = await api("POST", "/api/cost-codes/merge", { cookie: staff, body: { sourceId: src.id, targetId: target.id } });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual((await one(`SELECT count(*)::int n FROM estimate_items WHERE cost_code = $1`, [src.id])).n, 0);
      const s = await one(`SELECT is_archived, is_active FROM cost_codes WHERE id = $1`, [src.id]);
      assert.deepStrictEqual(s, { is_archived: true, is_active: false });
    });
  } finally {
    await cleanupCompany(companyId);
    await q(`DELETE FROM sessions WHERE sess->>'userId' = ANY($1)`, [userIds]).catch(() => {});
    await q(`DELETE FROM users WHERE id = ANY($1)`, [userIds]).catch((e) => console.warn("[cleanup] users:", e.message));
  }
}

async function cleanupCompany(id: string) {
  const steps: [string, any[]][] = [
    [`DELETE FROM activities WHERE company_id = $1 OR project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM labour_hours_budget WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM project_labour_forecasts WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM budgets WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM timesheets WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM bills WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM variations WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM estimates WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM user_project_access WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [id]],
    [`DELETE FROM projects WHERE company_id = $1`, [id]],
    [`DELETE FROM cost_codes WHERE company_id = $1`, [id]],
    [`DELETE FROM cost_categories WHERE company_id = $1`, [id]],
    [`DELETE FROM labour_cost_roles WHERE company_id = $1`, [id]],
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
    try { await cleanupCompany(companyId); } catch {}
    httpServer?.close();
    process.exit(1);
  });
