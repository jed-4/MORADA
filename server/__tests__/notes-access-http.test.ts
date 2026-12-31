/**
 * Notes access over HTTP, as the web page and the phone call it.
 *
 * A site worker could read every project note (BUDGET included) on their
 * phone: /api/notes checked only the company and "private". This boots the
 * real routes with strict auth (NODE_ENV=test, so the development permission
 * bypass is OFF) against the dev database, builds one throwaway company with
 * an admin, a PM and a field worker on two projects, and checks every note
 * route — in every list scope (project, business, all: shared/featureScope.ts)
 * — and the minutes list in the same scopes. Everything it creates is deleted
 * again.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file=.env server/__tests__/notes-access-http.test.ts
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
      "X-Forwarded-Proto": "https", // secure session cookie over the plain-HTTP test socket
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
const password = "NotesAccess123!";
const userIds: string[] = [];
let companyId = "";

async function register(label: string): Promise<string> {
  const email = `notes-access-${label}-${unique}@notetest.local`;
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
    await new Promise((r) => setTimeout(r, 500)); // boot seeding is async
  }
  throw new Error(`permission ${key} was never seeded`);
}

/** A custom (not built-in) team role with exactly these grants. */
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
  console.log(`\nNotes access over HTTP (server on ${baseUrl})\n`);

  // Admin (General Manager, built-in) owns the company.
  const adminEmail = await register("admin");
  const adminId = userIds[0];
  const company = await storage.createCompany({ name: `Notes Access Co ${unique}` } as any, adminId);
  companyId = company.id;
  const admin = await login(adminEmail);

  try {
    const p1 = await storage.createProject({ jobNumber: "T101", name: `P1 ${unique}`, companyId, ownerId: adminId, projectStatus: "construction", projectSubStatus: "construction_active" } as any);
    const p2 = await storage.createProject({ jobNumber: "T102", name: `P2 ${unique}`, companyId, ownerId: adminId, projectStatus: "construction", projectSubStatus: "construction_active" } as any);

    const carpenterRole = await makeRole("Carpenter", { "projects.notes": ["view", "add", "edit"], "projects.minutes": ["view"] });
    const pmRole = await makeRole("PM", {
      "projects.notes": ["view", "add", "edit", "delete"], "projects.notes_office": ["view"],
      "business.notes": ["view", "add"], "projects.minutes": ["view", "add"],
    });
    const noNotesRole = await makeRole("Labourer", {});

    const owen = await teamMember("owen", carpenterRole, [p1.id]);
    const pm = await teamMember("pm", pmRole, [p1.id]);
    const temp = await teamMember("temp", noNotesRole, [p1.id]);

    const make = async (projectId: string, title: string, visibility?: string) => {
      const r = await api("POST", "/api/notes", {
        cookie: admin,
        body: { title, content: "", contentHtml: `<p>${title}&nbsp;body</p>`, projectId, category: "General", ...(visibility ? { visibility } : {}) },
      });
      assert.strictEqual(r.status, 201, `create ${title}: ${JSON.stringify(r.body)}`);
      return r.body;
    };
    const budget = await make(p1.id, "BUDGET", "office");
    const legacy = await make(p1.id, "OLD DEFAULT", "team_only"); // what old builds still send
    const site = await make(p1.id, "SITE", "team");
    const finals = await make(p1.id, "FINAL ITEMS", "client");
    const mine = await make(p1.id, "ADMIN PRIVATE", "private");
    const other = await make(p2.id, "P2 TEAM", "team");
    const unset = await make(p1.id, "NO LEVEL GIVEN");

    const titles = async (cookie: string, projectId: string) => {
      const r = await api("GET", `/api/notes?projectId=${projectId}`, { cookie });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      return (r.body as any[]).map((n) => n.title).sort();
    };

    await test("stored levels: no level → office; old 'team_only' → office; plain text has no entities", async () => {
      assert.strictEqual(unset.visibility, "office");
      assert.strictEqual(legacy.visibility, "office");
      assert.strictEqual(site.contentText, "SITE body");
    });

    await test("field worker on P1 sees only Team + Client notes", async () => {
      assert.deepStrictEqual(await titles(owen, p1.id), ["FINAL ITEMS", "SITE"]);
    });

    await test("field worker can't open, edit, archive, delete or list files of an office note (404)", async () => {
      assert.strictEqual((await api("GET", `/api/notes/${budget.id}`, { cookie: owen })).status, 404);
      assert.strictEqual((await api("PATCH", `/api/notes/${budget.id}`, { cookie: owen, body: { title: "x" } })).status, 404);
      assert.strictEqual((await api("POST", `/api/notes/${budget.id}/archive`, { cookie: owen })).status, 404);
      assert.strictEqual((await api("DELETE", `/api/notes/${budget.id}`, { cookie: owen })).status, 404);
      assert.strictEqual((await api("GET", `/api/notes/${budget.id}/attachments`, { cookie: owen })).status, 404);
      assert.strictEqual((await api("GET", `/api/notes/${mine.id}`, { cookie: owen })).status, 404);
    });

    await test("field worker sees nothing on a project they aren't on, and can't write there", async () => {
      assert.deepStrictEqual(await titles(owen, p2.id), []);
      assert.strictEqual((await api("GET", `/api/notes/${other.id}`, { cookie: owen })).status, 404);
      const r = await api("POST", "/api/notes", { cookie: owen, body: { title: "sneak", content: "", projectId: p2.id } });
      assert.strictEqual(r.status, 404, JSON.stringify(r.body));
    });

    await test("field worker's own note: created Office only, still theirs to read and edit", async () => {
      const r = await api("POST", "/api/notes", { cookie: owen, body: { title: "Owen site note", content: "", projectId: p1.id } });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(r.body.visibility, "office");
      assert.strictEqual((await api("GET", `/api/notes/${r.body.id}`, { cookie: owen })).status, 200);
      assert.strictEqual((await api("PATCH", `/api/notes/${r.body.id}`, { cookie: owen, body: { title: "Owen site note 2" } })).status, 200);
      // …and the phone's bare /api/notes (mine + assigned) includes it.
      const bare = await api("GET", "/api/notes", { cookie: owen });
      assert.ok((bare.body as any[]).some((n) => n.id === r.body.id));
      assert.ok(!(bare.body as any[]).some((n) => n.id === budget.id));
    });

    await test("PM with the office tick sees Office + Team + Client on P1, not the admin's private note", async () => {
      assert.deepStrictEqual(await titles(pm, p1.id), ["BUDGET", "FINAL ITEMS", "NO LEVEL GIVEN", "OLD DEFAULT", "Owen site note 2", "SITE"]);
      assert.deepStrictEqual(await titles(pm, p2.id), []);
    });

    await test("a role without projects.notes sees no project notes at all", async () => {
      assert.deepStrictEqual(await titles(temp, p1.id), []);
      assert.strictEqual((await api("GET", `/api/notes/${site.id}`, { cookie: temp })).status, 404);
      const r = await api("POST", "/api/notes", { cookie: temp, body: { title: "x", content: "", projectId: p1.id } });
      assert.strictEqual(r.status, 403, JSON.stringify(r.body));
    });

    await test("field worker can edit a Team note but not delete it (no delete tick)", async () => {
      assert.strictEqual((await api("PATCH", `/api/notes/${site.id}`, { cookie: owen, body: { title: "SITE" } })).status, 200);
      assert.strictEqual((await api("DELETE", `/api/notes/${site.id}`, { cookie: owen })).status, 403);
    });

    await test("admin sees every level on both projects", async () => {
      assert.deepStrictEqual(await titles(admin, p1.id), ["ADMIN PRIVATE", "BUDGET", "FINAL ITEMS", "NO LEVEL GIVEN", "OLD DEFAULT", "Owen site note 2", "SITE"]);
      assert.deepStrictEqual(await titles(admin, p2.id), ["P2 TEAM"]);
    });

    await test("opening the office note up to Team lets the field worker in", async () => {
      assert.strictEqual((await api("PATCH", `/api/notes/${budget.id}`, { cookie: admin, body: { visibility: "team" } })).status, 200);
      assert.strictEqual((await api("GET", `/api/notes/${budget.id}`, { cookie: owen })).status, 200);
    });

    // ── Scopes: project | business | all (shared/featureScope.ts) ─────────
    const makeBiz = async (title: string, visibility: string) => {
      const r = await api("POST", "/api/notes", { cookie: admin, body: { title, content: "", projectId: null, category: "General", visibility } });
      assert.strictEqual(r.status, 201, `create ${title}: ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await makeBiz("BIZ TEAM", "team");
    await makeBiz("BIZ OFFICE", "office");
    const scoped = async (cookie: string, qs: string) => {
      const r = await api("GET", `/api/notes?${qs}`, { cookie });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      return (r.body as any[]).map((n) => n.title).sort();
    };

    await test("within=project returns what projectId= returns", async () => {
      assert.deepStrictEqual(await scoped(owen, `within=project&projectId=${p1.id}`), await titles(owen, p1.id));
      assert.deepStrictEqual(await scoped(pm, `within=project&projectId=${p1.id}`), await titles(pm, p1.id));
      assert.strictEqual((await api("GET", "/api/notes?within=project", { cookie: pm })).status, 400);
    });

    await test("within=business: business notes for roles with business.notes only", async () => {
      assert.deepStrictEqual(await scoped(owen, "within=business"), []);
      assert.deepStrictEqual(await scoped(pm, "within=business"), ["BIZ OFFICE", "BIZ TEAM"]);
      assert.deepStrictEqual(await scoped(admin, "within=business"), ["BIZ OFFICE", "BIZ TEAM"]);
      assert.deepStrictEqual(await scoped(temp, "within=business"), []);
    });

    await test("within=all, field worker: their projects' Team/Client notes and their own — nothing else", async () => {
      const all = await scoped(owen, "within=all");
      for (const t of ["SITE", "FINAL ITEMS", "Owen site note 2"]) assert.ok(all.includes(t), `missing ${t}: ${all}`);
      for (const t of ["P2 TEAM", "ADMIN PRIVATE", "NO LEVEL GIVEN", "OLD DEFAULT", "BIZ TEAM", "BIZ OFFICE"]) {
        assert.ok(!all.includes(t), `field worker saw ${t} in All Items`);
      }
    });

    await test("within=all, PM: office notes on their project and the business, not P2 or private", async () => {
      const all = await scoped(pm, "within=all");
      for (const t of ["NO LEVEL GIVEN", "OLD DEFAULT", "SITE", "BIZ TEAM", "BIZ OFFICE"]) assert.ok(all.includes(t), `missing ${t}: ${all}`);
      for (const t of ["P2 TEAM", "ADMIN PRIVATE"]) assert.ok(!all.includes(t), `PM saw ${t}`);
    });

    await test("within=all, admin: everything, both projects and the business", async () => {
      const all = await scoped(admin, "within=all");
      for (const t of ["P2 TEAM", "ADMIN PRIVATE", "BIZ OFFICE", "SITE", "Owen site note 2"]) assert.ok(all.includes(t), `missing ${t}`);
    });

    await test("within=all, role without notes permissions: nothing", async () => {
      assert.deepStrictEqual(await scoped(temp, "within=all"), []);
    });

    await test("note groups follow the same membership rule in every scope", async () => {
      const g = await api("POST", "/api/note-groups", { cookie: admin, body: { name: `P2 group ${unique}`, projectId: p2.id } });
      assert.ok(g.status === 200 || g.status === 201, JSON.stringify(g.body));
      const names = async (cookie: string, qs: string) => ((await api("GET", `/api/note-groups?${qs}`, { cookie })).body as any[]).map((x) => x.name);
      assert.ok(!(await names(owen, "within=all")).includes(`P2 group ${unique}`), "field worker saw another project's group");
      assert.ok((await names(admin, "within=all")).includes(`P2 group ${unique}`));
      assert.strictEqual((await api("GET", `/api/note-groups?within=project&projectId=${p2.id}`, { cookie: owen })).status, 404);
    });

    // ── Minutes in the same scopes ────────────────────────────────────────
    const minute = async (title: string, projectId: string | null) => {
      const r = await api("POST", "/api/minutes", { cookie: admin, body: { title, meetingDate: new Date().toISOString(), attendees: [], projectId } });
      assert.ok(r.status === 200 || r.status === 201, `minute ${title}: ${JSON.stringify(r.body)}`);
      return r.body;
    };
    const mP1 = await minute("M P1", p1.id);
    const mP2 = await minute("M P2", p2.id);
    await minute("M BIZ", null);
    const minuteTitles = async (cookie: string, qs: string) => {
      const r = await api("GET", `/api/minutes?${qs}`, { cookie });
      return { status: r.status, titles: r.status === 200 ? (r.body as any[]).map((m) => m.title).sort() : [] };
    };

    await test("minutes within=all: field worker gets their project + business, never P2", async () => {
      assert.deepStrictEqual((await minuteTitles(owen, "within=all")).titles, ["M BIZ", "M P1"]);
      assert.deepStrictEqual((await minuteTitles(admin, "within=all")).titles, ["M BIZ", "M P1", "M P2"]);
    });

    await test("minutes within=business is the business's own minutes only", async () => {
      assert.deepStrictEqual((await minuteTitles(admin, "within=business")).titles, ["M BIZ"]);
      assert.deepStrictEqual((await minuteTitles(pm, "within=business")).titles, ["M BIZ"]);
    });

    await test("minutes within=project: one job; another job is refused", async () => {
      assert.deepStrictEqual((await minuteTitles(owen, `within=project&projectId=${p1.id}`)).titles, ["M P1"]);
      assert.notStrictEqual((await minuteTitles(owen, `within=project&projectId=${p2.id}`)).status, 200);
      assert.deepStrictEqual((await minuteTitles(pm, `projectId=${p1.id}`)).titles, ["M P1"]); // older form
    });

    await test("minutes: a role without projects.minutes can't list any scope", async () => {
      for (const qs of ["within=all", "within=business", `within=project&projectId=${p1.id}`]) {
        assert.strictEqual((await minuteTitles(temp, qs)).status, 403, qs);
      }
    });

    await test("minutes by id: field worker opens P1's minute, not P2's (detail + action items)", async () => {
      assert.strictEqual((await api("GET", `/api/minutes/${mP1.id}`, { cookie: owen })).status, 200);
      assert.notStrictEqual((await api("GET", `/api/minutes/${mP2.id}`, { cookie: owen })).status, 200);
      assert.notStrictEqual((await api("GET", `/api/minutes/${mP2.id}/action-items`, { cookie: owen })).status, 200);
      assert.notStrictEqual((await api("GET", `/api/minutes/${mP1.id}`, { cookie: temp })).status, 200);
    });

    await test("phone's personal list (scope=personal) and /users/:id/notes never leak another person's note", async () => {
      const r = await api("GET", "/api/notes?scope=personal", { cookie: owen });
      assert.strictEqual(r.status, 200);
      assert.ok(!(r.body as any[]).some((n) => n.title === "ADMIN PRIVATE" || n.title === "OLD DEFAULT"), "field worker got an admin note");
      assert.strictEqual((await api("GET", `/api/users/${adminId}/notes`, { cookie: owen })).status, 403);
    });

    await test("every scope, field worker: no Office or Private note, no P2 note, by list or by id", async () => {
      const seen = new Set<string>();
      for (const qs of ["within=all", "within=business", `within=project&projectId=${p1.id}`, `projectId=${p1.id}`, "scope=personal", ""]) {
        const r = await api("GET", `/api/notes${qs ? `?${qs}` : ""}`, { cookie: owen });
        if (r.status === 200) for (const n of r.body as any[]) seen.add(n.title);
      }
      // (BUDGET was opened up to Team above; these are still Office / Private / P2.)
      for (const bad of ["OLD DEFAULT", "NO LEVEL GIVEN", "ADMIN PRIVATE", "P2 TEAM", "BIZ OFFICE"]) assert.ok(!seen.has(bad), `field worker saw ${bad}`);
      for (const n of [legacy, unset, mine, other]) assert.notStrictEqual((await api("GET", `/api/notes/${n.id}`, { cookie: owen })).status, 200, n.title);
    });

    await test("another company's project can't be listed", async () => {
      const r = await api("GET", `/api/notes?projectId=does-not-exist-${unique}`, { cookie: owen });
      assert.ok(r.status === 404 || (r.status === 200 && r.body.length === 0), `got ${r.status}`);
    });

    // ── New note: what the Notes page's New button sends ──────────────────
    const { randomUUID } = await import("node:crypto");
    const blankNote = (id: string, projectId?: string) => ({
      id, title: "Untitled", content: "", contentHtml: "", contentText: "", visibility: "office",
      category: "General", customFields: {}, ...(projectId ? { projectId } : {}),
    });
    const listIds = async (cookie: string, qs: string) =>
      ((await api("GET", `/api/notes?${qs}`, { cookie })).body as any[]).map((n) => n.id);

    await test("New note: a blank 'Untitled' note is in its creator's list in every scope", async () => {
      const jobId = randomUUID();
      const r = await api("POST", "/api/notes", { cookie: pm, body: blankNote(jobId, p1.id) });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(r.body.id, jobId, "server kept the page's id");
      assert.strictEqual(r.body.type, "note");
      for (const qs of [`projectId=${p1.id}`, `within=project&projectId=${p1.id}`, "within=all"]) {
        assert.ok((await listIds(pm, qs)).includes(jobId), `missing from ${qs}`);
      }
      const bizId = randomUUID();
      const b = await api("POST", "/api/notes", { cookie: admin, body: blankNote(bizId) });
      assert.strictEqual(b.status, 201, JSON.stringify(b.body));
      for (const qs of ["within=business", "projectId=null", "within=all"]) {
        assert.ok((await listIds(admin, qs)).includes(bizId), `business note missing from ${qs}`);
      }
    });

    await test("New note: a retried create returns the same note; someone else can't take the id", async () => {
      const id = randomUUID();
      assert.strictEqual((await api("POST", "/api/notes", { cookie: pm, body: blankNote(id, p1.id) })).status, 201);
      const again = await api("POST", "/api/notes", { cookie: pm, body: blankNote(id, p1.id) });
      assert.strictEqual(again.status, 201);
      assert.strictEqual(again.body.id, id);
      assert.strictEqual((await api("POST", "/api/notes", { cookie: admin, body: blankNote(id, p1.id) })).status, 409);
      const bad = await api("POST", "/api/notes", { cookie: pm, body: blankNote("not-a-uuid", p1.id) });
      assert.strictEqual(bad.status, 201);
      assert.notStrictEqual(bad.body.id, "not-a-uuid", "a malformed id is ignored, not stored");
    });

    await test("discard-empty: only the owner, only while blank", async () => {
      const id = randomUUID();
      await api("POST", "/api/notes", { cookie: pm, body: blankNote(id, p1.id) });
      // Someone else (even an admin) can't throw it away.
      assert.deepStrictEqual((await api("POST", `/api/notes/${id}/discard-empty`, { cookie: admin })).body, { discarded: false });
      // Once it has words, it stays.
      await api("PATCH", `/api/notes/${id}`, { cookie: pm, body: { contentHtml: "<p>keep me</p>", contentText: "keep me", content: "keep me" } });
      assert.deepStrictEqual((await api("POST", `/api/notes/${id}/discard-empty`, { cookie: pm })).body, { discarded: false });
      assert.ok((await listIds(pm, `projectId=${p1.id}`)).includes(id));
      // Emptied again: the owner leaving it throws it away.
      await api("PATCH", `/api/notes/${id}`, { cookie: pm, body: { contentHtml: "<p></p>", contentText: "", content: "" } });
      assert.deepStrictEqual((await api("POST", `/api/notes/${id}/discard-empty`, { cookie: pm })).body, { discarded: true });
      assert.ok(!(await listIds(pm, `projectId=${p1.id}`)).includes(id), "discarded note still listed");
      // A titled note is never discarded.
      const titled = randomUUID();
      await api("POST", "/api/notes", { cookie: pm, body: { ...blankNote(titled, p1.id), title: "Kitchen" } });
      assert.deepStrictEqual((await api("POST", `/api/notes/${titled}/discard-empty`, { cookie: pm })).body, { discarded: false });
    });
  } finally {
    await cleanup();
  }

  console.log(`\n${passed} passed, ${failed} failed\n`);
  if (failed > 0) console.error("Failed tests:\n  - " + failures.join("\n  - "));
}

async function cleanup() {
  const stmts: Array<[string, any[]]> = [
    [`DELETE FROM notes WHERE company_id = $1`, [companyId]],
    [`DELETE FROM note_groups WHERE company_id = $1`, [companyId]],
    [`DELETE FROM minutes WHERE project_id IN (SELECT id FROM projects WHERE company_id = $1) OR owner_id = ANY($2)`, [companyId, userIds]],
    [`DELETE FROM user_project_access WHERE user_id = ANY($1)`, [userIds]],
    [`DELETE FROM projects WHERE company_id = $1`, [companyId]],
    [`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM user_roles WHERE company_id = $1)`, [companyId]],
    [`DELETE FROM sessions WHERE sess->>'userId' = ANY($1)`, [userIds]],
    [`DELETE FROM users WHERE id = ANY($1)`, [userIds]],
    [`DELETE FROM user_roles WHERE company_id = $1`, [companyId]],
    [`DELETE FROM companies WHERE id = $1`, [companyId]],
  ];
  for (const [sql, params] of stmts) {
    try { await pool.query(sql, params); } catch (err: any) { console.warn(`[cleanup] ${sql.slice(0, 40)}… skipped: ${err?.message || err}`); }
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
