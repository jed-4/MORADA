/**
 * Phone sign-in sends a live session id to `redirect_uri`, so only the app's
 * own address may be accepted.
 *   npx tsx server/__tests__/mobile-redirect.test.ts
 */
import assert from "node:assert/strict";
import { isAllowedMobileRedirect, mobileRedirectWith } from "../mobileRedirect";

for (const uri of ["buildpro://", "buildpro:///", "buildpro://auth", "BuildPro://auth?x=1"]) {
  assert.equal(isAllowedMobileRedirect(uri, true), true, uri);
}

for (const uri of [
  "https://evil.example/", "http://evil.example", "//evil.example", "/auth", "", " ",
  "buildpro.evil.example", "https://buildpro://", "https://evil.example/?x=buildpro://",
  "buildprox://auth", "xbuildpro://auth", "javascript:alert(1)", "data:text/html,x",
  undefined, null, 1, ["buildpro://"], { a: 1 },
]) {
  assert.equal(isAllowedMobileRedirect(uri, true), false, String(uri));
  assert.equal(isAllowedMobileRedirect(uri, false), false, String(uri));
}

// Expo Go is for development only.
assert.equal(isAllowedMobileRedirect("exp://192.168.1.5:8081", false), true);
assert.equal(isAllowedMobileRedirect("exp://192.168.1.5:8081", true), false);

assert.equal(mobileRedirectWith("buildpro://", "sessionId=1"), "buildpro://?sessionId=1");
assert.equal(mobileRedirectWith("buildpro://a?x=1", "sessionId=1"), "buildpro://a?x=1&sessionId=1");
assert.equal(mobileRedirectWith(undefined, "sessionId=1"), "buildpro://auth?sessionId=1");
// An address stored before the check existed must not be used.
assert.equal(mobileRedirectWith("https://evil.example/", "sessionId=1"), "buildpro://auth?sessionId=1");

console.log("mobile-redirect: all passed");
