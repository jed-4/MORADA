/**
 * Task templates list + create, end to end.
 *
 * Prod 500'd on both GET and POST /api/systems/task-templates after the Task
 * Templates rework shipped, because the code names columns (if_missed,
 * repeat_mode from migration 0157) the database didn't have yet. This test:
 *   - checks every column the Drizzle table names exists in the database, so
 *     a database missing a migration fails here with the column's name;
 *   - loads a template written the old way (no if_missed / repeat_mode given,
 *     as every pre-rework row is) and checks it still comes back;
 *   - creates an "Any project" template the way the New task template window
 *     sends it (14 checklist steps, two links, a named assignee, a status,
 *     a category, 45 minutes, no repeat) and reads it back.
 *
 * Same harness as operations-workflows.test.ts: the real Express app on an
 * ephemeral port, NODE_ENV=test, the dev database, throwaway companies
 * deleted at the end.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file-if-exists=.env server/__tests__/task-templates-api.test.ts
 */

process.env.NODE_ENV = process.env.NODE_ENV || "test";

import express from "express";
import assert from "node:assert";
import { getTableConfig } from "drizzle-orm/pg-core";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { pool } from "../db";
import { taskTemplates } from "@shared/schema";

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

async function createTenant(label: string) {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `tt-api-${label}-${unique}@tenanttest.local`;
  const password = "TenantTest123!";
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ email, password, firstName: label, lastName: "TaskTemplates", agreeToTerms: true }),
  });
  const regText = await reg.text();
  assert.strictEqual(reg.status, 200, `register ${label}: ${regText}`);
  const userId = JSON.parse(regText).user.id as string;
  const company = await storage.createCompany({ name: `Task Templates Co ${label} ${unique}` } as any, userId);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: HEADERS, body: JSON.stringify({ email, password }) });
  assert.strictEqual(login.status, 200, `login ${label}`);
  const cookie = ((login.headers as any).getSetCookie?.() ?? [])
    .find((c: string) => c.startsWith("connect.sid="))?.split(";")[0];
  assert.ok(cookie, `no session cookie for ${label}`);
  return { userId, companyId: company.id as string, cookie: cookie as string };
}

const q = async (sql: string, params: any[] = []) => (await pool.query(sql, params)).rows;

async function main() {
  const app = express();
  app.use(express.json());
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log(`\nTask templates API tests (server on ${baseUrl})\n`);

  const A = await createTenant("A");
  const companyIds = [A.companyId];
  try {
    await test("every task_templates column the code names exists in this database", async () => {
      const expected = getTableConfig(taskTemplates).columns.map((c) => c.name);
      const present = new Set(
        (await q(`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'task_templates'`))
          .map((r: any) => r.column_name),
      );
      const missing = expected.filter((c) => !present.has(c));
      assert.deepStrictEqual(missing, [], `task_templates is missing ${missing.join(", ")} — apply the migration that adds them`);
    });

    // A row as every pre-rework template is: written without if_missed / repeat_mode.
    const [old] = await q(
      `INSERT INTO task_templates (company_id, title, scope, checklist, external_links)
       VALUES ($1, 'Create Contract Documents', 'business', '[{"text":"Draft","completed":false}]', '[]')
       RETURNING id`,
      [A.companyId],
    );

    await test("an existing template still loads", async () => {
      const r = await api("GET", "/api/systems/task-templates", A.cookie);
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      const row = r.body.find((t: any) => t.id === old.id);
      assert.ok(row, "old template missing from the list");
      assert.strictEqual(row.title, "Create Contract Documents");
      assert.strictEqual(row.ifMissed, "carry");
      assert.strictEqual(row.repeatMode, "schedule");
      assert.strictEqual(row.checklist.length, 1);
      const one = await api("GET", `/api/systems/task-templates/${old.id}`, A.cookie);
      assert.strictEqual(one.status, 200, JSON.stringify(one.body));
    });

    // What TaskTemplateModal's Create sends for an "Any project" template.
    const checklist = Array.from({ length: 14 }, (_, i) => ({ text: `Step ${i + 1}`, completed: false }));
    const body = {
      title: "Prepare tender pack",
      goal: "",
      description: "<p>Pull the drawings, specs and schedule into one pack.</p>",
      scope: "project",
      projectId: null,
      assigneeType: "user",
      defaultRoleId: null,
      assigneeUserIds: [A.userId],
      assigneeUserId: A.userId,
      defaultTaskStatus: "capture",
      category: "Administration",
      estimatedDuration: 45,
      dueOffsetDays: 0,
      sopDocId: null,
      checklist,
      externalLinks: ["https://example.com/drawings", "https://example.com/specs"],
      isRecurringTemplate: false,
      isActive: true,
      frequency: "once",
      dueDayOfWeek: [],
      dueDayOfMonth: 1,
      includeSaturday: false,
      includeSunday: false,
      recurringDays: [],
      recurringSchedule: [],
      repeatMode: "schedule",
      frequencyInterval: 1,
      ifMissed: "carry",
    };

    let createdId = "";
    await test("POST makes an Any project template with checklist and links", async () => {
      const r = await api("POST", "/api/systems/task-templates", A.cookie, body);
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      createdId = r.body.id;
      assert.strictEqual(r.body.scope, "project");
      assert.strictEqual(r.body.projectId, null);
      assert.strictEqual(r.body.checklist.length, 14);
      assert.deepStrictEqual(r.body.externalLinks, body.externalLinks);
      assert.deepStrictEqual(r.body.assigneeUserIds, [A.userId]);
      assert.strictEqual(r.body.defaultTaskStatus, "capture");
      assert.strictEqual(r.body.category, "Administration");
      assert.strictEqual(r.body.estimatedDuration, 45);
      assert.strictEqual(r.body.isRecurringTemplate, false);
    });

    await test("GET lists the new template next to the old one", async () => {
      const r = await api("GET", "/api/systems/task-templates", A.cookie);
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      const ids = r.body.map((t: any) => t.id);
      assert.ok(ids.includes(old.id) && ids.includes(createdId), "both templates should be listed");
      const created = r.body.find((t: any) => t.id === createdId);
      assert.strictEqual(created.checklist.length, 14);
      assert.strictEqual(created.externalLinks.length, 2);
    });

    await test("a bad link is a 400, not a 500", async () => {
      const r = await api("POST", "/api/systems/task-templates", A.cookie, { ...body, externalLinks: ["not a url"] });
      assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    });
  } finally {
    const stmts = [
      `DELETE FROM task_templates WHERE company_id = ANY($1)`,
      `DELETE FROM notifications WHERE company_id = ANY($1)`,
      `DELETE FROM activities WHERE company_id = ANY($1)`,
      `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM user_roles WHERE company_id = ANY($1))`,
      `DELETE FROM sessions WHERE sess->>'userId' IN (SELECT id FROM users WHERE company_id = ANY($1))`,
      `DELETE FROM company_settings WHERE company_id = ANY($1)`,
      `DELETE FROM users WHERE company_id = ANY($1)`,
      `DELETE FROM user_roles WHERE company_id = ANY($1)`,
      `DELETE FROM companies WHERE id = ANY($1)`,
    ];
    for (const sql of stmts) {
      try { await pool.query(sql, [companyIds]); } catch (err: any) { console.warn(`[cleanup] skipped: ${err?.message || err}`); }
    }
    try { await new Promise<void>((resolve) => httpServer?.close(() => resolve())); } catch {}
  }

  console.log(`\n${passed} passed, ${failed} failed\n`);
  await pool.end().catch(() => {});
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
