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
import { allowIdentitySwitch, identityGuardedSetParams, identityGuardedSetSql } from "../sessionIdentityGuard";
import {
  createImpersonationReadOnlyGuard,
  createImpersonationExpiry,
  isImpersonationExpired,
  isPageLoad,
  VIEW_AS_CLIENT_MAX_MS,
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

  console.log("\n30-minute timeout");

  const MIN = 60_000;
  const startedAgo = (ms: number) => ({ ...STATE, startedAt: new Date(Date.now() - ms).toISOString() });

  await check("a view expires 30 minutes after it started, not before", () => {
    assert.strictEqual(VIEW_AS_CLIENT_MAX_MS, 30 * MIN);
    assert.strictEqual(isImpersonationExpired(startedAgo(29 * MIN)), false);
    assert.strictEqual(isImpersonationExpired(startedAgo(30 * MIN + 1000)), true);
    assert.strictEqual(isImpersonationExpired(startedAgo(5 * 60 * MIN)), true);
  });

  await check("an unreadable start time counts as expired, never as forever", () => {
    assert.strictEqual(isImpersonationExpired({ startedAt: "not a date" }), true);
    assert.strictEqual(isImpersonationExpired({ startedAt: "" }), true);
  });

  await check("the banner is told the time left by the server's clock", () => {
    const req = { session: { impersonation: startedAgo(10 * MIN) } } as any;
    const s = impersonationSummary(req)!;
    assert.ok(s.remainingMs > 19 * MIN && s.remainingMs <= 20 * MIN, String(s.remainingMs));
    assert.strictEqual(Date.parse(s.expiresAt), Date.parse(req.session.impersonation.startedAt) + 30 * MIN);
    const late = impersonationSummary({ session: { impersonation: startedAgo(40 * MIN) } } as any)!;
    assert.strictEqual(late.remainingMs, 0);
  });

  const PAGE = { "sec-fetch-dest": "document", accept: "text/html,application/xhtml+xml" };
  const SCRIPT = { "sec-fetch-dest": "script", accept: "*/*" };
  const XHR = { "sec-fetch-dest": "empty", accept: "application/json" };

  async function runExpiry(
    method: string,
    url: string,
    state: ImpersonationState,
    opts: { endFails?: boolean; headers?: Record<string, string> } = {},
  ) {
    const ended: string[] = [];
    const expiry = createImpersonationExpiry(async (req, s) => {
      if (opts.endFails) throw new Error("db down");
      ended.push(s.clientUserId);
      delete (req.session as any).impersonation; // what the real one does first
    });
    const headers = opts.headers ?? (url.startsWith("/api/") ? XHR : PAGE);
    const req: any = { method, originalUrl: url, url, headers, session: { userId: "client-1", impersonation: state } };
    const res = fakeRes();
    let nextCalled = false;
    await expiry(req, res, () => { nextCalled = true; });
    return { ended, res, nextCalled, req };
  }

  await check("after 30 minutes an API call is refused (409) and does not switch the session", async () => {
    for (const [m, u] of [["GET", "/api/projects"], ["GET", "/api/variations/v-1/client-view"], ["POST", "/api/channels/c/read"]]) {
      const { ended, res, nextCalled, req } = await runExpiry(m, u, startedAgo(31 * MIN));
      assert.strictEqual(nextCalled, false, `${m} ${u} must not run`);
      assert.strictEqual(res.statusCode, 409);
      assert.strictEqual(res.body?.error, "view_as_client_ended");
      // Switching here would hand the NEXT call from the same client-built
      // page (polling, another tab) staff-shaped data under the banner.
      assert.deepStrictEqual(ended, [], `${m} ${u} must not end it`);
      assert.ok(req.session.impersonation, "session still impersonating, so later calls are refused too");
    }
  });

  await check("a client-built page keeps getting refusals, never staff data, until it reloads", async () => {
    const state = startedAgo(31 * MIN);
    const ended: string[] = [];
    const expiry = createImpersonationExpiry(async (req, s) => {
      ended.push(s.clientUserId);
      delete (req.session as any).impersonation;
    });
    const session: any = { userId: "client-1", impersonation: state };
    const call = async (url: string, headers: Record<string, string> = XHR) => {
      const res = fakeRes();
      let ran = false;
      await expiry({ method: "GET", originalUrl: url, url, headers, session } as any, res, () => { ran = true; });
      return { ran, status: res.statusCode };
    };
    // The page's own polling, several times over, with the scripts, images
    // and files it pulls in between. (Found live: in dev every Vite module
    // passes through here, and counting one as a page load switched the
    // session under the open client page.)
    for (const [u, h] of [
      ["/api/notifications", XHR],
      ["/src/pages/Variations.tsx", SCRIPT],
      ["/api/projects", XHR],
      ["/@vite/client", SCRIPT],
      ["/uploads/photo.jpg", { "sec-fetch-dest": "image", accept: "image/*" }],
      ["/api/channels/unread/counts", XHR],
      ["/api/projects", XHR],
    ] as Array<[string, Record<string, string>]>) {
      const r = await call(u, h);
      if (u.startsWith("/api/")) assert.deepStrictEqual(r, { ran: false, status: 409 }, u);
      else assert.ok(r.ran, `${u} passes through as the client`);
    }
    assert.deepStrictEqual(ended, [], "nothing but a page load may end it");
    // The reload: the page request ends it, and from then on it's staff.
    assert.deepStrictEqual(await call("/contacts", PAGE), { ran: true, status: 200 });
    assert.deepStrictEqual(ended, ["client-1"]);
    assert.deepStrictEqual(await call("/api/projects"), { ran: true, status: 200 });
  });

  await check("isPageLoad: only a top-level GET navigation", () => {
    assert.strictEqual(isPageLoad({ method: "GET", headers: PAGE } as any), true);
    assert.strictEqual(isPageLoad({ method: "GET", headers: SCRIPT } as any), false);
    assert.strictEqual(isPageLoad({ method: "GET", headers: XHR } as any), false);
    assert.strictEqual(isPageLoad({ method: "GET", headers: { "sec-fetch-dest": "iframe", accept: "text/html" } } as any), false);
    assert.strictEqual(isPageLoad({ method: "POST", headers: PAGE } as any), false);
    // No Sec-Fetch-* (older browsers): fall back to Accept.
    assert.strictEqual(isPageLoad({ method: "GET", headers: { accept: "text/html" } } as any), true);
    assert.strictEqual(isPageLoad({ method: "GET", headers: { accept: "*/*" } } as any), false);
  });

  await check("after expiry, a page load and /api/auth/user carry on (as staff)", async () => {
    for (const u of ["/contacts", "/api/auth/user"]) {
      const { ended, nextCalled } = await runExpiry("GET", u, startedAgo(31 * MIN));
      assert.deepStrictEqual(ended, ["client-1"], u);
      assert.ok(nextCalled, u);
    }
  });

  await check("exit and logout are left to end it themselves", async () => {
    for (const [m, u] of [["POST", "/api/impersonation/exit"], ["POST", "/api/auth/logout"], ["GET", "/api/logout"]]) {
      const { ended, nextCalled } = await runExpiry(m, u, startedAgo(31 * MIN));
      assert.deepStrictEqual(ended, [], u);
      assert.ok(nextCalled, u);
    }
  });

  await check("inside 30 minutes nothing happens", async () => {
    const { ended, nextCalled } = await runExpiry("GET", "/api/projects", startedAgo(29 * MIN));
    assert.deepStrictEqual(ended, []);
    assert.ok(nextCalled);
  });

  await check("if ending it fails, the request is refused, not run as the client", async () => {
    const { res, nextCalled } = await runExpiry("GET", "/api/auth/user", startedAgo(31 * MIN), { endFails: true });
    assert.strictEqual(nextCalled, false);
    assert.strictEqual(res.statusCode, 500);
  });

  await check("the timeout runs ahead of the read-only guard, straight after the session", () => {
    const authSrc = read("../auth.ts");
    const session = authSrc.indexOf("app.use(sessionMiddleware);");
    const expiry = authSrc.indexOf("app.use(impersonationExpiry);");
    const guard = authSrc.indexOf("app.use(impersonationReadOnlyGuard);");
    assert.ok(session > 0 && expiry > session && guard > expiry);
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
    assert.match(devBlock, /dbUser = await (storage\.getUser\(sessionUserId\)|sessionUser\(req, sessionUserId, \(id\) => storage\.getUser\(id\)\))/);
    assert.match(devBlock, /dbUser: dbUser/);
  });

  await check("the socket handshake refuses an impersonating session", () => {
    const handshake = sockets.slice(sockets.indexOf("io.use("), sockets.indexOf("storage.getUser(session.userId)"));
    assert.match(handshake, /if \(session\.impersonation\) \{\s*return next\(new Error/);
  });

  await check("a late save carrying the old identity is dropped", () => {
    // resave: true means an in-flight request writes its stale copy back;
    // found live, where it silently undid "View as client" mid-start.
    const sql = identityGuardedSetSql('"sessions"');
    assert.match(sql, /ON CONFLICT \(sid\) DO UPDATE SET sess = \$1, expire = to_timestamp\(\$2\) WHERE \$4::boolean OR coalesce\("sessions"\.sess::jsonb ->> 'identityEpoch', ''\) = \$5::text$/);
    // The switch's own save is let through once; a stale save is not.
    allowIdentitySwitch("sid-1", "e2");
    assert.strictEqual(identityGuardedSetParams("sid-1", { identityEpoch: "e2" })[3], true);
    assert.strictEqual(identityGuardedSetParams("sid-1", { identityEpoch: "e2" })[3], false, "only once");
    const stale = identityGuardedSetParams("sid-1", { userId: "staff" });
    assert.deepStrictEqual([stale[3], stale[4]], [false, ""]);
    assert.strictEqual(
      identityGuardedSetParams("s", { cookie: { expires: "2026-12-10T00:00:00.000Z" } })[1],
      Date.parse("2026-12-10T00:00:00.000Z") / 1000,
    );
  });

  await check("identity only changes through switchSessionIdentity, and the store is guarded", () => {
    const imp = read("../impersonation.ts");
    assert.match(imp, /session\.identityEpoch = newIdentityEpoch\(\);\s*allowIdentitySwitch\(req\.sessionID, session\.identityEpoch\);\s*await saveSession\(req\);/);
    assert.match(read("../auth.ts"), /tableName: 'sessions',[\s\S]{0,200}\}\);[\s\S]{0,200}guardSessionIdentity\(sessionStore\);/);
    const swaps = imp.match(/switchSessionIdentity\(req, \(session\) => \{/g) ?? [];
    assert.strictEqual(swaps.length, 2, "start and end both switch identity via a new id");
    // The only direct userId write left is the deactivated-staff path, which destroys the session.
    const direct = imp.match(/session\.userId = (?!staff\.id|target)/g) ?? [];
    assert.strictEqual(direct.length, 1);
    assert.match(imp, /session\.userId = undefined;[\s\S]{0,200}req\.session\.destroy/);
  });

  console.log(`\n${passed} passed\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
