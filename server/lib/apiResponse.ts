import type { NextFunction, Request, Response } from "express";
import zlib from "node:zlib";

/**
 * How API JSON leaves the server.
 *
 * Nothing in front of the app compresses (measured in production 2026-12-01:
 * transfer size = decoded size on every response), so an estimate with 1,815
 * lines went out as ~2 MB of raw JSON and its load time grew with line count.
 * Line rows repeat the same ~40 keys, so gzip takes them to under a tenth.
 */

/** Below this a packet or two is sent either way. */
const MIN_GZIP_CHARS = 4 * 1024;

/**
 * Replaces res.json with one that gzips large bodies. Only res.json: files,
 * streams, PDFs and plain sends are untouched.
 *
 * The stream is started synchronously, so headers are sent (and res.headersSent
 * is true) when res.json returns, exactly as before. No ETag on a gzipped body:
 * every /api response is no-store, so there is nothing to revalidate.
 */
export function gzipJson(req: Request, res: Response, next: NextFunction) {
  const plainJson = res.json.bind(res) as (...args: any[]) => Response;
  res.json = function (body?: any, ...rest: any[]) {
    if (
      rest.length > 0 || req.method === "HEAD" || res.headersSent ||
      res.getHeader("Content-Encoding") || res.statusCode === 204 || res.statusCode === 304 ||
      !req.acceptsEncodings("gzip")
    ) {
      return plainJson(body, ...rest);
    }
    const text = JSON.stringify(body);
    if (text === undefined) return plainJson(body);
    if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.vary("Accept-Encoding");
    if (text.length < MIN_GZIP_CHARS) return res.send(text);

    res.setHeader("Content-Encoding", "gzip");
    res.removeHeader("Content-Length");
    // Level 4: close to the default's size for about half its CPU, off-thread.
    const gzip = zlib.createGzip({ level: 4 });
    gzip.on("error", (err) => res.destroy(err));
    // The reader went away: stop compressing for nobody.
    res.on("close", () => { if (!res.writableFinished) gzip.destroy(); });
    res.flushHeaders();
    gzip.pipe(res);
    gzip.end(text);
    return res;
  } as Response["json"];
  next();
}

/**
 * The first `max` characters of JSON.stringify(value), without building the
 * rest. The request log keeps 80 characters a line; it used to stringify the
 * whole response a second time to get them.
 */
export function jsonPreview(value: unknown, max: number): string {
  return write(value, "", max).slice(0, max);
}

function write(input: unknown, key: string, max: number): string {
  let value: any = input;
  if (value !== null && typeof value === "object" && typeof value.toJSON === "function") value = value.toJSON(key);
  if (typeof value === "string") {
    // A long string costs only its head: escaping never shortens it.
    return JSON.stringify(value.length > max ? value.slice(0, max + 1) : value);
  }
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "";
  if (Array.isArray(value)) {
    let out = "[";
    for (let i = 0; i < value.length; i++) {
      if (out.length >= max) return out;
      if (i) out += ",";
      out += write(value[i], String(i), Math.max(1, max - out.length)) || "null";
    }
    return out + "]";
  }
  let out = "{";
  for (const k of Object.keys(value)) {
    if (out.length >= max) return out;
    const head = `${out === "{" ? "" : ","}${JSON.stringify(k)}:`;
    const child = write(value[k], k, Math.max(1, max - out.length - head.length));
    if (child === "") continue; // undefined or a function: JSON.stringify drops it
    out += head + child;
  }
  return out + "}";
}

/** One line per API request: method, path, status, time, start of the body. */
export function requestLogger(log: (line: string) => void) {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = Date.now();
    const path = req.path;
    let preview: string | undefined;

    const originalResJson = res.json as (...args: any[]) => Response;
    res.json = function (bodyJson: any, ...args: any[]) {
      // Taken now, so the line doesn't hold a multi-MB body until it is sent.
      if (bodyJson && path.startsWith("/api")) {
        try { preview = jsonPreview(bodyJson, 80); } catch { /* res.json reports it */ }
      }
      return originalResJson.apply(res, [bodyJson, ...args]);
    } as Response["json"];

    res.on("finish", () => {
      const duration = Date.now() - start;
      if (path.startsWith("/api")) {
        let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
        if (preview !== undefined) logLine += ` :: ${preview}`;
        if (logLine.length > 80) logLine = logLine.slice(0, 79) + "…";
        log(logLine);
      }
    });

    next();
  };
}
