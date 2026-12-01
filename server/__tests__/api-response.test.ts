/**
 * How API JSON is sent and logged (server/lib/apiResponse.ts), over a real
 * socket and behind a real express-session, which holds back res.end.
 *   npx tsx server/__tests__/api-response.test.ts
 */
import assert from "node:assert/strict";
import express from "express";
import session from "express-session";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { gzipJson, jsonPreview, requestLogger } from "../lib/apiResponse";

// ---- the log preview is exactly the start of JSON.stringify ----
const cyclic: any = { a: 1 }; cyclic.self = cyclic;
const samples: unknown[] = [
  [], {}, [1, 2, 3], [undefined, () => 1, null], { a: undefined, b: 1, c: () => 1 }, { a: undefined },
  { when: new Date(0), n: NaN, s: 'quote " and \n newline', u: "é—😀" },
  [{ id: "x", nested: { deep: [{ y: 1 }, { z: [[], {}] }] } }], { toJSON: () => ({ swapped: true }) },
  "x".repeat(500), { long: "\n".repeat(500), after: 1 }, Array.from({ length: 50 }, (_, i) => ({ i, name: `Line ${i}` })),
  { "key \" odd": 1, [`k${"y".repeat(200)}`]: 2 }, true, 0, null,
];
for (const s of samples) {
  for (const max of [1, 2, 3, 10, 40, 79, 80, 81, 400]) {
    assert.equal(jsonPreview(s, max), JSON.stringify(s).slice(0, max), `${JSON.stringify(s).slice(0, 40)} @${max}`);
  }
}
let touched = 0;
jsonPreview(Array.from({ length: 2000 }, () => ({ get v() { touched++; return 1; } })), 80);
assert.ok(touched < 40, "a 2,000-row body is not walked to log 80 characters");
assert.ok(jsonPreview(cyclic, 80).startsWith('{"a":1,"self":{'), "a cycle stops at the limit");

async function run() {
  const lines: string[] = [];
  const big = Array.from({ length: 1815 }, (_, i) => ({ id: `row-${i}`, name: `Line é ${i}`, unitCostExTax: i / 3, notes: null }));
  let headersSentAfterJson = false;

  const app = express();
  app.use("/api", gzipJson);
  app.use(requestLogger((l) => lines.push(l)));
  app.use(session({ secret: "t", resave: true, saveUninitialized: true, rolling: true }));
  app.get("/api/big", (_q, r) => { r.json(big); headersSentAfterJson = r.headersSent; });
  app.get("/api/small", (_q, r) => r.json({ ok: true }));
  app.get("/api/empty", (_q, r) => r.status(204).json(undefined));
  app.get("/api/error", (_q, r) => r.status(500).json({ error: "x".repeat(9000) }));
  app.get("/api/bytes", (_q, r) => r.type("application/pdf").send(Buffer.alloc(9000, 1)));
  app.get("/api/cycle", (_q, r) => { try { r.json(cyclic); } catch { r.status(500).json({ error: "bad" }); } });
  const server = http.createServer(app);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as AddressInfo;

  const get = (path: string, encoding?: string, method = "GET") =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; raw: Buffer }>((ok, no) => {
      http.request({ port, host: "127.0.0.1", path, method, headers: encoding ? { "accept-encoding": encoding } : {} }, (r) => {
        const b: Buffer[] = [];
        r.on("data", (d) => b.push(d));
        r.on("end", () => ok({ status: r.statusCode!, headers: r.headers, raw: Buffer.concat(b) }));
      }).on("error", no).end();
    });

  const gz = await get("/api/big", "gzip, br");
  assert.equal(gz.headers["content-encoding"], "gzip");
  assert.equal(gz.headers["content-type"], "application/json; charset=utf-8");
  assert.match(String(gz.headers.vary), /Accept-Encoding/);
  assert.ok(gz.headers["set-cookie"], "the session cookie still goes out");
  assert.equal(gunzipSync(gz.raw).toString(), JSON.stringify(big), "the same bytes once unzipped");
  assert.ok(gz.raw.length * 5 < JSON.stringify(big).length);
  assert.ok(headersSentAfterJson, "headers are sent by the time res.json returns, as without gzip");

  for (const enc of [undefined, "identity", "gzip;q=0"]) {
    const plain = await get("/api/big", enc);
    assert.equal(plain.headers["content-encoding"], undefined, `${enc}: not compressed`);
    assert.equal(plain.raw.toString(), JSON.stringify(big));
  }
  const small = await get("/api/small", "gzip");
  assert.equal(small.headers["content-encoding"], undefined);
  assert.equal(small.raw.toString(), '{"ok":true}');
  assert.equal(small.headers["content-type"], "application/json; charset=utf-8");

  const err = await get("/api/error", "gzip");
  assert.equal(err.status, 500);
  assert.equal(JSON.parse(gunzipSync(err.raw).toString()).error.length, 9000);
  assert.equal((await get("/api/empty", "gzip")).status, 204);
  assert.equal((await get("/api/bytes", "gzip")).headers["content-encoding"], undefined, "only res.json is touched");
  assert.equal((await get("/api/big", "gzip", "HEAD")).raw.length, 0);
  const cyc = await get("/api/cycle", "gzip");
  assert.equal(cyc.status, 500, "a body that cannot be stringified still throws to the route");

  // A reader that hangs up mid-body must not take the server down.
  await new Promise<void>((ok) => {
    const r = http.get({ port, host: "127.0.0.1", path: "/api/big", headers: { "accept-encoding": "gzip" } }, (res) => {
      res.once("data", () => { r.destroy(); ok(); });
    });
    r.on("error", () => {});
  });
  assert.equal((await get("/api/small", "gzip")).status, 200);

  const bigLine = lines.find((l) => l.startsWith("GET /api/big 200 in "))!;
  assert.ok(bigLine.length === 80 && bigLine.endsWith("…"));
  assert.match(bigLine, /:: \[\{"id":"row-0"/);
  assert.match(lines.find((l) => l.startsWith("GET /api/small"))!, /^GET \/api\/small 200 in \d+ms :: \{"ok":true\}$/);

  server.close();
  console.log("api response: passed");
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
