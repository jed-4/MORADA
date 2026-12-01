/**
 * Built JS/CSS goes out compressed (scripts/compress-assets.mjs + server/lib/builtAssets.ts),
 * over a real socket.
 *   npx tsx server/__tests__/built-assets.test.ts
 */
import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { builtAssets } from "../lib/builtAssets";
// @ts-ignore plain .mjs build script
import { compressAssets } from "../../scripts/compress-assets.mjs";

const FOREVER = "public, max-age=31536000, immutable";

async function run() {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "built-assets-"));
  const dir = path.join(dist, "assets");
  fs.mkdirSync(dir);
  const put = (name: string, body: string | Buffer) => fs.writeFileSync(path.join(dir, name), body);
  const js = Array.from({ length: 4000 }, (_, i) => `export const é${i} = "line ${i}";`).join("\n");
  put("index-DYutlpXh.js", js);
  put("index-uzM464cO.css", ".a{color:red}".repeat(500));
  put("pdf.worker.min-qwK7q_zL.mjs", js);
  put("tiny-AAAAAAAA.js", "1");
  put("logo-BBBBBBBB.png", Buffer.alloc(9000, 7));
  put("plain.js", js);
  put("index-DYutlpXh.js.map", js);
  put("gone-CCCCCCCC.js", js);
  put("orphan-DDDDDDDD.js.br", "no original");
  fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html>shell");

  const totals = await compressAssets(dir);
  assert.equal(totals.files, 5, "js, css, mjs, plain, gone: not tiny, png or map");
  assert.ok(totals.br < totals.gz && totals.gz * 4 < totals.raw);
  assert.ok(!fs.existsSync(path.join(dir, "logo-BBBBBBBB.png.br")));
  await compressAssets(dir);
  assert.ok(!fs.existsSync(path.join(dir, "index-DYutlpXh.js.br.br")), "running twice does not compress the compressed");

  // The old way, and the new way in front of it, as server/vite.ts has them.
  const staticAndShell = (app: express.Express) => {
    app.use(express.static(dist));
    app.use("*", (_q, r) => { r.setHeader("Cache-Control", "no-cache"); r.sendFile(path.join(dist, "index.html")); });
  };
  const before = express(); staticAndShell(before);
  const after = express();
  after.use("/assets", builtAssets(dir));
  after.use((_q, r, next) => { r.setHeader("Set-Cookie", "sid=secret"); next(); });
  staticAndShell(after);
  const servers = [before, after].map((a) => http.createServer(a));
  const ports = await Promise.all(servers.map((s) => new Promise<number>((ok) =>
    s.listen(0, "127.0.0.1", () => ok((s.address() as AddressInfo).port)))));

  const ask = (port: number, url: string, headers: Record<string, string> = {}, method = "GET") =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; raw: Buffer }>((ok, no) => {
      http.request({ port, host: "127.0.0.1", path: url, method, headers }, (r) => {
        const b: Buffer[] = [];
        r.on("data", (d) => b.push(d));
        r.on("end", () => ok({ status: r.statusCode!, headers: r.headers, raw: Buffer.concat(b) }));
      }).on("error", no).end();
    });
  const old = (u: string, h?: Record<string, string>, m?: string) => ask(ports[0], u, h, m);
  const get = (u: string, h?: Record<string, string>, m?: string) => ask(ports[1], u, h, m);
  const enc = (v: string) => ({ "accept-encoding": v });
  const unpack = { br: brotliDecompressSync, gzip: gunzipSync };

  // ---- the right variant, the original's bytes and type ----
  for (const [accept, expected] of [
    ["gzip, deflate, br, zstd", "br"], ["br", "br"], ["gzip", "gzip"], ["gzip, br;q=0", "gzip"],
    ["BR", "br"], ["*", "br"], ["identity", undefined], ["gzip;q=0, br;q=0", undefined], ["deflate", undefined],
  ] as const) {
    for (const file of ["index-DYutlpXh.js", "index-uzM464cO.css", "pdf.worker.min-qwK7q_zL.mjs"]) {
      const was = await old(`/assets/${file}`);
      const r = await get(`/assets/${file}`, enc(accept));
      const label = `${file} with "${accept}"`;
      assert.equal(r.status, 200, label);
      assert.equal(r.headers["content-encoding"], expected, label);
      assert.equal(r.headers["content-type"]!.toLowerCase(), was.headers["content-type"]!.toLowerCase(), label);
      assert.equal(r.headers["cache-control"], FOREVER, label);
      assert.equal(r.headers.vary, "Accept-Encoding", label);
      assert.equal(r.headers["set-cookie"], undefined, `${label}: no cookie on a public response`);
      assert.equal(Number(r.headers["content-length"]), r.raw.length, label);
      assert.deepEqual(expected ? unpack[expected](r.raw) : r.raw, was.raw, label);
    }
  }
  const none = await get("/assets/index-DYutlpXh.js");
  assert.equal(none.headers["content-encoding"], undefined, "no Accept-Encoding: the plain file");
  assert.equal((await get("/assets/index-DYutlpXh.js?v=1", enc("br"))).headers["content-encoding"], "br");

  // ---- HEAD, conditional requests, one ETag per variant ----
  const br = await get("/assets/index-DYutlpXh.js", enc("br"));
  const gz = await get("/assets/index-DYutlpXh.js", enc("gzip"));
  assert.equal(new Set([br, gz, none].map((r) => r.headers.etag)).size, 3);
  const head = await get("/assets/index-DYutlpXh.js", enc("br"), "HEAD");
  assert.equal(head.raw.length, 0);
  assert.equal(head.headers["content-length"], br.headers["content-length"]);
  const same = await get("/assets/index-DYutlpXh.js", { ...enc("br"), "if-none-match": br.headers.etag! });
  assert.equal(same.status, 304);
  assert.equal(same.headers.vary, "Accept-Encoding");
  assert.equal((await get("/assets/index-DYutlpXh.js", { ...enc("gzip"), "if-none-match": br.headers.etag! })).status, 200);

  // ---- ranges are of the plain file, exactly as before ----
  for (const range of ["bytes=0-99", "bytes=100-", "bytes=-50", "bytes=99999999-", "bytes=0-1,5-6"]) {
    const h = { ...enc("gzip, br"), range };
    const was = await old("/assets/index-DYutlpXh.js", h);
    const r = await get("/assets/index-DYutlpXh.js", h);
    assert.equal(r.status, was.status, range);
    assert.equal(r.headers["content-range"], was.headers["content-range"], range);
    assert.equal(r.headers["content-encoding"], undefined, range);
    assert.deepEqual(r.raw, was.raw, range);
  }
  // A resume that names the compressed copy's ETag gets the whole file, never a splice.
  const splice = await get("/assets/index-DYutlpXh.js", { ...enc("br"), range: "bytes=10-", "if-range": br.headers.etag! });
  assert.equal(splice.status, 200);
  assert.equal(splice.raw.toString(), js);

  // ---- what has no variant, or no hash ----
  const png = await get("/assets/logo-BBBBBBBB.png", enc("br"));
  assert.equal(png.headers["content-encoding"], undefined);
  assert.equal(png.headers["cache-control"], FOREVER);
  assert.equal(png.headers.vary, undefined);
  assert.equal((await get("/assets/tiny-AAAAAAAA.js", enc("br"))).raw.toString(), "1");
  const plain = await get("/assets/plain.js", enc("br"));
  assert.equal(plain.headers["content-encoding"], "br");
  assert.equal(plain.headers["cache-control"], "public, max-age=0", "an unhashed name is not kept for a year");

  // ---- everything that is not a built asset is as it was ----
  const strip = ({ date, "set-cookie": _c, ...h }: http.IncomingHttpHeaders) => h;
  for (const url of ["/", "/index.html", "/projects/1", "/assets", "/assets/", "/assets/old-ZZZZZZZZ.js",
    "/assets/orphan-DDDDDDDD.js", "/assets/%2e%2e/index.html", "/assets/../index.html"]) {
    const was = await old(url, enc("br"));
    const r = await get(url, enc("br"));
    assert.equal(r.status, was.status, url);
    assert.equal(r.raw.toString(), was.raw.toString(), url);
    assert.deepEqual(strip(r.headers), strip(was.headers), url);
  }
  assert.equal((await get("/assets/old-ZZZZZZZZ.js", enc("br"))).headers["cache-control"], "no-cache", "a missing chunk is never cached");
  assert.equal((await get("/assets/index-DYutlpXh.js", enc("br"), "POST")).headers["content-encoding"], undefined);

  // A variant that has gone since startup: the plain file, no stray encoding header.
  fs.rmSync(path.join(dir, "gone-CCCCCCCC.js.br"));
  const gone = await get("/assets/gone-CCCCCCCC.js", enc("br"));
  assert.equal(gone.status, 200);
  assert.equal(gone.headers["content-encoding"], undefined);
  assert.match(gone.headers["content-type"]!, /javascript/);
  assert.equal(gone.headers["cache-control"], FOREVER);
  assert.equal(gone.raw.toString(), js);

  // A build with no compressed files at all, and no build, still work.
  assert.equal(typeof builtAssets(path.join(dist, "nope")), "function");

  // ---- wired up: in the build, and above the session ----
  const root = new URL("../../", import.meta.url);
  const build: string = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8")).scripts.build;
  assert.match(build, /vite build && node scripts\/compress-assets\.mjs && /);
  const index = fs.readFileSync(new URL("server/index.ts", root), "utf8");
  assert.ok(index.indexOf("serveBuiltAssets(app)") > index.indexOf("Content-Security-Policy"));
  assert.ok(index.indexOf("serveBuiltAssets(app)") < index.indexOf("await registerRoutes(app)"));

  servers.forEach((s) => s.close());
  fs.rmSync(dist, { recursive: true });
  console.log("built assets: passed");
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
