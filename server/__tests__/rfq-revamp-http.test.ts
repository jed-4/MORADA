/**
 * RFQs revamp, over HTTP: create with suppliers, status roll-up, safe sending,
 * the accept step, archive and chase. Same harness as rfq-lifecycle.test.ts.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file-if-exists=.env server/__tests__/rfq-revamp-http.test.ts
 */

process.env.NODE_ENV = process.env.NODE_ENV || "test";

import express from "express";
import assert from "node:assert";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { pool } from "../db";

// No email leaves the machine: calls to the mail provider are answered here.
const realFetch = globalThis.fetch;
const outbox: any[] = [];
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (!url.includes("api.resend.com")) return realFetch(input, init);
  outbox.push(JSON.parse(init?.body ?? "{}"));
  return new Response(JSON.stringify({ id: `test-${outbox.length}` }), { status: 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

let baseUrl = "";
let httpServer: any = null;

let passed = 0;
let failed = 0;
const failures: string[] = [];

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed++;
    failures.push(name);
    console.error(`  ✗ ${name}\n      ${err?.message || err}`);
  }
}

function extractCookie(res: Response): string | null {
  const setCookies = (res.headers as any).getSetCookie?.() ?? [];
  for (const c of setCookies) {
    if (c.startsWith("connect.sid=")) return c.split(";")[0];
  }
  return null;
}

async function api(
  method: string,
  path: string,
  opts: { cookie?: string | null; body?: any } = {},
): Promise<{ status: number; body: any; raw: Response }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      // The session cookie is `secure` and the app trusts the proxy header, so
      // spoof HTTPS or express-session never establishes a session over the
      // plain-HTTP test connection.
      "X-Forwarded-Proto": "https",
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, raw: res };
}

interface Tenant {
  userId: string;
  companyId: string;
  cookie: string;
}

async function createTenant(label: string): Promise<Tenant> {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `rfq-test-${label}-${unique}@rfqtest.local`;
  const password = "RfqTest123!";

  const reg = await api("POST", "/api/auth/register", {
    body: { email, password, firstName: label, lastName: "RfqTest", agreeToTerms: true },
  });
  assert.strictEqual(reg.status, 200, `register ${label} failed: ${JSON.stringify(reg.body)}`);
  const userId = reg.body.user.id;

  const company = await storage.createCompany(
    { name: `RFQ Test Co ${label} ${unique}` } as any,
    userId,
  );

  const login = await api("POST", "/api/auth/login", { body: { email, password } });
  assert.strictEqual(login.status, 200, `login ${label} failed: ${JSON.stringify(login.body)}`);
  const cookie = extractCookie(login.raw);
  assert.ok(cookie, `no session cookie for ${label}`);

  return { userId, companyId: company.id, cookie: cookie! };
}

