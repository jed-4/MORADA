/**
 * Knowledge Base: who can see and do what, everywhere a page could show up —
 * list, page, search, links, files, history, templates, trash, live updates.
 *
 * Same harness as operations-library.test.ts: the real Express app,
 * NODE_ENV=test (strict auth and permission checks), the dev database,
 * throwaway companies deleted at the end. Needs migrations 0187 + 0189.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file-if-exists=.env server/__tests__/knowledge-base.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import express from "express";
import assert from "node:assert";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { pool } from "../db";
import { audiences, orderBetween, subtreeIds } from "../services/knowledgeBase";
import {
  attachmentNames, audienceKind, defaultKnowledgeActions, editDistance, guessRoleGroups, rolesFor, searchPages, stripPageLinkLabels, widens,
} from "@shared/knowledgeBase";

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
  const u = await register(label.replace(/ /g, "-"));
  const role = await storage.createUserRole({ name: `${label} ${u.unique}`, companyId, userCategory, isBuiltIn: false } as any);
  const perm = (await storage.getPermissions()).find((x) => x.key === "business.knowledge");
  assert.ok(perm, "business.knowledge is not in the catalogue");
  await storage.setRolePermissions(role.id, [{ permissionId: perm!.id, allowedActions: actions as any }]);
  await storage.updateUser(u.userId, { companyId, roleId: role.id, userCategory } as any);
  return { roleId: role.id as string, cookie: await login(u.email, u.password) };
}

const PAGES = "/api/knowledge/pages";
const tree = (cookie: string, q = "") => api("GET", `/api/knowledge/tree${q}`, cookie);
const titles = (r: any) => (r.body.pages as any[]).map((p) => p.title);
const search = async (q: string, cookie: string, extra = "") =>
  (await api("GET", `/api/knowledge/search?q=${encodeURIComponent(q)}${extra}`, cookie)).body;

function pureTests() {
  const n = (id: string, parentId: string | null, viewRoleIds: string[] | null = null, audience: string | null = null) => ({ id, parentId, viewRoleIds, audience });
  const groups = { office: ["o1", "o2"], siteLeads: ["s1"] };
  return Promise.all([
    test("limits only narrow going down", () => {
      const a = audiences([n("a", null, ["r1", "r2"]), n("b", "a"), n("c", "b", ["r2", "r3"]), n("d", null)]);
      assert.deepStrictEqual([a.get("a"), a.get("b"), a.get("c"), a.get("d")], [["r1", "r2"], ["r1", "r2"], ["r2"], null]);
    }),
    test("a child wider than its section is held to the section", () => {
      const a = audiences([n("sec", null, null, "office"), n("page", "sec", null, "site_office")], groups);
      assert.deepStrictEqual(a.get("page")!.sort(), ["o1", "o2"]);
    }),
    test("a loop or missing parent closes to admins", () => {
      const a = audiences([n("a", "b"), n("b", "a"), n("c", "gone")]);
      assert.deepStrictEqual([a.get("a"), a.get("c")], [[], []]);
      assert.deepStrictEqual(subtreeIds([n("a", "b"), n("b", "a")], "a"), ["a", "b"]);
    }),
    test("widens, and what an audience is called", () => {
      assert.deepStrictEqual([widens(null, []), widens([], null), widens(["x"], ["x"]), widens(["x"], ["y"])], [false, true, false, true]);
      assert.deepStrictEqual(
        [null, rolesFor("office", null, groups), rolesFor("site_office", null, groups), ["o1"], []].map((a) => audienceKind(a, groups)),
        ["all", "office", "site_office", "custom", "custom"],
      );
    }),
    test("room between two pages, until there is none", () => {
      assert.deepStrictEqual([orderBetween(undefined, undefined), orderBetween(3, undefined), orderBetween(undefined, 3), orderBetween(1, 2)], [1, 4, 2, 1.5]);
      assert.strictEqual(orderBetween(1, 1), null);
      assert.strictEqual(orderBetween(1, 1 + 1e-9), null);
    }),
    test("default ticks by role name; an AI role is nobody's group", () => {
      assert.deepStrictEqual(defaultKnowledgeActions("Office Manager"), ["view", "add", "edit", "manage_templates"]);
      assert.deepStrictEqual(defaultKnowledgeActions("Site Manager"), ["view", "add", "edit"]);
      assert.deepStrictEqual(defaultKnowledgeActions("Carpenter"), ["view"]);
      const g = guessRoleGroups([{ id: "1", name: "AI Agent" }, { id: "2", name: "Site Lead" }, { id: "3", name: "Accounts" }, { id: "4", name: "Client Manager", userCategory: "client" }]);
      assert.deepStrictEqual(g, { office: ["3"], siteLeads: ["2"] });
    }),
    test("a link to a page never carries its title", () => {
      const link = '<p>See <span data-type="kb-link" data-kind="page" data-id="p1" data-label="Pay rates">Pay rates</span> and <span data-type="kb-link" data-kind="project" data-id="j" data-label="Job">Job</span></p>';
      const out = stripPageLinkLabels(link);
      assert.ok(!out.includes("Pay rates") && out.includes('data-id="p1"') && out.includes(">Job<"), out);
    }),
    test("search: highlights, files, typos", () => {
      const pages = [
        { id: "1", title: "Hilux", contentText: "Tyre pressure is 240 kPa when loaded.", fileNames: "" },
        { id: "2", title: "Forklift", contentText: "Check it daily.", fileNames: "Toyota & manual.pdf" },
      ];
      const body = searchPages(pages, "tyre pressure");
      assert.deepStrictEqual([body.hits[0].id, body.hits[0].match], ["1", "body"]);
      assert.deepStrictEqual(body.hits[0].snippet.filter((x) => x.hit).map((x) => x.text), ["Tyre", "pressure"]);
      assert.strictEqual(searchPages(pages, "manual").hits[0].match, "file");
      const typo = searchPages(pages, "tyre presure");
      assert.deepStrictEqual([typo.didYouMean, typo.hits[0].id], ["tyre pressure", "1"]);
      assert.deepStrictEqual(searchPages(pages, "xylophone"), { hits: [], didYouMean: null });
      assert.deepStrictEqual([editDistance("forklfit", "forklift"), editDistance("a", "abcdef")], [1, 3]);
      assert.strictEqual(attachmentNames('<div data-name="Toyota &amp; manual.pdf"></div>'), "Toyota & manual.pdf");
    }),
  ]);
}

async function main() {
  await pureTests();

  const app = express();
  app.use(express.json({ limit: "5mb" }));
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  const A = await createTenant("A");
  const B = await createTenant("B");
  try {
    const reader = await member(A.companyId, "Carpenter", ["view"]);
    const office = await member(A.companyId, "Office Manager", ["view", "add", "edit", "manage_templates"]);
    const site = await member(A.companyId, "Site Lead", ["view", "add", "edit", "delete"]);
    const ai = await member(A.companyId, "AI Agent", ["view", "add", "edit"]);
    const keeper = await member(A.companyId, "Estimator", ["view", "edit", "manage_visibility"]);
    const none = await member(A.companyId, "None", []);
    const client = await member(A.companyId, "Client", ["view", "add", "edit", "delete"], "client");
    const add = async (title: string, parentId: string | null = null, cookie = A.cookie, contentHtml?: string) => {
      const r = await api("POST", PAGES, cookie, { title, parentId, contentHtml });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      return r.body.id as string;
    };
    const limit = (id: string, audience: string | null, cookie = A.cookie, roleIds?: string[]) =>
      api("PUT", `${PAGES}/${id}/audience`, cookie, { audience, roleIds });

    const vehicles = await add("Vehicles");
    const trailer = await add("Trailer", vehicles);
    const wages = await add("Wages");
    const rates = await add("Rates", wages, A.cookie, "<p>Paid 1234 an hour, zebrawood</p>");

    await test("the whole team can read a page; a reader can't change anything", async () => {
      assert.deepStrictEqual(titles(await tree(reader.cookie)).sort(), ["Rates", "Trailer", "Vehicles", "Wages"]);
      assert.strictEqual((await api("GET", `${PAGES}/${trailer}`, reader.cookie)).status, 200);
      for (const [m, path, body] of [
        ["POST", PAGES, { title: "x" }], ["PATCH", `${PAGES}/${trailer}`, { title: "x" }], ["POST", `${PAGES}/${trailer}/move`, { parentId: null }],
        ["POST", `${PAGES}/${trailer}/duplicate`], ["DELETE", `${PAGES}/${trailer}`], ["PUT", `${PAGES}/${trailer}/audience`, { audience: null }],
        ["PUT", "/api/knowledge/settings", { office: [], siteLeads: [] }], ["GET", "/api/knowledge/trash"], ["GET", `${PAGES}/${trailer}/versions`],
        ["POST", "/api/knowledge/templates", { name: "x" }], ["DELETE", `/api/knowledge/trash/${trailer}`], ["POST", "/api/knowledge/files"],
      ] as Array<[string, string, any?]>) {
        assert.strictEqual((await api(m, path, reader.cookie, body)).status, 403, `${m} ${path}`);
      }
    });

    await test("no permission, or a client login, gets nothing", async () => {
      for (const c of [none.cookie, client.cookie]) {
        for (const path of ["/api/knowledge/tree", `${PAGES}/${trailer}`, "/api/knowledge/search?q=trailer", "/api/knowledge/templates"]) {
          assert.strictEqual((await api("GET", path, c)).status, 403, path);
        }
      }
      assert.strictEqual((await api("POST", PAGES, client.cookie, { title: "x" })).status, 403);
    });

    await test("an AI role can create and edit, but not delete or manage", async () => {
      const id = await add("By AI", vehicles, ai.cookie);
      assert.strictEqual((await api("PATCH", `${PAGES}/${id}`, ai.cookie, { contentHtml: "<p>hi</p>" })).status, 200);
      assert.strictEqual((await api("DELETE", `${PAGES}/${id}`, ai.cookie)).status, 403);
      assert.strictEqual((await limit(id, "office", ai.cookie)).status, 403);
      assert.strictEqual((await api("POST", "/api/knowledge/templates", ai.cookie, { name: "x" })).status, 403);
      assert.strictEqual((await api("DELETE", `${PAGES}/${id}`, site.cookie)).status, 204);
      assert.strictEqual((await api("DELETE", `/api/knowledge/trash/${id}`, ai.cookie)).status, 403);
    });

    await test("the last save wins, and History can put the first one back", async () => {
      await api("PATCH", `${PAGES}/${trailer}`, office.cookie, { contentHtml: "<p>Hitch lock 1234</p>" });
      const r = await api("PATCH", `${PAGES}/${trailer}`, A.cookie, { contentHtml: "<p>Oops</p>" });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.updatedByName, "A Knowledge");
      const versions = (await api("GET", `${PAGES}/${trailer}/versions`, office.cookie)).body;
      assert.deepStrictEqual(versions.map((v: any) => v.createdByName), ["A Knowledge", "Office-Manager Knowledge"]);
      const old = await api("GET", `${PAGES}/${trailer}/versions/${versions[1].id}`, office.cookie);
      assert.strictEqual(old.body.contentHtml, "<p>Hitch lock 1234</p>");
      assert.strictEqual((await api("GET", `${PAGES}/${rates}/versions/${versions[1].id}`, A.cookie)).status, 404);
      assert.strictEqual((await api("POST", `${PAGES}/${trailer}/versions/${versions[1].id}/restore`, office.cookie)).status, 204);
      assert.strictEqual((await api("GET", `${PAGES}/${trailer}`, reader.cookie)).body.contentHtml, "<p>Hitch lock 1234</p>");
      assert.strictEqual((await api("GET", `${PAGES}/${trailer}/versions`, office.cookie)).body.length, 3);
    });

    await test("an edit can't move a page, open it up, change its company or point its cover elsewhere", async () => {
      await api("PATCH", `${PAGES}/${trailer}`, office.cookie, { title: "Trailer", companyId: B.companyId, parentId: null, audience: "custom", viewRoleIds: [] });
      const r = await api("GET", `${PAGES}/${trailer}`, A.cookie);
      assert.deepStrictEqual([r.body.companyId, r.body.parentId, r.body.ownAudience, r.body.viewRoleIds], [A.companyId, vehicles, null, null]);
      assert.strictEqual((await api("PATCH", `${PAGES}/${trailer}`, office.cookie, { coverUrl: "https://example.com/x.png" })).status, 400);
    });

    await test("presets follow the role setting; pages inside follow the section", async () => {
      assert.strictEqual((await limit(wages, "office")).status, 204);
      assert.ok(titles(await tree(office.cookie)).includes("Rates"));
      for (const c of [reader.cookie, site.cookie, ai.cookie]) assert.deepStrictEqual(titles(await tree(c)).sort(), ["Trailer", "Vehicles"]);
      assert.strictEqual((await limit(wages, "site_office")).status, 204);
      assert.ok(titles(await tree(site.cookie)).includes("Rates"));
      assert.ok(!titles(await tree(reader.cookie)).includes("Rates"));
      // The same preset, now with carpenters counted as site leads.
      const g = (await tree(A.cookie)).body.groups;
      assert.strictEqual((await api("PUT", "/api/knowledge/settings", A.cookie, { ...g, siteLeads: [...g.siteLeads, reader.roleId, "not-a-role"] })).status, 204);
      assert.ok(titles(await tree(reader.cookie)).includes("Rates"));
      await api("PUT", "/api/knowledge/settings", A.cookie, g);
      assert.strictEqual((await limit(wages, "office")).status, 204);
    });

    await test("a page can narrow, never widen, and never past yourself", async () => {
      assert.strictEqual((await limit(rates, "site_office")).status, 400);
      assert.strictEqual((await limit(rates, "custom", A.cookie, [site.roleId])).status, 400);
      assert.strictEqual((await limit(rates, "custom", A.cookie, [office.roleId])).status, 204);
      assert.strictEqual((await limit(rates, null)).status, 204);
      assert.strictEqual((await limit(vehicles, "custom", keeper.cookie, [office.roleId])).status, 400);
      assert.strictEqual((await limit(vehicles, "office", office.cookie)).status, 403);
    });

    await test("a hidden page is 'Page not found' on every route, exactly like one that never existed", async () => {
      const versionId = "00000000-0000-0000-0000-000000000000";
      const calls = (id: string) => [
        ["GET", `${PAGES}/${id}`], ["PATCH", `${PAGES}/${id}`, { title: "x" }], ["POST", PAGES, { title: "x", parentId: id }],
        ["POST", `${PAGES}/${id}/move`, { parentId: null }], ["POST", `${PAGES}/${trailer}/move`, { parentId: id }],
        ["POST", `${PAGES}/${id}/duplicate`], ["DELETE", `${PAGES}/${id}`], ["POST", `${PAGES}/${id}/restore`],
        ["GET", `${PAGES}/${id}/versions`], ["GET", `${PAGES}/${id}/versions/${versionId}`], ["DELETE", `/api/knowledge/trash/${id}`],
      ] as Array<[string, string, any?]>;
      const real = calls(rates), fake = calls("does-not-exist");
      for (let i = 0; i < real.length; i++) {
        const [m, path, body] = real[i];
        const hidden = await api(m, path, site.cookie, body);
        const missing = await api(fake[i][0], fake[i][1], site.cookie, fake[i][2]);
        assert.deepStrictEqual([hidden.status, hidden.body], [404, { error: "Page not found" }], `${m} ${path}`);
        assert.deepStrictEqual(hidden, missing, `${m} ${path}`);
      }
    });

    await test("search covers words and files, and never hints at a hidden page", async () => {
      assert.deepStrictEqual((await search("1234", reader.cookie)).hits.map((h: any) => h.id), [trailer]);
      assert.strictEqual((await search("1234", A.cookie)).hits.length, 2);
      assert.deepStrictEqual(await search("zebrawood", reader.cookie), { hits: [], didYouMean: null });
      assert.deepStrictEqual(await search("zebrawod", reader.cookie), { hits: [], didYouMean: null });
      assert.strictEqual((await search("zebrawod", A.cookie)).didYouMean, "zebrawood");
      assert.deepStrictEqual((await search("%", reader.cookie)).hits, []);
    });

    await test("role lists reach only people who manage visibility", async () => {
      const page = (await api("GET", `${PAGES}/${rates}`, office.cookie)).body;
      assert.deepStrictEqual([page.restricted, page.audienceLabel], [true, "Office only"]);
      for (const k of ["viewRoleIds", "ownAudience", "effectiveRoleIds", "contentText"]) assert.ok(!(k in page), k);
      assert.ok(!("roles" in (await tree(office.cookie)).body) && !("groups" in (await tree(office.cookie)).body));
      assert.ok("effectiveRoleIds" in (await api("GET", `${PAGES}/${rates}`, keeper.cookie)).body);
    });

    await test("view as a role shows exactly what that role gets, for admins only", async () => {
      const seen = await tree(A.cookie, `?asRole=${site.roleId}`);
      assert.deepStrictEqual(titles(seen), titles(await tree(site.cookie)));
      assert.deepStrictEqual(seen.body.can, (await tree(site.cookie)).body.can);
      assert.deepStrictEqual(seen.body.asRole.hidden, [{ title: "Wages", count: 2 }]);
      assert.strictEqual((await api("GET", `${PAGES}/${rates}?asRole=${site.roleId}`, A.cookie)).status, 404);
      assert.deepStrictEqual((await search("zebrawood", A.cookie, `&asRole=${site.roleId}`)).hits, []);
      assert.deepStrictEqual(titles(await tree(A.cookie, `?asRole=${none.roleId}`)), []);
      const counts = (await tree(A.cookie)).body.roles;
      assert.strictEqual(counts.find((r: any) => r.id === site.roleId).pages, 2);
      for (const c of [office.cookie, keeper.cookie]) assert.strictEqual((await tree(c, `?asRole=${site.roleId}`)).status, 403);
      assert.strictEqual((await tree(A.cookie, `?asRole=${client.roleId}`)).status, 403);
    });

    await test("moving can't open a page up, or lose it, without Manage visibility", async () => {
      assert.strictEqual((await api("POST", `${PAGES}/${rates}/move`, office.cookie, { parentId: null })).status, 403);
      assert.strictEqual((await api("GET", `${PAGES}/${rates}`, reader.cookie)).status, 404);
    });

    await test("move and reorder; never inside itself; everyone gets the same order", async () => {
      const truck = await add("Truck", vehicles, office.cookie);
      const order = async () => (await tree(reader.cookie)).body.pages.filter((p: any) => p.parentId === vehicles).map((p: any) => p.title);
      assert.strictEqual((await api("POST", `${PAGES}/${truck}/move`, office.cookie, { parentId: vehicles, index: 0 })).status, 204);
      assert.deepStrictEqual(await order(), ["Truck", "Trailer"]);
      const ute = await add("Ute", vehicles, office.cookie);
      // Between the same two pages until the decimals run out, which renumbers.
      for (let i = 0; i < 30; i++) {
        const last = (await order())[2] === "Ute" ? ute : truck;
        assert.strictEqual((await api("POST", `${PAGES}/${last}/move`, office.cookie, { parentId: vehicles, index: 1 })).status, 204);
      }
      assert.strictEqual(new Set(await order()).size, 3);
      assert.strictEqual((await api("POST", `${PAGES}/${ute}/move`, office.cookie, { parentId: vehicles, index: 0 })).status, 204);
      assert.strictEqual((await order())[0], "Ute");
      for (const parentId of [trailer, vehicles]) assert.strictEqual((await api("POST", `${PAGES}/${vehicles}/move`, A.cookie, { parentId })).status, 400);
      assert.strictEqual((await api("POST", `${PAGES}/${truck}/move`, office.cookie, { parentId: trailer })).status, 204);
      assert.strictEqual((await api("GET", `${PAGES}/${truck}`, A.cookie)).body.parentId, trailer);
    });

    await test("duplicate copies what is inside, minus what you can't see", async () => {
      const secret = await add("Secret", trailer);
      await limit(secret, "custom", A.cookie, []);
      const r = await api("POST", `${PAGES}/${trailer}/duplicate`, office.cookie);
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      const pages = (await tree(A.cookie)).body.pages;
      assert.strictEqual(pages.find((p: any) => p.id === r.body.id).title, "Trailer (copy)");
      assert.deepStrictEqual(pages.filter((p: any) => p.parentId === r.body.id).map((p: any) => p.title), ["Truck"]);
      await api("DELETE", `${PAGES}/${r.body.id}`, A.cookie);
    });

    await test("a section holding hidden pages can't be deleted by someone who can't see them, or say why", async () => {
      const r = await api("DELETE", `${PAGES}/${trailer}`, site.cookie);
      assert.strictEqual(r.status, 403);
      assert.ok(!/private|hidden|secret/i.test(r.body.error), r.body.error);
      const secret = (await tree(A.cookie)).body.pages.find((p: any) => p.title === "Secret").id;
      await api("DELETE", `${PAGES}/${secret}`, A.cookie);
      assert.ok(!(await api("GET", "/api/knowledge/trash", site.cookie)).body.some((t: any) => t.title === "Secret"));
      assert.strictEqual((await api("POST", `${PAGES}/${secret}/restore`, site.cookie)).status, 404);
      // Emptying the page above would take it too.
      await api("DELETE", `${PAGES}/${trailer}`, A.cookie);
      assert.strictEqual((await api("DELETE", `/api/knowledge/trash/${trailer}`, site.cookie)).status, 403);
      await api("POST", `${PAGES}/${trailer}/restore`, A.cookie);
      assert.strictEqual((await api("DELETE", `/api/knowledge/trash/${secret}`, A.cookie)).status, 204);
    });

    await test("Trash takes the pages inside, and restore brings back exactly those", async () => {
      const old = await add("Old", vehicles);
      assert.strictEqual((await api("DELETE", `${PAGES}/${old}`, A.cookie)).status, 204);
      assert.strictEqual((await api("DELETE", `${PAGES}/${vehicles}`, site.cookie)).status, 204);
      assert.strictEqual((await api("GET", `${PAGES}/${trailer}`, A.cookie)).status, 404);
      const trash = (await api("GET", "/api/knowledge/trash", office.cookie)).body;
      const row = trash.find((t: any) => t.id === vehicles);
      assert.deepStrictEqual([row.title, row.inside], ["Vehicles", 3]);
      assert.strictEqual(trash.find((t: any) => t.id === old).from, "Vehicles");
      assert.strictEqual((await api("POST", `${PAGES}/${old}/restore`, A.cookie)).status, 409);
      assert.strictEqual((await api("POST", `${PAGES}/${vehicles}/restore`, office.cookie)).status, 204);
      const t = titles(await tree(A.cookie));
      assert.ok(t.includes("Trailer") && !t.includes("Old"), t.join());
      assert.strictEqual((await api("DELETE", `/api/knowledge/trash/${old}`, office.cookie)).status, 403);
      await pool.query(`UPDATE knowledge_pages SET deleted_at = now() - interval '31 days' WHERE id = $1`, [old]);
      assert.ok(!(await api("GET", "/api/knowledge/trash", A.cookie)).body.some((x: any) => x.id === old));
      assert.strictEqual((await pool.query(`SELECT 1 FROM knowledge_pages WHERE id = $1`, [old])).rowCount, 0);
    });

    await test("a file opens only for people who can see a page it is on", async () => {
      const form = new FormData();
      form.append("file", new Blob(["<h1>x</h1>"], { type: "text/html" }), "Rates – 2026.html");
      const up = await fetch(`${baseUrl}/api/knowledge/files`, { method: "POST", headers: { Cookie: A.cookie, "X-Forwarded-Proto": "https" }, body: form });
      const file = await up.json() as any;
      assert.strictEqual(up.status, 201, JSON.stringify(file));
      assert.strictEqual(file.name, "Rates – 2026.html");
      assert.ok(!JSON.stringify(file).includes("/objects/"));
      await api("PATCH", `${PAGES}/${rates}`, A.cookie, { contentHtml: `<div data-type="kb-file" data-src="${file.url}" data-name="Rates – 2026.html"></div>` });
      const open = (cookie: string) => fetch(`${baseUrl}${file.url}`, { headers: { Cookie: cookie, "X-Forwarded-Proto": "https" } });
      for (const [who, want] of [[office.cookie, 200], [site.cookie, 404], [reader.cookie, 404], [client.cookie, 403], [B.cookie, 404]] as Array<[string, number]>) {
        assert.strictEqual((await open(who)).status, want);
      }
      assert.match((await open(A.cookie)).headers.get("content-disposition") ?? "", /^attachment/);
      assert.strictEqual((await search("2026", A.cookie)).hits[0].match, "file");
      assert.deepStrictEqual((await search("2026", site.cookie)).hits, []);
    });

    await test("templates: managed by those with the tick, unseen by readers", async () => {
      const t = await api("POST", "/api/knowledge/templates", office.cookie, { name: "Ute", contentHtml: "<h2>Details</h2>" });
      assert.strictEqual(t.status, 201, JSON.stringify(t.body));
      assert.strictEqual((await api("PATCH", `/api/knowledge/templates/${t.body.id}`, office.cookie, { name: "Ute 2" })).body.name, "Ute 2");
      assert.deepStrictEqual((await api("GET", "/api/knowledge/templates", reader.cookie)).body, []);
      assert.strictEqual((await api("GET", "/api/knowledge/templates", site.cookie)).body.length, 1);
      assert.strictEqual((await api("DELETE", `/api/knowledge/templates/${t.body.id}`, site.cookie)).status, 403);
      for (const [m, body] of [["PATCH", { name: "x" }], ["DELETE"]] as Array<[string, any?]>) {
        assert.strictEqual((await api(m, `/api/knowledge/templates/${t.body.id}`, B.cookie, body)).status, 404);
      }
      assert.strictEqual((await api("DELETE", `/api/knowledge/templates/${t.body.id}`, office.cookie)).status, 204);
    });

    await test("another company sees and changes nothing", async () => {
      assert.deepStrictEqual((await tree(B.cookie)).body.pages, []);
      assert.deepStrictEqual((await search("trailer", B.cookie)).hits, []);
      assert.strictEqual((await tree(B.cookie, `?asRole=${site.roleId}`)).status, 403);
      const theirs = await add("Theirs", null, B.cookie);
      for (const [m, path, body] of [
        ["GET", `${PAGES}/${trailer}`], ["PATCH", `${PAGES}/${trailer}`, { title: "x" }], ["PUT", `${PAGES}/${trailer}/audience`, { audience: null }],
        ["POST", `${PAGES}/${trailer}/move`, { parentId: null }], ["POST", `${PAGES}/${theirs}/move`, { parentId: vehicles }],
        ["POST", PAGES, { title: "x", parentId: vehicles }], ["DELETE", `${PAGES}/${trailer}`], ["POST", `${PAGES}/${trailer}/restore`],
        ["POST", `${PAGES}/${trailer}/duplicate`], ["GET", `${PAGES}/${trailer}/versions`], ["DELETE", `/api/knowledge/trash/${trailer}`],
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
    `DELETE FROM knowledge_files WHERE company_id = ANY($1)`,
    `DELETE FROM knowledge_templates WHERE company_id = ANY($1)`,
    `DELETE FROM knowledge_settings WHERE company_id = ANY($1)`,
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
