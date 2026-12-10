/**
 * What actually leaves for Sentry, using the real server/instrument.ts against
 * a local stand-in for Sentry.   Run with:
 *   npx tsx server/__tests__/sentry-no-request-data.test.ts
 */
import assert from "node:assert";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";

// esbuild would hoist a static import above the env setup, so everything is
// loaded inside run().
// Sentry attaches nearby SOURCE lines to an error, so the secrets must not
// appear literally in this file.
const secret = (n: string) => ["SECRET", n].join("-");
const BODY = secret("body"), COOKIE = secret("cookie"), TOKEN = secret("token");

async function run() {
  let sent = "";
  const sink = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      sent += req.headers["content-encoding"] === "gzip" ? gunzipSync(raw).toString() : raw.toString();
      res.end("{}");
    });
  });
  await new Promise<void>((r) => sink.listen(0, "127.0.0.1", r));
  process.env.SENTRY_DSN = `http://key@127.0.0.1:${(sink.address() as AddressInfo).port}/1`;
  process.env.NODE_ENV = "development"; // trace every request

  const { sentryEnabled } = await import("../instrument");
  assert.ok(sentryEnabled);
  const Sentry = await import("@sentry/node");
  // express must load after instrument, as in server/index.ts
  const express = createRequire(import.meta.url)("express");

  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.post("/boom", (req: any, res: any) => {
    console.log("body was", JSON.stringify(req.body));
    assert.equal(req.body.secret, BODY); // the app still gets its body
    Sentry.captureException(new Error("boom-marker"));
    res.status(500).end();
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/boom`;

  for (const [type, body] of [
    ["application/json", JSON.stringify({ secret: BODY })],
    ["application/x-www-form-urlencoded", `secret=${BODY}`],
  ]) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": type, cookie: `connect.sid=${COOKIE}`, authorization: `Bearer ${TOKEN}` },
      body,
    });
    assert.equal(r.status, 500);
    await r.text();
  }
  await new Promise((r) => setTimeout(r, 500));
  await Sentry.flush(5000);

  assert.ok(sent.includes("boom-marker"), "the error itself must still be reported");
  assert.ok(sent.includes('"type":"transaction"'), "tracing must still be reported");
  for (const leak of [BODY, COOKIE, TOKEN]) {
    const at = sent.indexOf(leak);
    assert.ok(at < 0, `${leak} reached Sentry: ${sent.slice(Math.max(0, at - 200), at + 40)}`);
  }
  console.log("sentry-no-request-data: all passed");
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
