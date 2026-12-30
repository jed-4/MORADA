/**
 * Knowledge Base: who can see and change which pages, moves, delete + undo,
 * edit clashes and company isolation.
 *
 * Same harness as operations-library.test.ts: the real Express app,
 * NODE_ENV=test (strict auth and permission checks), the dev database,
 * throwaway companies deleted at the end. Needs migration 0187.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file-if-exists=.env server/__tests__/knowledge-base.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import express from "express";
import assert from "node:assert";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { pool } from "../db";
import { audiences, subtreeIds, widens } from "../services/knowledgeBase";

let baseUrl = "";
let httpServer: any = null;
let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ✗ ${name}\n      ${err?.message || err}`);
  }
}

const HEADERS = { "Content-Type": "application/json", "X-Forwarded-Proto": "https" };

async function api(method: string, path: string, cookie: string, body?: any) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...HEADERS, Cookie: cookie },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json };
}

async function register(label: string) {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `knowledge-${label}-${unique}@tenanttest.local`;
  const password = "TenantTest123!";
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ email, password, firstName: label, lastName: "Knowledge", agreeToTerms: true }),
  });
  const regText = await reg.text();
  assert.strictEqual(reg.status, 200, `register ${label}: ${regText}`);
  return { userId: JSON.parse(regText).user.id as string, email, password, unique };
}

async function login(email: string, password: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: HEADERS, body: JSON.stringify({ email, password }) });
  assert.strictEqual(res.status, 200, `login ${email}`);
  const cookie = ((res.headers as any).getSetCookie?.() ?? [])
    .find((c: string) => c.startsWith("connect.sid="))?.split(";")[0];
  assert.ok(cookie, `no session cookie for ${email}`);
  return cookie as string;
}

async function createTenant(label: string) {
  const u = await register(label);
  const company = await storage.createCompany({ name: `Knowledge Co ${label} ${u.unique}` } as any, u.userId);
  return { userId: u.userId, companyId: company.id as string, cookie: await login(u.email, u.password) };
}

/** A login in `companyId` holding only the given Knowledge Base actions. */
async function member(companyId: string, label: string, actions: string[], userCategory = "team") {
  const u = await register(label);
  const role = await storage.createUserRole({ name: `${label} ${u.unique}`, companyId, userCategory, isBuiltIn: false } as any);
  const perm = (await storage.getPermissions()).find((x) => x.key === "business.knowledge");
  assert.ok(perm, "business.knowledge is not in the catalogue");
  await storage.setRolePermissions(role.id, [{ permissionId: perm!.id, allowedActions: actions as any }]);
  await storage.updateUser(u.userId, { companyId, roleId: role.id, userCategory } as any);
  return { roleId: role.id as string, cookie: await login(u.email, u.password) };
}

const PAGES = "/api/knowledge/pages";
const titles = (r: any) => r.body.map((p: any) => p.title);

