/**
 * Signing in must find an account whatever capitals its email was saved with,
 * and must never guess between two accounts. No database needed.
 *   npx tsx server/__tests__/user-email-match.test.ts
 */
import assert from "node:assert/strict";
import { normaliseEmail, noGoogleAccountMessage, pickUserByEmail } from "../userEmail";

const sam = { id: "sam", email: "Sam@Builder.com " };
const alex = { id: "alex", email: "alex@builder.com" };

assert.equal(normaliseEmail("  Sam@Builder.COM "), "sam@builder.com");
assert.equal(normaliseEmail(undefined), "");
assert.equal(normaliseEmail({ evil: true }), "");

// The reported bug: saved with capitals, Google sends lower case.
assert.equal(pickUserByEmail([sam, alex], "sam@builder.com")?.id, "sam");
assert.equal(pickUserByEmail([sam, alex], "ALEX@builder.com")?.id, "alex");
assert.equal(pickUserByEmail([sam, alex], "sam@other.com"), undefined);

// No address must never match an account that has none.
assert.equal(pickUserByEmail([{ id: "x", email: null }, { id: "y", email: "" }], ""), undefined);

// Two accounts that differ only by capitals: exact match or nobody.
const twins = [{ id: "a", email: "Jo@b.com" }, { id: "b", email: "JO@b.com" }];
assert.equal(pickUserByEmail(twins, "JO@b.com")?.id, "b");
assert.equal(pickUserByEmail(twins, "jo@b.com"), undefined);

// The phone reads the message back out of the redirect address.
const msg = noGoogleAccountMessage("a+b&c@gmail.com");
assert.equal(new URL(`buildpro://auth?error=${encodeURIComponent(msg)}`).searchParams.get("error"), msg);

console.log("user-email-match: all passed");
