// Sentry initialization for the Express backend.
//
// This module is imported as the very FIRST import in server/index.ts so that
// Sentry's auto-instrumentation (HTTP, Express, tracing) can hook into the
// runtime before any other module is loaded.
//
// Initialization is a no-op when SENTRY_DSN is unset, so local development
// without a DSN runs cleanly.
import * as Sentry from "@sentry/node";
import { scrubPosition } from "./lib/scrubPosition";

const dsn = process.env.SENTRY_DSN;

export const sentryEnabled = Boolean(dsn);

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || "development",
    // A release identifier lets issues be filtered by build. Replit sets
    // REPLIT_DEPLOYMENT_ID on deployed instances; fall back to an explicit
    // SENTRY_RELEASE when provided at build time.
    release:
      process.env.SENTRY_RELEASE ||
      process.env.REPLIT_DEPLOYMENT_ID ||
      undefined,
    // Performance tracing: sample everything in dev, a sane fraction in prod.
    tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1.0,
    // Do not attach PII (cookies, request bodies, user IPs) by default.
    sendDefaultPii: false,
    // sendDefaultPii does NOT do that on its own: the SDK still attaches up to
    // 10 KB of each body, plus the session cookie and the request headers
    // (the app's bearer token). Proved by sentry-no-request-data.test.ts.
    integrations: [
      Sentry.httpIntegration({ maxIncomingRequestBodySize: "none" }),
      Sentry.requestDataIntegration({ include: { data: false, cookies: false, headers: false } }),
    ],
    // A phone's position must never reach Sentry (see scrubPosition).
    beforeSend: (event) => scrubPosition(event),
    beforeSendTransaction: (event) => scrubPosition(event),
    // Console lines are dropped: the request logger prints responses and some
    // routes print the body. They stay in the deployment logs.
    beforeBreadcrumb: (crumb) =>
      crumb.category === "console" ? null : scrubPosition(crumb),
  });
}
