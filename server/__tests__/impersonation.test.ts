/**
 * "View as client" (server/impersonation.ts, server/impersonationPolicy.ts).
 *
 *  - writes are refused while impersonating, through the real guard
 *  - view tracking is skipped on every GET that stamps "client opened this"
 *  - only a built-in admin on a team login can start it, and only on an
 *    active client in the same company
 *  - the wiring: guard mounted straight after the session, exit ahead of the
 *    client gate, socket refused, session swap covers the dev injection
 *
 * Run: npx tsx server/__tests__/impersonation.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createImpersonationReadOnlyGuard,
  decideImpersonationStart,
  impersonationAllows,
  impersonationSummary,
  isImpersonating,
  type ImpersonationState,
} from "../impersonationPolicy";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const STATE: ImpersonationState = {
  staffUserId: "staff-1",
  staffName: "Sam Staff",
  clientUserId: "client-1",
  clientName: "Casey Client",
  contactId: "contact-1",
  companyId: "co-1",
  startedAt: "2026-12-03T00:00:00.000Z",
};

function fakeReq(method: string, url: string, impersonating: boolean): any {
  return {
    method,
    originalUrl: url,
    url,
    session: impersonating ? { userId: "client-1", impersonation: STATE } : { userId: "staff-1" },
  };
}

function fakeRes() {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  return res;
}

async function runGuard(method: string, url: string, impersonating: boolean) {
  const ended: ImpersonationState[] = [];
  const guard = createImpersonationReadOnlyGuard(async (s) => { ended.push(s); });
  const res = fakeRes();
  let nextCalled = false;
  await new Promise<void>((resolve) => {
    guard(fakeReq(method, url, impersonating), res, () => { nextCalled = true; resolve(); });
    // A refusal never calls next; give the promise chain a tick either way.
    setTimeout(resolve, 10);
  });
  return { nextCalled, res, ended };
}

async function main() {
  console.log("\nRead-only while impersonating");

  // Every kind of write, including the automatic "read" calls the portal UI
  // fires on its own (MessagesDropdown, NotificationBell) and starting a
  // second impersonation or logging in as someone else.
  const WRITES: Array<[string, string]> = [
    ["POST", "/api/channels/ch-1/read"],
    ["PATCH", "/api/notifications/n-1/read"],
    ["POST", "/api/notifications/mark-all-read"],
    ["POST", "/api/notifications/read-all"],
    ["DELETE", "/api/notifications/n-1"],
    ["POST", "/api/variations/v-1/client-sign"],
    ["POST", "/api/selections/s-1/options/o-1/client-select"],
    ["POST", "/api/reviews/r-1/decision"],
    ["POST", "/api/channels/ch-1/messages"],
    ["PATCH", "/api/profile"],
    ["POST", "/api/user-view-preferences"],
    ["PUT", "/api/projects/p-1"],
    ["POST", "/api/impersonation/start"],
    ["POST", "/api/auth/login"],
    ["POST", "/api/proposals/pr-1/view"],
    ["POST", "/api/impersonation/exit/extra"],
  ];

  await check("every write is refused with 403 and never reaches a route", async () => {
    for (const [method, url] of WRITES) {
      const { nextCalled, res } = await runGuard(method, url, true);
      assert.strictEqual(nextCalled, false, `${method} ${url} reached next()`);
      assert.strictEqual(res.statusCode, 403, `${method} ${url}`);
      assert.strictEqual(res.body?.error, "read_only_view_as_client");
    }
  });

  await check("a query string doesn't smuggle a write past the guard", async () => {
    const { nextCalled, res } = await runGuard("POST", "/api/channels/ch-1/read?x=/api/impersonation/exit", true);
    assert.strictEqual(nextCalled, false);
    assert.strictEqual(res.statusCode, 403);
  });

  await check("reads go through", async () => {
    for (const [method, url] of [["GET", "/api/projects"], ["HEAD", "/api/auth/user"], ["OPTIONS", "/api/projects"]]) {
      const { nextCalled } = await runGuard(method, url, true);
      assert.ok(nextCalled, `${method} ${url}`);
    }
  });

  await check("exit is allowed (POST only)", async () => {
    assert.ok((await runGuard("POST", "/api/impersonation/exit", true)).nextCalled);
    assert.strictEqual(impersonationAllows("DELETE", "/api/impersonation/exit"), false);
  });

  await check("logout is allowed and records the end first", async () => {
    const { nextCalled, ended } = await runGuard("POST", "/api/auth/logout", true);
    assert.ok(nextCalled);
    assert.deepStrictEqual(ended.map((s) => s.clientUserId), ["client-1"]);
  });

  await check("a normal session is untouched by the guard", async () => {
    for (const [method, url] of WRITES) {
      assert.ok((await runGuard(method, url, false)).nextCalled, `${method} ${url}`);
    }
  });

  await check("isImpersonating / summary read the session", () => {
    assert.strictEqual(isImpersonating(fakeReq("GET", "/", true)), true);
    assert.strictEqual(isImpersonating(fakeReq("GET", "/", false)), false);
    assert.strictEqual(isImpersonating({ session: undefined } as any), false);
    const s = impersonationSummary(fakeReq("GET", "/", true))!;
    assert.strictEqual(s.clientName, "Casey Client");
    assert.strictEqual(s.returnTo, "/contacts?id=contact-1");
    assert.strictEqual(impersonationSummary(fakeReq("GET", "/", false)), null);
  });

  console.log("\nWho can start it");

  const admin = { id: "staff-1", companyId: "co-1", userCategory: "team", isActive: true };
  const adminRole = { name: "Admin", isBuiltIn: true };
  const client = { id: "client-1", companyId: "co-1", userCategory: "client", isActive: true };
  const start = (over: Partial<Parameters<typeof decideImpersonationStart>[0]>) =>
    decideImpersonationStart({ staff: admin, staffRole: adminRole, target: client, alreadyImpersonating: false, ...over });

  await check("a built-in admin can view as an active client in their company", () => {
    assert.deepStrictEqual(start({}), { ok: true });
    assert.deepStrictEqual(start({ staffRole: { name: "Owner", isBuiltIn: true } }), { ok: true });
    assert.deepStrictEqual(start({ staffRole: { name: "General Manager", isBuiltIn: true } }), { ok: true });
  });

  await check("a non-admin team member can't (403)", () => {
    for (const role of [
      { name: "Project Manager", isBuiltIn: true },
      { name: "Site Supervisor", isBuiltIn: true },
      { name: "Accounts", isBuiltIn: true },
    ]) {
      const d = start({ staffRole: role });
      assert.strictEqual(d.ok, false, role.name);
      assert.strictEqual((d as any).status, 403, role.name);
    }
  });

  await check("a custom role NAMED Admin isn't enough — it must be built-in", () => {
    const d = start({ staffRole: { name: "Admin", isBuiltIn: false } });
    assert.strictEqual((d as any).status, 403);
  });

  await check("no role at all can't", () => {
    assert.strictEqual((start({ staffRole: undefined }) as any).status, 403);
  });

  await check("a client or supplier login can't start it, even on an admin-named role", () => {
    assert.strictEqual((start({ staff: { ...admin, userCategory: "client" } }) as any).status, 403);
    assert.strictEqual((start({ staff: { ...admin, userCategory: "supplier" } }) as any).status, 403);
  });

  await check("an inactive or missing staff user can't", () => {
    assert.strictEqual((start({ staff: { ...admin, isActive: false } }) as any).status, 401);
    assert.strictEqual((start({ staff: null }) as any).status, 401);
  });

  await check("only client users can be targets", () => {
    assert.strictEqual((start({ target: { ...client, userCategory: "team" } }) as any).status, 400);
    assert.strictEqual((start({ target: { ...client, userCategory: "supplier" } }) as any).status, 400);
  });

  await check("a client in another company looks like no login at all (404)", () => {
    assert.strictEqual((start({ target: { ...client, companyId: "co-2" } }) as any).status, 404);
    assert.strictEqual((start({ target: undefined }) as any).status, 404);
  });

  await check("revoked clients, yourself, and nesting are refused", () => {
    assert.strictEqual((start({ target: { ...client, isActive: false } }) as any).status, 400);
    assert.strictEqual((start({ target: { ...client, id: "staff-1" } }) as any).status, 400);
    assert.strictEqual((start({ alreadyImpersonating: true }) as any).status, 409);
  });

  console.log("\nView tracking is skipped");

  const routes = read("../routes.ts");

  await check("recordVariationClientView returns early when impersonating", () => {
    const def = /const recordVariationClientView = \(req: any, variation: any, latestSend: any\) => \{\s*(?:\/\/[^\n]*\n\s*)*if \(isImpersonating\(req\)\) return;/;
    assert.ok(def.test(routes), "the helper must bail out first thing");
    const calls = routes.match(/recordVariationClientView\(([^)]*)\)/g) ?? [];
    const uses = calls.filter((c) => !c.includes("req: any"));
    assert.ok(uses.length >= 2, `expected the portal-link and signed-in callers, found ${uses.length}`);
    for (const c of uses) assert.ok(c.startsWith("recordVariationClientView(req,"), c);
  });

  await check("every recordProposalView on a GET route is guarded", () => {
    const getRoutes = routes.split(/\n  app\./).filter((chunk) => chunk.startsWith("get("));
    const hits = getRoutes.filter((c) => c.includes("recordProposalView("));
    assert.ok(hits.length >= 1, "the proposal client-view GET should still record real views");
    for (const h of hits) {
      assert.match(h, /isImpersonating\(req\)\s*\?\s*existing\s*:\s*await storage\.recordProposalView/, h.slice(0, 80));
    }
  });

  await check("review item portalViewedAt is guarded", () => {
    const stamp = routes.indexOf("{ portalViewedAt: new Date() }");
    assert.ok(stamp > 0);
    const before = routes.slice(stamp - 300, stamp);
    assert.match(before, /if \(!item\.portalViewedAt && !isImpersonating\(req\)\)/);
  });

  await check("RFQ portal first-view stamp is guarded", () => {
    assert.match(routes, /if \(!portal\.viewedAt && !isImpersonating\(req\)\)/);
  });

  await check("GET /api/auth/user doesn't lazily write a referral code", () => {
    assert.match(routes, /if \(!referralCode && !isImpersonating\(req\)\)/);
  });

  await check("no GET handler stamps a view without checking", () => {
    // Any GET route body that writes one of the tracking fields must mention
    // isImpersonating. Catches a future tracking write added without it.
    const getRoutes = routes.split(/\n  app\./).filter((chunk) => chunk.startsWith("get("));
    const TRACKING = /recordProposalView\(|recordVariationClientView\(|portalViewedAt: new Date|viewedAt: now|lastViewedAt: now/;
    const tracking = getRoutes.filter((c) => TRACKING.test(c));
    // Portal variation link, signed-in variation, proposal client-view,
    // review link, RFQ link — if the scan sees fewer, it has gone blind.
    assert.ok(tracking.length >= 5, `scan found only ${tracking.length} tracking GETs`);
    const offenders = getRoutes
      .filter((c) => TRACKING.test(c) && !c.includes("isImpersonating(req)") && !c.includes("recordVariationClientView(req,"))
      .map((c) => c.slice(0, c.indexOf(",")));
    assert.deepStrictEqual(offenders, []);
  });

  console.log("\nWiring");

  const auth = read("../auth.ts");
  const sockets = read("../socketManager.ts");

  await check("the guard is mounted straight after the session, before any auth route", () => {
    const session = auth.indexOf("app.use(sessionMiddleware);");
    const guard = auth.indexOf("app.use(impersonationReadOnlyGuard);");
    const firstRoute = auth.search(/app\.(post|get|put|patch|delete)\(/);
    assert.ok(session > 0 && guard > session, "guard after session");
    assert.ok(firstRoute > guard, "guard before the first auth route");
    assert.ok(routes.indexOf("await setupAuth(app);") > 0);
  });

  await check("exit is registered before the global auth block and clientAccessGate", () => {
    const exit = routes.indexOf("registerImpersonationExit(app);");
    const gate = routes.indexOf("app.use('/api', clientAccessGate);");
    const authBlock = routes.indexOf("// Global authentication middleware - protect all API routes");
    assert.ok(exit > 0 && exit < authBlock && exit < gate);
  });

  await check("start sits behind requireAuth", () => {
    assert.ok(routes.includes("registerImpersonationStart(app, requireAuth);"));
  });

  await check("the dev injection builds req.user from session.userId (so the swap covers dev)", () => {
    // The swap rewrites session.userId; the development block must keep
    // resolving the acting user from it for impersonation to work in dev.
    const devBlock = routes.slice(routes.indexOf("DEVELOPMENT-ONLY BYPASSES"), routes.indexOf("PRODUCTION - Require authentication"));
    assert.match(devBlock, /const sessionUserId = \(req\.session as any\)\?\.userId;/);
    assert.match(devBlock, /dbUser = await storage\.getUser\(sessionUserId\)/);
    assert.match(devBlock, /dbUser: dbUser/);
  });

  await check("the socket handshake refuses an impersonating session", () => {
    const handshake = sockets.slice(sockets.indexOf("io.use("), sockets.indexOf("storage.getUser(session.userId)"));
    assert.match(handshake, /if \(session\.impersonation\) \{\s*return next\(new Error/);
  });

  console.log(`\n${passed} passed\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
