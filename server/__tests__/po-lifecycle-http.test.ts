/**
 * The purchase order lifecycle over HTTP, with strict permissions
 * (NODE_ENV=test, so the development permission bypass is OFF).
 *
 *   Draft → Approved → Sent → Accepted → … and Cancelled from anywhere.
 *
 * Builds one throwaway company on the dev database with:
 *   - an admin (approves and sends),
 *   - an "AI Agent" role: financial.purchase_orders view/add/edit, NO approve
 *     or send — it may create and edit Drafts and nothing more.
 * Checks the step rules, the 403s, the revert-to-Draft on editing an Approved
 * PO, the activity log, and that the Forecast's Committed figure moves at
 * Approved (not Draft) and drops out on Cancel. Everything it creates is
 * deleted again.
 *
 * Needs migration 0180 on the database it runs against.
 * Run with:  NODE_ENV=test npx tsx --env-file=.env server/__tests__/po-lifecycle-http.test.ts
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
const failures: string[] = [];

async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { failed++; failures.push(name); console.error(`  ✗ ${name}\n      ${err?.message || err}`); }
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
const password = "PoLifecycle123!";
const userIds: string[] = [];
let companyId = "";

async function register(label: string): Promise<string> {
  const email = `po-lifecycle-${label}-${unique}@potest.local`;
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

async function permissionId(key: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const found = (await storage.getPermissions()).find((p) => p.key === key);
    if (found) return found.id;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`permission ${key} was never seeded`);
}

async function makeRole(name: string, grants: Record<string, string[]>): Promise<string> {
  const role = await storage.createUserRole({ companyId, name: `${name} ${unique}`, userCategory: "team", isBuiltIn: false } as any);
  for (const [key, actions] of Object.entries(grants)) {
    await storage.createRolePermission({ roleId: role.id, permissionId: await permissionId(key), allowedActions: actions } as any);
  }
  return role.id;
}

async function teamMember(label: string, roleId: string, projectIds: string[]): Promise<string> {
  const email = await register(label);
  const id = userIds[userIds.length - 1];
  await pool.query(`UPDATE users SET company_id = $1, role_id = $2, user_category = 'team' WHERE id = $3`, [companyId, roleId, id]);
  for (const p of projectIds) await storage.grantProjectAccess(id, p, "full", id);
  return login(email);
}

async function main() {
  const app = express();
  app.use(express.json({ limit: "5mb" }));
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log(`\nPO lifecycle over HTTP (server on ${baseUrl})\n`);

  const adminEmail = await register("admin");
  const adminId = userIds[0];
  const company = await storage.createCompany({ name: `PO Lifecycle Co ${unique}` } as any, adminId);
  companyId = company.id;
  const admin = await login(adminEmail);

  try {
    const project = await storage.createProject({ jobNumber: "T101", name: `PO P ${unique}`, companyId, ownerId: adminId, projectStatus: "construction", projectSubStatus: "construction_active" } as any);
    const agentRole = await makeRole("AI Agent", { "financial.purchase_orders": ["view", "add", "edit"] });
    const agent = await teamMember("agent", agentRole, [project.id]);

    const createPO = async (cookie: string, title: string) => {
      const r = await api("POST", "/api/purchase-orders", {
        cookie,
        body: { projectId: project.id, poType: "main", title, supplierName: "Test Supplier", gstMode: "exclusive" },
      });
      assert.strictEqual(r.status, 201, `create PO: ${r.status} ${JSON.stringify(r.body)}`);
      const line = await api("POST", `/api/purchase-orders/${r.body.id}/items`, {
        cookie,
        body: { description: "Line", quantity: "1", unitPrice: 100_000, total: 100_000, unit: "each" },
      });
      assert.ok(line.status === 201, `add line: ${line.status} ${JSON.stringify(line.body)}`);
      return r.body.id as string;
    };
    const statusOf = async (id: string) => (await api("GET", `/api/purchase-orders/${id}`, { cookie: admin })).body?.status;
    const committed = async () => {
      const r = await api("GET", `/api/projects/${project.id}/cost-summary`, { cookie: admin });
      assert.strictEqual(r.status, 200, `cost-summary: ${r.status} ${JSON.stringify(r.body)?.slice(0, 200)}`);
      return { committed: r.body.totals.committedCents as number, drafts: r.body.forecast?.draftPurchaseOrders?.totalExCents as number };
    };

    // ── AI Agent role ──
    let agentPo = "";
    await test("AI Agent can create a Draft and edit it", async () => {
      agentPo = await createPO(agent, "Agent PO");
      assert.strictEqual(await statusOf(agentPo), "draft");
      const r = await api("PATCH", `/api/purchase-orders/${agentPo}`, { cookie: agent, body: { title: "Agent PO (edited)" } });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    });
    await test("AI Agent gets 403 approving", async () => {
      const r = await api("PATCH", `/api/purchase-orders/${agentPo}`, { cookie: agent, body: { status: "approved" } });
      assert.strictEqual(r.status, 403);
      assert.strictEqual(r.body.code, "PO_APPROVE_REQUIRED");
      assert.match(r.body.error, /approve/i);
    });
    await test("AI Agent gets 403 approving in bulk", async () => {
      const r = await api("POST", `/api/purchase-orders/bulk-status`, { cookie: agent, body: { ids: [agentPo], status: "approved" } });
      assert.strictEqual(r.status, 403);
    });
    await test("AI Agent gets 403 sending", async () => {
      const r = await api("POST", `/api/purchase-orders/${agentPo}/send`, { cookie: agent, body: {} });
      assert.strictEqual(r.status, 403);
    });
    await test("Draft can't skip to Sent, even for an admin (409)", async () => {
      const r = await api("PATCH", `/api/purchase-orders/${agentPo}`, { cookie: admin, body: { status: "sent" } });
      assert.strictEqual(r.status, 409);
      const s = await api("POST", `/api/purchase-orders/${agentPo}/send`, { cookie: admin, body: {} });
      assert.strictEqual(s.status, 409);
      assert.strictEqual(await statusOf(agentPo), "draft");
    });

    // ── Forecast: Draft isn't committed; Approved is ──
    const before = await committed();
    await test("a Draft is not committed, but shows as Draft POs", async () => {
      assert.strictEqual(before.committed, 0);
      assert.ok(before.drafts >= 100_000, `drafts ${before.drafts}`);
    });
    await test("admin approves: Committed moves at Approved", async () => {
      const r = await api("PATCH", `/api/purchase-orders/${agentPo}`, { cookie: admin, body: { status: "approved" } });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.status, "approved");
      assert.ok(r.body.approvedAt, "approvedAt stamped");
      const after = await committed();
      assert.ok(after.committed >= 100_000, `committed ${after.committed}`);
    });
    await test("AI Agent gets 403 editing an Approved PO (details and lines)", async () => {
      const r = await api("PATCH", `/api/purchase-orders/${agentPo}`, { cookie: agent, body: { title: "sneaky" } });
      assert.strictEqual(r.status, 403);
      assert.strictEqual(r.body.code, "PO_APPROVED_LOCKED");
      const l = await api("POST", `/api/purchase-orders/${agentPo}/items`, {
        cookie: agent, body: { description: "Extra", quantity: "1", unitPrice: 5_000, total: 5_000, unit: "each" },
      });
      assert.strictEqual(l.status, 403);
      assert.strictEqual(await statusOf(agentPo), "approved");
    });
    await test("admin editing an Approved PO's lines sends it back to Draft", async () => {
      const l = await api("POST", `/api/purchase-orders/${agentPo}/items`, {
        cookie: admin, body: { description: "Extra", quantity: "1", unitPrice: 5_000, total: 5_000, unit: "each" },
      });
      assert.strictEqual(l.status, 201, JSON.stringify(l.body));
      assert.strictEqual(await statusOf(agentPo), "draft");
      assert.strictEqual((await committed()).committed, 0);
    });
    await test("full run as admin: Draft → Approved → Sent → Accepted", async () => {
      for (const s of ["approved", "sent", "accepted"]) {
        const r = await api("PATCH", `/api/purchase-orders/${agentPo}`, { cookie: admin, body: { status: s } });
        assert.strictEqual(r.status, 200, `${s}: ${JSON.stringify(r.body)}`);
        assert.strictEqual(r.body.status, s);
      }
    });
    await test("every status change is in the PO's activity, with who", async () => {
      const r = await api("GET", `/api/purchase-orders/${agentPo}/activity`, { cookie: admin });
      assert.strictEqual(r.status, 200);
      const moves = (r.body as any[]).map((e) => `${e.metadata.from}>${e.metadata.to}`).reverse();
      assert.deepStrictEqual(moves, ["draft>approved", "approved>draft", "draft>approved", "approved>sent", "sent>accepted"]);
      assert.ok((r.body as any[]).every((e) => e.userName), "names recorded");
    });
    await test("Cancel from Accepted (with a reason) drops it from Committed", async () => {
      assert.ok((await committed()).committed >= 105_000);
      const r = await api("PATCH", `/api/purchase-orders/${agentPo}`, { cookie: admin, body: { status: "cancelled", cancelReason: "supplier pulled out" } });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.cancelReason, "supplier pulled out");
      assert.ok(r.body.cancelledAt);
      assert.strictEqual((await committed()).committed, 0);
    });
    await test("nothing leaves Cancelled", async () => {
      const r = await api("PATCH", `/api/purchase-orders/${agentPo}`, { cookie: admin, body: { status: "draft" } });
      assert.strictEqual(r.status, 409);
    });

    // Cancel from Draft and from Approved too.
    await test("Cancel works from Draft and from Approved", async () => {
      const a = await createPO(admin, "Cancel me draft");
      assert.strictEqual((await api("PATCH", `/api/purchase-orders/${a}`, { cookie: admin, body: { status: "cancelled" } })).status, 200);
      const b = await createPO(admin, "Cancel me approved");
      await api("PATCH", `/api/purchase-orders/${b}`, { cookie: admin, body: { status: "approved" } });
      assert.strictEqual((await api("PATCH", `/api/purchase-orders/${b}`, { cookie: admin, body: { status: "cancelled" } })).status, 200);
      assert.strictEqual((await committed()).committed, 0);
    });
    await test("AI Agent's site PO starts as Draft (it can't issue one)", async () => {
      const cc = await pool.query(`INSERT INTO cost_codes (company_id, code, title) VALUES ($1, '999', 'Test materials') RETURNING id`, [companyId]);
      const r = await api("POST", "/api/purchase-orders", {
        cookie: agent,
        body: { projectId: project.id, poType: "site", title: "Agent site PO", description: "Screws", supplierName: "Hardware", total: 11_000, costCodeId: cc.rows[0].id },
      });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(r.body.status, "draft");
    });
  } finally {
    await cleanup();
  }

  console.log(`\n${passed} passed, ${failed} failed\n`);
  if (failed > 0) console.error("Failed tests:\n  - " + failures.join("\n  - "));
}

async function cleanup() {
  const stmts: Array<[string, any[]]> = [
    [`DELETE FROM activities WHERE company_id = $1`, [companyId]],
    [`DELETE FROM purchase_order_items WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE company_id = $1)`, [companyId]],
    [`DELETE FROM purchase_orders WHERE company_id = $1`, [companyId]],
    [`DELETE FROM cost_codes WHERE company_id = $1`, [companyId]],
    [`DELETE FROM budget_line_items WHERE budget_id IN (SELECT b.id FROM budgets b JOIN projects p ON p.id = b.project_id WHERE p.company_id = $1)`, [companyId]],
    [`DELETE FROM budgets WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1)`, [companyId]],
    [`DELETE FROM user_project_access WHERE user_id = ANY($1)`, [userIds]],
    [`DELETE FROM projects WHERE company_id = $1`, [companyId]],
    [`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM user_roles WHERE company_id = $1)`, [companyId]],
    [`DELETE FROM sessions WHERE sess->>'userId' = ANY($1)`, [userIds]],
    [`DELETE FROM users WHERE id = ANY($1)`, [userIds]],
    [`DELETE FROM user_roles WHERE company_id = $1`, [companyId]],
    [`DELETE FROM companies WHERE id = $1`, [companyId]],
  ];
  for (const [sql, params] of stmts) {
    try { await pool.query(sql, params); } catch (err: any) { console.warn(`[cleanup] ${sql.slice(0, 50)}… skipped: ${err?.message || err}`); }
  }
}

main()
  .then(async () => {
    try { await new Promise<void>((resolve) => httpServer?.close(() => resolve())); } catch {}
    try { await pool.end(); } catch {}
    process.exit(failed > 0 ? 1 : 0);
  })
  .catch(async (err) => {
    console.error("\nFATAL: test harness crashed\n", err);
    try { await cleanup(); } catch {}
    try { await new Promise<void>((resolve) => httpServer?.close(() => resolve())); } catch {}
    try { await pool.end(); } catch {}
    process.exit(1);
  });