async function main() {
  const n = (id: string, parentId: string | null, viewRoleIds: string[] | null = null) => ({ id, parentId, viewRoleIds });
  await test("limits only narrow going down", () => {
    const a = audiences([n("a", null, ["r1", "r2"]), n("b", "a"), n("c", "b", ["r2", "r3"]), n("d", null)]);
    assert.deepStrictEqual([a.get("a"), a.get("b"), a.get("c"), a.get("d")], [["r1", "r2"], ["r1", "r2"], ["r2"], null]);
  });
  await test("a loop or missing parent closes to admins", () => {
    const a = audiences([n("a", "b"), n("b", "a"), n("c", "gone")]);
    assert.deepStrictEqual([a.get("a"), a.get("c")], [[], []]);
    assert.deepStrictEqual(subtreeIds([n("a", "b"), n("b", "a")], "a"), ["a", "b"]);
  });
  await test("widens", () => {
    assert.deepStrictEqual([widens(null, []), widens([], null), widens(["x"], ["x"]), widens(["x"], ["y"])], [false, true, false, true]);
  });

  const app = express();
  app.use(express.json());
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  const A = await createTenant("A");
  const B = await createTenant("B");
  try {
    const reader = await member(A.companyId, "Reader", ["view"]);
    const editor = await member(A.companyId, "Editor", ["view", "add", "edit", "delete"]);
    const none = await member(A.companyId, "None", []);
    const client = await member(A.companyId, "Client", ["view", "add", "edit", "delete"], "client");
    const add = async (title: string, parentId: string | null = null, cookie = A.cookie) => {
      const r = await api("POST", PAGES, cookie, { title, parentId });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      return r.body.id as string;
    };
    const vehicles = await add("Vehicles");
    const trailer = await add("Trailer", vehicles);
    const wages = await add("Wages");
    const rates = await add("Rates", wages);

    await test("the whole team can read a page; a reader can't change anything", async () => {
      assert.deepStrictEqual(titles(await api("GET", PAGES, reader.cookie)).sort(), ["Rates", "Trailer", "Vehicles", "Wages"]);
      assert.strictEqual((await api("GET", `${PAGES}/${trailer}`, reader.cookie)).status, 200);
      assert.strictEqual((await api("POST", PAGES, reader.cookie, { title: "x" })).status, 403);
      assert.strictEqual((await api("PATCH", `${PAGES}/${trailer}`, reader.cookie, { version: 1, title: "x" })).status, 403);
      assert.strictEqual((await api("POST", `${PAGES}/${trailer}/move`, reader.cookie, { parentId: null })).status, 403);
      assert.strictEqual((await api("DELETE", `${PAGES}/${trailer}`, reader.cookie)).status, 403);
    });

    await test("no permission, or a client login, gets nothing", async () => {
      for (const c of [none.cookie, client.cookie]) {
        for (const path of [PAGES, `${PAGES}/${trailer}`, "/api/knowledge/search?q=trailer"]) {
          assert.strictEqual((await api("GET", path, c)).status, 403, path);
        }
      }
      assert.strictEqual((await api("POST", PAGES, client.cookie, { title: "x" })).status, 403);
    });

    await test("an editor can write; a clash is refused, not overwritten", async () => {
      const r = await api("PATCH", `${PAGES}/${trailer}`, editor.cookie, { version: 1, contentHtml: "<p>Hitch lock 1234</p>", contentText: "Hitch lock 1234" });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.version, 2);
      assert.strictEqual(r.body.updatedByName, "Editor Knowledge");
      assert.strictEqual((await api("PATCH", `${PAGES}/${trailer}`, A.cookie, { version: 1, contentHtml: "<p>old</p>" })).status, 409);
      assert.strictEqual((await api("GET", `${PAGES}/${trailer}`, reader.cookie)).body.contentHtml, "<p>Hitch lock 1234</p>");
    });

    await test("an edit can't move a page, open it up or change its company", async () => {
      await api("PATCH", `${PAGES}/${trailer}`, editor.cookie, { version: 2, title: "Trailer", companyId: B.companyId, parentId: null, viewRoleIds: [] });
      const r = await api("GET", `${PAGES}/${trailer}`, A.cookie);
      assert.strictEqual(r.body.companyId, A.companyId);
      assert.strictEqual(r.body.parentId, vehicles);
      assert.strictEqual(r.body.viewRoleIds, null);
    });

    await test("only an admin limits a page, and everything inside follows", async () => {
      assert.strictEqual((await api("PUT", `${PAGES}/${wages}/access`, editor.cookie, { viewRoleIds: [] })).status, 403);
      assert.strictEqual((await api("PUT", `${PAGES}/${wages}/access`, A.cookie, { viewRoleIds: [] })).status, 204);
      for (const c of [reader.cookie, editor.cookie]) {
        assert.deepStrictEqual(titles(await api("GET", PAGES, c)).sort(), ["Trailer", "Vehicles"]);
        for (const id of [wages, rates]) assert.strictEqual((await api("GET", `${PAGES}/${id}`, c)).status, 404);
      }
      assert.strictEqual((await api("PATCH", `${PAGES}/${rates}`, editor.cookie, { version: 1, title: "x" })).status, 404);
      assert.strictEqual((await api("POST", PAGES, editor.cookie, { title: "x", parentId: wages })).status, 404);
      assert.strictEqual((await api("POST", `${PAGES}/${trailer}/move`, editor.cookie, { parentId: wages })).status, 404);
      assert.strictEqual((await api("DELETE", `${PAGES}/${wages}`, editor.cookie)).status, 404);
      assert.strictEqual((await api("GET", PAGES, A.cookie)).body.length, 4);
    });

    await test("search finds words, but never in a private page", async () => {
      await api("PATCH", `${PAGES}/${rates}`, A.cookie, { version: 1, contentHtml: "<p>1234 an hour</p>", contentText: "1234 an hour" });
      assert.deepStrictEqual((await api("GET", "/api/knowledge/search?q=1234", reader.cookie)).body, [trailer]);
      assert.strictEqual((await api("GET", "/api/knowledge/search?q=1234", A.cookie)).body.length, 2);
      assert.deepStrictEqual((await api("GET", "/api/knowledge/search?q=%25", reader.cookie)).body, []);
    });

    await test("role lists reach admins only; others just see 'restricted'", async () => {
      await api("PUT", `${PAGES}/${wages}/access`, A.cookie, { viewRoleIds: [editor.roleId] });
      const page = (await api("GET", `${PAGES}/${rates}`, editor.cookie)).body;
      assert.strictEqual(page.restricted, true);
      assert.ok(!("viewRoleIds" in page) && !("audience" in page));
      assert.deepStrictEqual((await api("GET", `${PAGES}/${rates}`, A.cookie)).body.audience, [editor.roleId]);
      assert.strictEqual((await api("GET", `${PAGES}/${rates}`, reader.cookie)).status, 404);
    });

    await test("an editor can't open a private page up by moving it out", async () => {
      assert.strictEqual((await api("POST", `${PAGES}/${rates}/move`, editor.cookie, { parentId: null })).status, 403);
      assert.strictEqual((await api("GET", `${PAGES}/${rates}`, reader.cookie)).status, 404);
    });

    await test("move and reorder; never inside itself", async () => {
      const truck = await add("Truck", vehicles, editor.cookie);
      assert.strictEqual((await api("POST", `${PAGES}/${truck}/move`, editor.cookie, { parentId: vehicles, index: 0 })).status, 204);
      const order = (await api("GET", PAGES, A.cookie)).body.filter((p: any) => p.parentId === vehicles).map((p: any) => p.title);
      assert.deepStrictEqual(order, ["Truck", "Trailer"]);
      assert.strictEqual((await api("POST", `${PAGES}/${vehicles}/move`, A.cookie, { parentId: trailer })).status, 400);
      assert.strictEqual((await api("POST", `${PAGES}/${vehicles}/move`, A.cookie, { parentId: vehicles })).status, 400);
      assert.strictEqual((await api("POST", `${PAGES}/${truck}/move`, editor.cookie, { parentId: null })).status, 204);
      assert.strictEqual((await api("GET", `${PAGES}/${truck}`, A.cookie)).body.parentId, null);
    });

    await test("delete takes the pages inside; undo brings back exactly those", async () => {
      const old = await add("Old", vehicles);
      assert.strictEqual((await api("DELETE", `${PAGES}/${old}`, A.cookie)).status, 204);
      assert.strictEqual((await api("DELETE", `${PAGES}/${vehicles}`, editor.cookie)).status, 204);
      assert.strictEqual((await api("GET", `${PAGES}/${trailer}`, A.cookie)).status, 404);
      assert.strictEqual((await api("POST", `${PAGES}/${old}/restore`, A.cookie)).status, 409);
      assert.strictEqual((await api("POST", `${PAGES}/${vehicles}/restore`, editor.cookie)).status, 204);
      const t = titles(await api("GET", PAGES, A.cookie));
      assert.ok(t.includes("Trailer") && !t.includes("Old"), t.join());
    });

    await test("a page holding private pages can't be deleted by someone who can't see them", async () => {
      const secret = await add("Secret", vehicles);
      await api("PUT", `${PAGES}/${secret}/access`, A.cookie, { viewRoleIds: [] });
      assert.strictEqual((await api("DELETE", `${PAGES}/${vehicles}`, editor.cookie)).status, 403);
      await api("DELETE", `${PAGES}/${secret}`, A.cookie);
      assert.strictEqual((await api("POST", `${PAGES}/${secret}/restore`, editor.cookie)).status, 404);
    });

    await test("another company sees and changes nothing", async () => {
      assert.deepStrictEqual((await api("GET", PAGES, B.cookie)).body, []);
      assert.deepStrictEqual((await api("GET", "/api/knowledge/search?q=trailer", B.cookie)).body, []);
      const theirs = await add("Theirs", null, B.cookie);
      for (const [m, path, body] of [
        ["GET", `${PAGES}/${trailer}`], ["PATCH", `${PAGES}/${trailer}`, { version: 2, title: "x" }],
        ["PUT", `${PAGES}/${trailer}/access`, { viewRoleIds: [] }], ["POST", `${PAGES}/${trailer}/move`, { parentId: null }],
        ["POST", `${PAGES}/${theirs}/move`, { parentId: vehicles }], ["POST", PAGES, { title: "x", parentId: vehicles }],
        ["DELETE", `${PAGES}/${trailer}`], ["POST", `${PAGES}/${trailer}/restore`],
      ] as Array<[string, string, any?]>) {
        assert.strictEqual((await api(m, path, B.cookie, body)).status, 404, `${m} ${path}`);
      }
    });
  } finally {
    await cleanup([A.companyId, B.companyId]);
  }
}

