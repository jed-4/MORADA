import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import ws from "ws";
import * as schema from "@shared/schema";

neonConfig.webSocketConstructor = ws;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// Startup safety log + guard (#225 — publish data-loss investigation):
// Print the host + database name (NEVER credentials) so deployment logs
// always show which Neon endpoint the running instance is bound to. If
// the deployed app silently swaps to a different DB on a republish (a
// suspected root cause of past "half the data disappears" incidents),
// this line in the deploy logs will reveal it immediately.
//
// The guard also hard-blocks two known-bad endpoints so the app refuses
// to boot silently in a broken state:
//   - "helium" — Replit's dev-workspace proxy; must never reach production
//   - "ep-muddy-sunset-aelsjwoz..." — the stale NEON_DATABASE_URL database
//     (separate from production, many columns missing from later migrations)
try {
  const u = new URL(process.env.DATABASE_URL);
  const dbName = u.pathname.replace(/^\//, "") || "(default)";
  // u.hostname encodes the Neon project + branch — safe to log; password is on u.password.
  console.log(`[DB] connected — host=${u.hostname} db=${dbName} env=${process.env.NODE_ENV ?? "unknown"}`);

  if (process.env.NODE_ENV === "production") {
    // "helium" is Replit's dev-only proxy. If it appears in production the
    // deployment is wired to the wrong database and data written here will
    // never reach the real Neon endpoint (and vice-versa).
    if (u.hostname === "helium") {
      throw new Error(
        "[DB] FATAL: Production is connecting to the development Helium proxy " +
        "(host=helium). DATABASE_URL must point to the Neon production endpoint. " +
        "Check your Replit deployment secrets."
      );
    }
    // ep-muddy-sunset-aelsjwoz is the stale NEON_DATABASE_URL database — it is
    // missing many schema columns and will surface as hundreds of "column does
    // not exist" errors on every API call.
    if (u.hostname.startsWith("ep-muddy-sunset-aelsjwoz")) {
      throw new Error(
        "[DB] FATAL: Production is connected to the stale NEON_DATABASE_URL database " +
        `(host=${u.hostname}). This database has an outdated schema. ` +
        "Use DATABASE_URL pointing to the live Neon endpoint instead."
      );
    }
  }
} catch (err) {
  // Re-throw hard-blocked endpoint errors so the process exits immediately.
  if (err instanceof Error && err.message.startsWith("[DB] FATAL:")) throw err;
  // For all other parse/URL errors: let the Pool fail loudly on first query
  // rather than crashing on the log line itself.
  console.warn("[DB] could not parse DATABASE_URL for startup log");
}

// Round 9b: pool max 20 (pg's default was 10). An estimate page opens with
// ~20 requests at once and the 11th queued behind the first ten. DATABASE_URL
// is Neon's -pooler endpoint (PgBouncer, up to 10,000 client connections), so
// 20 per server instance is far inside Neon's limit even with several Replit
// autoscale instances running. DB_POOL_MAX overrides it.
const poolMax = Number(process.env.DB_POOL_MAX) > 0 ? Number(process.env.DB_POOL_MAX) : 20;
export const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: poolMax });

// Retry transient Neon control-plane / connection errors. These are
// short-lived infrastructure blips on Neon's side (control plane suspend/
// resume, transient permit exhaustion) that almost always clear within a
// second. Without retries, a single blip surfaces as a 500 to the user —
// including raw JSON in the browser if they happened to be loading a page.
//
// SAFETY: We split errors into two buckets so we never silently double-
// apply a mutation:
//   - PRE_EXECUTION: failure happened before the query reached Postgres,
//     so retrying is safe for ANY statement (read or write).
//   - AMBIGUOUS: connection dropped after the query was sent — the
//     statement may or may not have committed. Only safe to retry for
//     read-only (SELECT/EXPLAIN/SHOW) queries. NOTE: `WITH` CTEs are
//     deliberately excluded — Postgres allows data-modifying CTEs
//     (`WITH x AS (INSERT/UPDATE/DELETE ... RETURNING) SELECT ...`) so
//     we cannot safely classify a leading `WITH` as read-only.
const PRE_EXECUTION_ERROR_PATTERNS = [
  /control plane request failed/i,
  /failed to acquire permit/i,
  /too many database connection attempts/i,
];
const AMBIGUOUS_ERROR_PATTERNS = [
  /connection terminated unexpectedly/i,
  /terminating connection due to administrator command/i,
  /ECONNRESET/i,
  /ETIMEDOUT/i,
];
const RETRY_DELAYS_MS = [100, 300, 800];
const READ_ONLY_STATEMENT = /^\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*(select|explain|show)\b/i;

function classifyError(err: unknown): "pre_execution" | "ambiguous" | "fatal" {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (PRE_EXECUTION_ERROR_PATTERNS.some((re) => re.test(msg))) return "pre_execution";
  if (AMBIGUOUS_ERROR_PATTERNS.some((re) => re.test(msg))) return "ambiguous";
  return "fatal";
}

function isReadOnlyQuery(args: any[]): boolean {
  // pool.query supports either (text, params) or ({ text, ... }) forms.
  const first = args[0];
  const text = typeof first === "string" ? first : (first && typeof first === "object" ? first.text : "");
  return typeof text === "string" && READ_ONLY_STATEMENT.test(text);
}

const originalQuery = pool.query.bind(pool) as (...args: any[]) => Promise<any>;
(pool as any).query = async function patchedQuery(...args: any[]) {
  let lastErr: unknown;
  const readOnly = isReadOnlyQuery(args);
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await originalQuery(...args);
    } catch (err) {
      lastErr = err;
      const cls = classifyError(err);
      const retriable = cls === "pre_execution" || (cls === "ambiguous" && readOnly);
      if (attempt === RETRY_DELAYS_MS.length || !retriable) {
        throw err;
      }
      const delay = RETRY_DELAYS_MS[attempt];
      console.warn(`[DB] transient ${cls} error (attempt ${attempt + 1}, ${readOnly ? "read" : "write"}), retrying in ${delay}ms: ${(err as Error)?.message}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
};

export const db = drizzle({ client: pool, schema });
