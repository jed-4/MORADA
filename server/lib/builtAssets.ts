import express, { type RequestHandler } from "express";
import fs from "node:fs";
import path from "node:path";

/**
 * Serves the Vite build's /assets: the .br/.gz that scripts/compress-assets.mjs
 * wrote at build time where the browser accepts one, the plain file otherwise.
 *
 * A file that is not there falls through, as express.static did.
 */

const ENCODINGS = [
  { name: "br", ext: ".br" },
  { name: "gzip", ext: ".gz" },
] as const;

// Vite names everything it emits <name>-<8-character content hash>.<ext>, so the
// bytes behind such a URL never change. Nothing else is written to /assets.
const HASHED = /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;
const FOREVER = "public, max-age=31536000, immutable";

export function builtAssets(dir: string): RequestHandler {
  const compressed = findCompressed(dir);
  const plain = express.static(dir, {
    index: false,
    redirect: false,
    setHeaders: (res, file) => {
      if (HASHED.test(file)) res.setHeader("Cache-Control", FOREVER);
    },
  });

  return (req, res, next) => {
    const name = req.path.slice(1);
    const variants = compressed.get(name);
    if (!variants || (req.method !== "GET" && req.method !== "HEAD")) return plain(req, res, next);

    // Even on the plain file: a shared cache must not hand it to everyone, or
    // hand a compressed one to a client that cannot read it.
    res.vary("Accept-Encoding");

    // Byte ranges are of the plain file, as they always were.
    const pick = req.headers.range
      ? undefined
      : ENCODINGS.find((e) => variants.has(e.ext) && req.acceptsEncodings(e.name));
    if (!pick) return plain(req, res, next);

    res.type(path.extname(name)); // the original's type, not .br's
    res.setHeader("Content-Encoding", pick.name);
    if (HASHED.test(name)) res.setHeader("Cache-Control", FOREVER);
    res.sendFile(name + pick.ext, { root: dir, acceptRanges: false }, (err) => {
      // A reader that hung up, or an error after the first byte: nothing left to do.
      if (!err || res.headersSent || res.destroyed) return;
      res.removeHeader("Content-Type");
      res.removeHeader("Content-Encoding");
      res.removeHeader("Cache-Control");
      plain(req, res, next);
    });
  };
}

/** Which files have which variants. Read once: the build does not change while we run. */
function findCompressed(dir: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  if (!fs.existsSync(dir)) return found;
  const files = (fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => f.split(path.sep).join("/"));
  const all = new Set(files);
  for (const file of files) {
    for (const { ext } of ENCODINGS) {
      if (!file.endsWith(ext)) continue;
      const original = file.slice(0, -ext.length);
      if (!all.has(original)) continue;
      found.set(original, (found.get(original) ?? new Set()).add(ext));
    }
  }
  return found;
}