async function cleanup(companyIds: string[]) {
  const stmts = [
    `DELETE FROM knowledge_pages WHERE company_id = ANY($1)`,
    `DELETE FROM notes WHERE company_id = ANY($1)`,
    `DELETE FROM activities WHERE company_id = ANY($1)`,
    `DELETE FROM projects WHERE company_id = ANY($1)`,
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM user_roles WHERE company_id = ANY($1))`,
    `DELETE FROM sessions WHERE sess->>'userId' IN (SELECT id FROM users WHERE company_id = ANY($1))`,
    `DELETE FROM company_settings WHERE company_id = ANY($1)`,
    `DELETE FROM users WHERE company_id = ANY($1)`,
    `DELETE FROM user_roles WHERE company_id = ANY($1)`,
    `DELETE FROM companies WHERE id = ANY($1)`,
  ];
  for (const s of stmts) {
    try { await pool.query(s, [companyIds]); } catch (err: any) { console.warn(`[cleanup] skipped: ${err?.message || err}`); }
  }
}

async function shutdown(code: number) {
  try { await new Promise<void>((resolve) => httpServer?.close(() => resolve())); } catch {}
  try { await pool.end(); } catch {}
  console.log(`\nknowledge-base: ${passed} passed, ${failed} failed`);
  process.exit(code);
}

main()
  .then(() => shutdown(failed > 0 ? 1 : 0))
  .catch((err) => { console.error("\nFATAL: test harness crashed\n", err); shutdown(1); });