async function main() {
  const app = express();
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ extended: false }));
  httpServer = await registerRoutes(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log(`\nRFQs revamp tests (server on ${baseUrl})\n`);

  const [A, B] = [await createTenant("A"), await createTenant("B")];
  const project = await storage.createProject({ jobNumber: "T101", name: "Highgate Road", companyId: A.companyId, ownerId: A.userId, projectSubStatus: "lead_new" } as any);
  const get = async (path: string, t = A) => (await api("GET", path, { cookie: t.cookie })).body;
  const post = (path: string, body: any, t = A) => api("POST", path, { cookie: t.cookie, body });

  // An estimate with two priced lines: 10 × $500 + 4 × $700 = $7,800 ex GST.
  const est = await post("/api/estimates", { projectId: project.id, name: "Base", status: "draft" });
  assert.ok(est.status < 300, JSON.stringify(est.body));
  const line = async (name: string, quantity: number, unitCostExTax: number) => {
    const r = await post(`/api/estimates/${est.body.id}/items`, { estimateId: est.body.id, name, quantity, unitCostExTax, type: "Subcontractor", unitType: "m2" });
    assert.ok(r.status < 300, JSON.stringify(r.body));
    return r.body;
  };
  const l1 = await line("Plasterboard", 10, 500);
  const l2 = await line("Cornice", 4, 700);

  const create = async (over: any = {}) => {
    const r = await post("/api/rfqs", {
      title: "Internal linings", projectId: project.id, trade: "Plasterer", stage: "Fix out",
      dueDate: new Date(Date.now() + 9 * 86400000).toISOString(),
      items: [
        { section: "Walls", description: "Plasterboard", quantity: "10", unit: "m2", unitPrice: 50000, lineTotal: 500000, estimateItemId: l1.id },
        { section: "Ceilings", description: "Cornice", quantity: "4", unit: "m2", unitPrice: 70000, lineTotal: 280000, estimateItemId: l2.id },
      ],
      recipients: [
        { supplierName: "Howes Linings", supplierEmail: "howes@example.test", isExternal: true },
        { supplierName: "Apex Plaster", supplierEmail: "apex@example.test", isExternal: false },
        { supplierName: "No Mail Co", isExternal: false },
      ],
      ...over,
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const bundle = (id: string) => get(`/api/rfqs/${id}/bundle`);
  const logQuote = (rfqId: string, r: any, totalAmount: number) =>
    post("/api/rfq-quotes", { rfqId, recipientId: r.id, supplierName: r.supplierName, totalAmount, status: "pending", inclusions: "Labour", receivedAt: new Date().toISOString() });

  let rfqId = "";
  let b: any;

  await test("creating saves lines, sections and suppliers; no email means track only", async () => {
    const rfq = await create();
    rfqId = rfq.id;
    b = await bundle(rfqId);
    assert.deepStrictEqual(b.items.map((i: any) => [i.section, i.lineTotal]), [["Walls", 500000], ["Ceilings", 280000]]);
    assert.deepStrictEqual(b.recipients.map((r: any) => r.isExternal), [true, false, true]);
    assert.deepStrictEqual([b.rfq.trade, b.rfq.stage, b.rfq.status], ["Plasterer", "Fix out", "sent"]);
  });

  await test("saved as a draft it stays Draft, and a logged quote makes it Quoted", async () => {
    const d = await create({ isDraft: true });
    assert.strictEqual(d.status, "draft");
    const db = await bundle(d.id);
    assert.strictEqual((await logQuote(d.id, db.recipients[2], 110000)).status, 201);
    const after = await bundle(d.id);
    assert.strictEqual(after.rfq.status, "quoted");
    // Removing the quote puts it back.
    await api("DELETE", `/api/rfq-quotes/${after.quotes[0].id}`, { cookie: A.cookie });
    const gone = await bundle(d.id);
    assert.deepStrictEqual([gone.rfq.status, gone.recipients[2].status, gone.recipients[2].quoteId], ["draft", "not_sent", null]);
  });

  await test("a quote from someone not on the RFQ adds them, tracked by hand", async () => {
    const d = await create({ recipients: [] });
    await post("/api/rfq-quotes", { rfqId: d.id, supplierName: "Walk-in Walls", totalAmount: 220000, status: "pending" });
    const after = await bundle(d.id);
    assert.strictEqual(after.rfq.status, "quoted");
    assert.deepStrictEqual(after.recipients.map((r: any) => [r.supplierName, r.isExternal, r.status]), [["Walk-in Walls", true, "quoted"]]);
  });

  await test("the register corrects an RFQ stuck on Draft", async () => {
    await pool.query(`UPDATE rfqs SET status = 'draft' WHERE id = $1`, [rfqId]);
    const reg = await get(`/api/rfqs/register?projectId=${project.id}`);
    const row = reg.rfqs.find((r: any) => r.id === rfqId);
    assert.deepStrictEqual([row.status, row.itemsTotalCents], ["sent", 780000]);
    const { rows } = await pool.query(`SELECT status FROM rfqs WHERE id = $1`, [rfqId]);
    assert.strictEqual(rows[0].status, "sent");
  });

  await test("sending with nobody named skips track-only suppliers", async () => {
    outbox.length = 0;
    const res = await post(`/api/rfqs/${rfqId}/send`, { pdfs: { [b.recipients[1].id]: Buffer.from("apex").toString("base64") } });
    assert.deepStrictEqual(res.body.sent, ["Apex Plaster"], JSON.stringify(res.body));
    assert.deepStrictEqual(outbox.map((m) => m.to), [["apex@example.test"]]);
    assert.strictEqual(outbox[0].attachments.length, 1);
  });

  await test("the portal never carries our prices", async () => {
    const r = (await bundle(rfqId)).recipients[1];
    const res = await api("GET", `/api/portal/rfq/${r.portalToken}`);
    assert.strictEqual(res.status, 200);
    const text = JSON.stringify(res.body);
    for (const secret of ["unitPrice", "lineTotal", "estimate", "50000", "280000"]) assert.ok(!text.includes(secret), `portal leaked ${secret}`);
    assert.strictEqual(res.body.project.name, "Highgate Road");
    assert.strictEqual(res.body.items[0].section, "Walls");
  });

  await test("a portal quote typed ex GST is stored inc GST", async () => {
    const r = (await bundle(rfqId)).recipients[1];
    const res = await api("POST", `/api/portal/rfq/${r.portalToken}/submit-quote`, { body: { totalAmount: "8000", amountIsExGst: true, inclusions: "Cartage" } });
    assert.strictEqual(res.status, 201, JSON.stringify(res.body));
    const q = (await bundle(rfqId)).quotes[0];
    assert.deepStrictEqual([q.totalAmount, q.inclusions], [880000, "Cartage"]);
  });

  let howesQuote = "";
  await test("the accept plan changes nothing and says who would be told", async () => {
    howesQuote = (await logQuote(rfqId, b.recipients[0], 808500)).body.id;
    const plan = await get(`/api/rfqs/${rfqId}/accept-plan?quoteId=${howesQuote}`);
    assert.deepStrictEqual([plan.supplierName, plan.exGst, plan.incGst], ["Howes Linings", 735000, 808500]);
    assert.deepStrictEqual([plan.purchaseOrder.allowed, plan.estimate.allowed, plan.estimate.fromExGst, plan.estimate.toExGst], [true, true, 780000, 735000]);
    assert.deepStrictEqual(plan.notify.map((n: any) => n.name), ["Apex Plaster"]);
    assert.deepStrictEqual(plan.notNotified, [{ name: "No Mail Co", reason: "Tracked only" }]);
    assert.strictEqual((await bundle(rfqId)).rfq.status, "quoted");
  });

  await test("accepting is refused if the price moved, or by another company", async () => {
    assert.strictEqual((await post(`/api/rfqs/${rfqId}/accept`, { quoteId: howesQuote, expectedExGst: 1 })).status, 409);
    assert.strictEqual((await post(`/api/rfqs/${rfqId}/accept`, { quoteId: howesQuote, expectedExGst: 735000 }, B)).status, 404);
    assert.strictEqual((await bundle(rfqId)).rfq.status, "quoted");
  });

  await test("accepting awards it, raises the PO, updates the estimate and tells the others", async () => {
    outbox.length = 0;
    const res = await post(`/api/rfqs/${rfqId}/accept`, {
      quoteId: howesQuote, expectedExGst: 735000, createPurchaseOrder: true, updateEstimate: true,
      notify: { subject: "{{rfq_title}}", message: "Hi {{supplier_name}}, thanks <b>" },
    });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.notified, ["Apex Plaster"]);
    assert.deepStrictEqual(outbox.map((m) => [m.to[0], m.subject, m.html]), [["apex@example.test", "Internal linings", "Hi Apex Plaster, thanks &lt;b&gt;"]]);

    const after = await bundle(rfqId);
    assert.strictEqual(after.rfq.status, "accepted");
    assert.deepStrictEqual(after.quotes.map((q: any) => q.status).sort(), ["accepted", "declined"]);

    const po = await get(`/api/purchase-orders/${res.body.purchaseOrder.id}`);
    assert.deepStrictEqual([po.subtotal, po.gstAmount, po.total, po.status, po.supplierName], [735000, 73500, 808500, "draft", "Howes Linings"]);
    const lines = await get(`/api/purchase-orders/${po.id}/items`);
    assert.strictEqual(lines.reduce((n: number, l: any) => n + l.total, 0), 735000);
    assert.strictEqual(lines.reduce((n: number, l: any) => n + l.gstAmount, 0), 73500);

    const items = await get(`/api/estimates/${est.body.id}/items`);
    const cost = items.reduce((n: number, i: any) => n + Math.round(i.unitCostExTax * i.quantity * 100), 0);
    assert.strictEqual(cost, 735000);
    assert.strictEqual(Math.round(items.reduce((n: number, i: any) => n + i.priceIncTax, 0) * 100), 808500);

    const twice = await post(`/api/rfqs/${rfqId}/accept`, { quoteId: howesQuote, expectedExGst: 735000 });
    assert.strictEqual(twice.status, 409);
  });

  await test("a locked estimate can't be repriced, and nothing is half-saved", async () => {
    await pool.query(`UPDATE estimates SET is_locked = true WHERE id = $1`, [est.body.id]);
    const d = await create();
    const db = await bundle(d.id);
    const q = (await logQuote(d.id, db.recipients[0], 110000)).body.id;
    const res = await post(`/api/rfqs/${d.id}/accept`, { quoteId: q, expectedExGst: 100000, createPurchaseOrder: true, updateEstimate: true });
    assert.strictEqual(res.status, 400);
    assert.match(res.body.error, /locked/);
    assert.strictEqual((await bundle(d.id)).rfq.status, "quoted");
    // Two people accepting at once: one wins.
    const both = await Promise.all([1, 2].map(() => post(`/api/rfqs/${d.id}/accept`, { quoteId: q, expectedExGst: 100000 })));
    assert.deepStrictEqual(both.map((x) => x.status).sort(), [200, 409]);
  });

  await test("saving the scope keeps line ids and drops removed lines", async () => {
    const d = await create();
    const items = (await bundle(d.id)).items;
    const res = await api("PUT", `/api/rfqs/${d.id}/items`, { cookie: A.cookie, body: { items: [
      { description: "New first", quantity: 1, unit: "each" },
      { id: items[1].id, description: "Cornice 90mm", quantity: 5, unit: "m" },
    ] } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.map((i: any) => i.description), ["New first", "Cornice 90mm"]);
    assert.strictEqual(res.body[1].id, items[1].id);
    assert.strictEqual((await api("PUT", `/api/rfqs/${d.id}/items`, { cookie: B.cookie, body: { items: [] } })).status, 404);
  });

  await test("lines can't point at another company's estimate", async () => {
    const res = await post("/api/rfqs", { title: "Foreign", items: [{ description: "x", estimateItemId: l1.id }] }, B);
    assert.strictEqual(res.status, 400);
  });

  await test("archive hides nothing from other companies' reach and can be undone", async () => {
    assert.strictEqual((await post("/api/rfqs/archive", { ids: [rfqId], archived: true }, B)).body.count, 0);
    assert.strictEqual((await post("/api/rfqs/archive", { ids: [rfqId], archived: true })).body.count, 1);
    assert.ok((await bundle(rfqId)).rfq.archivedAt);
    await post("/api/rfqs/archive", { ids: [rfqId], archived: false });
    assert.strictEqual((await bundle(rfqId)).rfq.archivedAt, null);
    assert.strictEqual((await get("/api/rfqs/register", B)).rfqs.length, 0);
  });

  await test("chasing emails only suppliers still to answer", async () => {
    const d = await create();
    await post(`/api/rfqs/${d.id}/send`, {});
    const recips = (await bundle(d.id)).recipients;
    const [template] = await get("/api/rfq-reminder-templates");
    outbox.length = 0;
    const res = await post("/api/rfqs/chase", { recipientIds: recips.map((r: any) => r.id), templateId: template.id });
    assert.deepStrictEqual([res.body.results.length, res.body.skipped, outbox.length], [1, 2, 1], JSON.stringify(res.body));
    outbox.length = 0;
    await post("/api/rfqs/chase", { recipientIds: recips.map((r: any) => r.id), templateId: template.id }, B);
    assert.strictEqual(outbox.length, 0);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length) console.log(`Failed: ${failures.join(", ")}`);
  await cleanup([A.companyId, B.companyId], [A.userId, B.userId]);
}

async function cleanup(companyIds: string[], userIds: string[]) {
  const stmts: [string, any[]][] = [
    [`DELETE FROM rfq_reminder_log WHERE rfq_id IN (SELECT id FROM rfqs WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM rfq_reminder_templates WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM rfq_quote_items WHERE quote_id IN (SELECT id FROM rfq_quotes WHERE rfq_id IN (SELECT id FROM rfqs WHERE company_id = ANY($1)))`, [companyIds]],
    [`DELETE FROM rfq_recipients WHERE rfq_id IN (SELECT id FROM rfqs WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM rfq_quotes WHERE rfq_id IN (SELECT id FROM rfqs WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM rfq_items WHERE rfq_id IN (SELECT id FROM rfqs WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM rfq_follow_ups WHERE rfq_id IN (SELECT id FROM rfqs WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM rfq_portal_tokens WHERE rfq_id IN (SELECT id FROM rfqs WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM purchase_order_items WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM purchase_orders WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM rfqs WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM contacts WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM estimates WHERE project_id IN (SELECT id FROM projects WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM projects WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM user_roles WHERE company_id = ANY($1))`, [companyIds]],
    [`DELETE FROM sessions WHERE sess->>'userId' = ANY($1)`, [userIds]],
    [`DELETE FROM users WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM user_roles WHERE company_id = ANY($1)`, [companyIds]],
    [`DELETE FROM companies WHERE id = ANY($1)`, [companyIds]],
  ];
  for (const [sql, params] of stmts) {
    try {
      await pool.query(sql, params);
    } catch (err: any) {
      console.warn(`[cleanup] skipped: ${err?.message || err}`);
    }
  }
}

main()
  .then(async () => {
    try {
      await new Promise<void>((resolve) => httpServer?.close(() => resolve()));
    } catch {}
    try {
      await pool.end();
    } catch {}
    process.exit(failed > 0 ? 1 : 0);
  })
  .catch(async (err) => {
    console.error("\nFATAL: test harness crashed\n", err);
    try {
      await new Promise<void>((resolve) => httpServer?.close(() => resolve()));
    } catch {}
    try {
      await pool.end();
    } catch {}
    process.exit(1);
  });
