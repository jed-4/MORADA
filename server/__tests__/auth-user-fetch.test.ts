/**
 * The sign-in check behind useAuth (shared/authUser.ts): it resolves to null
 * (signed out) ONLY on a 401. Every other failure throws, so React Query keeps
 * the last known user and retries instead of showing the login page.
 *   npx tsx server/__tests__/auth-user-fetch.test.ts
 */
import assert from "node:assert/strict";
import {
  fetchAuthUser,
  AuthCheckError,
  shouldRetryAuthCheck,
  authCheckRetryDelay,
  AUTH_CHECK_MAX_RETRIES,
} from "../../shared/authUser";

type U = { id: string };
const user: U = { id: "u1" };

const respond = (status: number, body?: unknown): typeof fetch =>
  (async () =>
    new Response(
      status === 304 ? null : body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body),
      { status },
    )) as typeof fetch;

const networkDown: typeof fetch = (async () => {
  throw new TypeError("Failed to fetch");
}) as typeof fetch;

let failures = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err?.message}`);
  }
}

const run = (fetchImpl: typeof fetch, previous?: U | null) =>
  fetchAuthUser<U>({ baseUrl: "", fetchImpl, previous });

await check("200 → the user", async () => {
  assert.deepEqual(await run(respond(200, user)), user);
});

await check("401 → null (signed out)", async () => {
  assert.equal(await run(respond(401, { message: "Unauthorized" })), null);
});

await check("401 → null even with a cached user", async () => {
  assert.equal(await run(respond(401), user), null);
});

for (const status of [500, 502, 503, 504, 403, 404, 429]) {
  await check(`${status} → throws (not a sign-out)`, async () => {
    await assert.rejects(run(respond(status, { message: "x" }), user), (err: any) => {
      assert.ok(err instanceof AuthCheckError);
      assert.equal(err.status, status);
      return true;
    });
  });
}

await check("network error → throws (not a sign-out)", async () => {
  await assert.rejects(run(networkDown, user), (err: any) => {
    assert.ok(err instanceof AuthCheckError);
    assert.equal(err.status, undefined);
    return true;
  });
});

await check("200 with an unreadable body (proxy error page) → throws", async () => {
  await assert.rejects(run(respond(200, "<html>Bad gateway</html>")), AuthCheckError);
});

await check("304 with a cached user → the cached user", async () => {
  assert.deepEqual(await run(respond(304), user), user);
});

await check("304 with nothing cached → throws, never null", async () => {
  await assert.rejects(run(respond(304)), AuthCheckError);
});

await check("the request goes to /api/auth/user with credentials and no-store", async () => {
  let seen: { url: string; init?: RequestInit } | undefined;
  const spy = (async (url: any, init?: RequestInit) => {
    seen = { url: String(url), init };
    return new Response(JSON.stringify(user), { status: 200 });
  }) as typeof fetch;
  await fetchAuthUser<U>({ baseUrl: "https://api.example.test", fetchImpl: spy });
  assert.equal(seen?.url, "https://api.example.test/api/auth/user");
  assert.equal(seen?.init?.credentials, "include");
  assert.equal(seen?.init?.cache, "no-store");
});

await check("retry policy: transient failures retried a few times, other errors not", () => {
  const transient = new AuthCheckError("503", 503);
  assert.equal(shouldRetryAuthCheck(0, transient), true);
  assert.equal(shouldRetryAuthCheck(AUTH_CHECK_MAX_RETRIES - 1, transient), true);
  assert.equal(shouldRetryAuthCheck(AUTH_CHECK_MAX_RETRIES, transient), false);
  assert.equal(shouldRetryAuthCheck(0, new Error("bug in a component")), false);
});

await check("retry delay backs off and is capped", () => {
  assert.equal(authCheckRetryDelay(0), 1000);
  assert.equal(authCheckRetryDelay(1), 2000);
  assert.equal(authCheckRetryDelay(2), 4000);
  assert.equal(authCheckRetryDelay(10), 15_000);
});

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
