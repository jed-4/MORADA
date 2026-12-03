/**
 * isAuthenticated answers 401 ONLY when nobody is signed in. A database error
 * while looking the user up answers 503 and leaves the session alone, so the
 * clients retry instead of bouncing the user to the login page.
 * Real express + express-session over a real socket; the user lookup is faked,
 * so no database is needed.
 *   npx tsx server/__tests__/auth-session-errors.test.ts
 */
import assert from "node:assert/strict";
import express from "express";
import session from "express-session";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createIsAuthenticated, AUTH_STORE_UNAVAILABLE } from "../authSession";

type Mode = "ok" | "missing" | "inactive" | "throws";
let mode: Mode = "ok";
let lookups = 0;

const fakeGetUser = async (id: string) => {
  lookups++;
  if (mode === "throws") {
    // What Neon / pg hands back when the connection drops mid-query.
    throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  }
  if (mode === "missing") return undefined;
  return { id, isActive: mode !== "inactive", companyId: "c1", roleId: "r1" };
};

const app = express();
app.use(session({ secret: "test-secret", resave: true, saveUninitialized: true, rolling: true }));
app.post("/login", (req, res) => {
  (req.session as any).userId = "u1";
  res.json({ ok: true });
});
app.get("/whoami", createIsAuthenticated(fakeGetUser), (req, res) => {
  res.json({ userId: (req as any).userId, companyId: (req as any).companyId });
});

const server = http.createServer(app);
await new Promise<void>((r) => server.listen(0, r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let failures = 0;
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err?.message}`);
  }
}

async function signIn(): Promise<string> {
  const res = await fetch(`${base}/login`, { method: "POST" });
  const cookie = res.headers.get("set-cookie");
  assert.ok(cookie, "login set a session cookie");
  return cookie!.split(";")[0];
}

const whoami = (cookie?: string) =>
  fetch(`${base}/whoami`, { headers: cookie ? { cookie } : {} });

try {
  await check("no session → 401", async () => {
    mode = "ok";
    const res = await whoami();
    assert.equal(res.status, 401);
  });

  await check("signed in, user found → 200 with the user attached", async () => {
    mode = "ok";
    const cookie = await signIn();
    const res = await whoami(cookie);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { userId: "u1", companyId: "c1" });
  });

  await check("signed in, DB error during lookup → 503 (NOT 401) with a clear JSON error", async () => {
    mode = "ok";
    const cookie = await signIn();
    mode = "throws";
    const res = await whoami(cookie);
    assert.equal(res.status, 503);
    assert.notEqual(res.status, 401);
    assert.equal(res.headers.get("retry-after"), "2");
    const body = await res.json();
    assert.equal(body.code, AUTH_STORE_UNAVAILABLE.code);
    assert.equal(typeof body.message, "string");
  });

  await check("the session survives the DB error: next request succeeds without signing in again", async () => {
    mode = "ok";
    const cookie = await signIn();
    mode = "throws";
    assert.equal((await whoami(cookie)).status, 503);
    mode = "ok";
    const res = await whoami(cookie);
    assert.equal(res.status, 200);
  });

  await check("user row gone → 401", async () => {
    mode = "ok";
    const cookie = await signIn();
    mode = "missing";
    assert.equal((await whoami(cookie)).status, 401);
  });

  await check("deactivated user → 401 and the session is destroyed", async () => {
    mode = "ok";
    const cookie = await signIn();
    mode = "inactive";
    assert.equal((await whoami(cookie)).status, 401);
    // Re-activated, the old cookie no longer carries a userId.
    mode = "ok";
    const before = lookups;
    assert.equal((await whoami(cookie)).status, 401);
    assert.equal(lookups, before, "no lookup: the session was cleared");
  });
} finally {
  server.close();
}

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
