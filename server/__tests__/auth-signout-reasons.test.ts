/**
 * Every 401 from isAuthenticated is reported with WHY, so a sign-out can be
 * traced to its cause. Real express + express-session over a real socket; the
 * user lookup is faked, so no database is needed.
 *   npx tsx server/__tests__/auth-signout-reasons.test.ts
 */
import assert from "node:assert/strict";
import express from "express";
import session from "express-session";
import http from "node:http";
import type { AddressInfo } from "node:net";
import * as signature from "cookie-signature";
import {
  createIsAuthenticated,
  pageFromReferer,
  type SignedOutEvent,
} from "../authSession";

const SECRET = "test-secret";
type Mode = "ok" | "missing" | "inactive" | "throws";
let mode: Mode = "ok";

const fakeGetUser = async (id: string) => {
  if (mode === "throws") throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  if (mode === "missing") return undefined;
  return { id, isActive: mode !== "inactive", companyId: "c1", roleId: "r1" };
};

const events: SignedOutEvent[] = [];
const store = new session.MemoryStore();

const app = express();
app.use(session({ secret: SECRET, store, resave: true, saveUninitialized: true, rolling: true }));
app.post("/login", (req, res) => {
  (req.session as any).userId = "u1";
  res.json({ ok: true, sid: req.sessionID });
});
app.get("/visit", (_req, res) => res.json({ ok: true }));
app.get(
  "/api/auth/user",
  createIsAuthenticated(fakeGetUser, { sessionSecret: SECRET, onSignedOut: (e) => events.push(e) }),
  (_req, res) => res.json({ ok: true }),
);

const server = http.createServer(app);
await new Promise<void>((r) => server.listen(0, r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let failures = 0;
async function check(name: string, fn: () => Promise<void>) {
  events.length = 0;
  mode = "ok";
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err?.message}`);
  }
}

const cookieOf = (res: Response) => res.headers.get("set-cookie")!.split(";")[0];

async function signIn(): Promise<{ cookie: string; sid: string }> {
  const res = await fetch(`${base}/login`, { method: "POST" });
  return { cookie: cookieOf(res), sid: (await res.json()).sid };
}

const check401 = async (headers: Record<string, string>) => {
  const res = await fetch(`${base}/api/auth/user?x=1`, { headers });
  assert.equal(res.status, 401);
};

const only = () => {
  assert.equal(events.length, 1, `exactly one report, got ${events.length}`);
  return events[0];
};

try {
  await check("no cookie → no_cookie", async () => {
    await check401({});
    const e = only();
    assert.equal(e.reason, "no_cookie");
    assert.equal(e.path, "/api/auth/user", "path has no query string");
    assert.equal(e.client, "web");
  });

  await check("cookie signed with another secret → cookie_unreadable", async () => {
    const forged = "connect.sid=" + encodeURIComponent("s:" + signature.sign("abcdef123456", "old-secret"));
    await check401({ cookie: forged });
    assert.equal(only().reason, "cookie_unreadable");
  });

  await check("signed-in session whose row is gone → session_not_found", async () => {
    const { cookie, sid } = await signIn();
    await new Promise<void>((r) => store.destroy(sid, () => r()));
    await check401({ cookie });
    assert.equal(only().reason, "session_not_found");
  });

  await check("a session that never signed in → session_has_no_user", async () => {
    const cookie = cookieOf(await fetch(`${base}/visit`));
    await check401({ cookie });
    assert.equal(only().reason, "session_has_no_user");
  });

  await check("signed-in session whose userId was wiped → session_has_no_user", async () => {
    const { cookie, sid } = await signIn();
    const sess: any = await new Promise((r) => store.get(sid, (_e, s) => r(s)));
    delete sess.userId;
    await new Promise<void>((r) => store.set(sid, sess, () => r()));
    await check401({ cookie });
    assert.equal(only().reason, "session_has_no_user");
  });

  await check("user row gone → user_not_found, with the user id", async () => {
    const { cookie } = await signIn();
    mode = "missing";
    await check401({ cookie });
    const e = only();
    assert.equal(e.reason, "user_not_found");
    assert.equal(e.userId, "u1");
  });

  await check("deactivated user → user_inactive", async () => {
    const { cookie } = await signIn();
    mode = "inactive";
    await check401({ cookie });
    assert.equal(only().reason, "user_inactive");
  });

  await check("signed in → nothing reported", async () => {
    const { cookie } = await signIn();
    const res = await fetch(`${base}/api/auth/user`, { headers: { cookie } });
    assert.equal(res.status, 200);
    assert.equal(events.length, 0);
  });

  await check("DB error → 503 and nothing reported (not a sign-out)", async () => {
    const { cookie } = await signIn();
    mode = "throws";
    const res = await fetch(`${base}/api/auth/user`, { headers: { cookie } });
    assert.equal(res.status, 503);
    assert.equal(events.length, 0);
  });

  await check("the page it came from is recorded without ids or query", async () => {
    await check401({
      referer: `${base}/projects/485d532e-1b0b-45b5-8fca-b0112f6ca00f/estimates/42?tab=items`,
    });
    assert.equal(only().page, "/projects/*/estimates/*");
  });

  await check("phone app's session header → client mobile", async () => {
    await check401({ "x-client": "mobile", "x-session-id": "abcdefghijklmnopqrstuvwxyz" });
    assert.equal(only().client, "mobile");
  });

  await check("a reporter that throws doesn't change the answer", async () => {
    const throwing = express();
    throwing.use(session({ secret: SECRET, resave: false, saveUninitialized: false }));
    throwing.get(
      "/u",
      createIsAuthenticated(fakeGetUser, {
        sessionSecret: SECRET,
        onSignedOut: () => {
          throw new Error("reporter down");
        },
      }),
      (_req, res) => res.json({ ok: true }),
    );
    const s2 = http.createServer(throwing);
    await new Promise<void>((r) => s2.listen(0, r));
    try {
      const res = await fetch(`http://127.0.0.1:${(s2.address() as AddressInfo).port}/u`);
      assert.equal(res.status, 401);
    } finally {
      s2.close();
    }
  });

  await check("pageFromReferer: missing or junk → null", async () => {
    assert.equal(pageFromReferer(undefined), null);
    assert.equal(pageFromReferer("not a url"), null);
    assert.equal(pageFromReferer("https://x.test/bills"), "/bills");
  });
} finally {
  server.close();
}

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
