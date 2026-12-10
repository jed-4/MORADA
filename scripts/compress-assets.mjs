/**
 * Writes a .br and a .gz beside every compressible file in dist/public/assets.
 * Runs inside `npm run build`, after `vite build` has finished (Sentry's plugin
 * included), so what is compressed is exactly what ships.
 * server/lib/builtAssets.ts serves them. Node's zlib only: no package to install.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

// Not images or woff/woff2 (already compressed) and not .map (only devtools asks).
const COMPRESSIBLE = /\.(js|mjs|css|json|svg|wasm|ttf|txt)$/;
const MIN_BYTES = 1024; // under one packet there is nothing to win

/** @param {string} dir */
export async function compressAssets(dir) {
  const totals = { files: 0, raw: 0, br: 0, gz: 0 };
  const entries = await fs.readdir(dir, { withFileTypes: true, recursive: true });
  const names = entries
    .filter((e) => e.isFile() && COMPRESSIBLE.test(e.name))
    .map((e) => path.join(e.parentPath ?? e.path, e.name));

  // zlib's thread pool runs four at a time; reading them all at once only costs memory.
  const queue = [...names];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let file = queue.pop(); file; file = queue.pop()) {
      const raw = await fs.readFile(file);
      if (raw.length < MIN_BYTES) continue;
      const [br, gz] = await Promise.all([
        brotli(raw, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
            [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
          },
        }),
        gzip(raw, { level: 9 }),
      ]);
      if (br.length < raw.length) await fs.writeFile(`${file}.br`, br);
      if (gz.length < raw.length) await fs.writeFile(`${file}.gz`, gz);
      totals.files++;
      totals.raw += raw.length;
      totals.br += Math.min(br.length, raw.length);
      totals.gz += Math.min(gz.length, raw.length);
    }
  }));
  return totals;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const started = Date.now();
  const dir = fileURLToPath(new URL("../dist/public/assets", import.meta.url));
  const t = await compressAssets(dir);
  const kb = (n) => `${Math.round(n / 1000).toLocaleString("en-AU")} kB`;
  console.log(
    `compressed ${t.files} assets: ${kb(t.raw)} -> ${kb(t.br)} brotli, ${kb(t.gz)} gzip (${((Date.now() - started) / 1000).toFixed(1)}s)`,
  );
}
