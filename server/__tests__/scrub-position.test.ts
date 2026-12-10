/** Run with:  npx tsx server/__tests__/scrub-position.test.ts */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { scrubPosition as server } from "../lib/scrubPosition";
// expo-mobile is CommonJS to node, so its export can land on `default`.
import * as mobileModule from "../../expo-mobile/src/lib/scrubPosition";

const mobile: typeof server = (mobileModule as any).scrubPosition ?? (mobileModule as any).default.scrubPosition;

for (const scrub of [server, mobile]) {
  const live = { lat: -33.8 };
  const ev: any = scrub({
    request: {
      url: "https://x.test/api/mobile/site-fences?lat=-33.8688&lng=151.2093",
      query_string: "lat=-33.8688&lng=151.2093",
      data: '{"latitude":-33.8688,"longitude":"151.2093","source":"on_site"}',
    },
    spans: [{ data: { "http.query": "?lat=-33.8688&lng=151.2093", "http.request.body.data": '"{\\"lat\\":-33.8688}"' } }],
    breadcrumbs: [{ data: { url: "/api/x?page=2&lng=151.2093&z=1" } }],
    extra: { position: { lat: -33.8688, lng: 151.2093 }, pairs: [["lat", "-33.8688"], ["page", "2"]] },
    sdkProcessingMetadata: live,
    message: "flat=3 platform=ios plat=1",
  });
  const sent = JSON.stringify({ ...ev, sdkProcessingMetadata: undefined });
  assert.ok(!sent.includes("33.8688") && !sent.includes("151.2093"), sent);
  assert.equal(ev.message, "flat=3 platform=ios plat=1"); // not mistaken for lat=
  assert.equal(ev.breadcrumbs[0].data.url, "/api/x?page=2&lng=[removed]&z=1");
  assert.equal(JSON.parse(ev.request.data).source, "on_site"); // still valid JSON
  assert.equal(live.lat, -33.8); // live request object untouched
  const loop: any = { lat: 1 }; loop.self = loop;
  assert.equal(scrub(loop).lat, "[removed]");
}

// The two copies must not drift (headers differ only in the pointer comment).
const code = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/^ \* KEEP IN STEP.*$/m, "");
assert.equal(code("../lib/scrubPosition.ts"), code("../../expo-mobile/src/lib/scrubPosition.ts"));
console.log("scrub-position: all passed");
