/**
 * Estimates round 9b. Run with:
 *   npx tsx client/src/components/estimates/__tests__/round9b.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SESSION_REFRESH_MS, sessionRefreshDue } from "../../../../../server/sessionRefresh";
import { detailsBundleParts, isTeamCaller } from "../../../../../shared/detailsBundle";
import { anchorAtTop, matchAnchor, planArrival } from "../../../../../shared/viewScroll";
import {
  builtinStatusRows,
  chipMenuCustomStatuses,
  customStatusNameError,
  customStatusRows,
  estimateStatusOptionWriteError,
} from "../../../../../shared/estimateStatusList";
import { estimateApprovePolicy, pickCurrentEstimate } from "../../../../../shared/estimateStatus";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const auth = read("server/auth.ts");
const authMw = read("server/middleware/auth.ts");
const prefetch = read("server/sessionPrefetch.ts");
const server = read("server/routes.ts");
const db = read("server/db.ts");
const page = read("client/src/pages/EstimateDetail.tsx");
const enotes = read("client/src/components/estimates/EstimateEnotes.tsx");
const views = read("client/src/components/estimates/EstimateViews.tsx");
const sharedViews = read("shared/estimateViews.ts");
const fieldSettings = read("client/src/pages/FieldSettings.tsx");
const storage = read("server/storage.ts");
const templates = read("client/src/pages/EstimateTemplates.tsx");
const labour = read("client/src/pages/LabourEstimate.tsx");
const allowances = read("client/src/pages/Allowances.tsx");
const allowanceView = read("client/src/lib/allowanceView.ts");

// ── 1. Session overhead ────────────────────────────────────────────────────
console.log("1. Speed");
test("a request that doesn't change the session doesn't write it back", () => {
  assert.match(auth, /resave: false,/);
  assert.match(auth, /rolling: false,/);
  assert.match(auth, /disableTouch: true/);
  assert.ok(!/resave: true/.test(auth));
});
test("the expiry still slides: a signed-in session refreshes once every 5 minutes, and in its last 10%", () => {
  const now = 1_000_000_000;
  assert.equal(SESSION_REFRESH_MS, 5 * 60 * 1000);
  assert.equal(sessionRefreshDue(undefined, now), true, "never seen → refresh");
  assert.equal(sessionRefreshDue(now - 60_000, now), false, "seen a minute ago → no write");
  assert.equal(sessionRefreshDue(now - SESSION_REFRESH_MS, now), true, "5 minutes → refresh");
  const day = 24 * 3600 * 1000;
  assert.equal(sessionRefreshDue(now - 1000, now, day, now + day * 0.05), true, "last 10% of life → refresh");
  assert.equal(sessionRefreshDue(now - 1000, now, day, now + day * 0.5), false);
  assert.match(prefetch, /s\.lastSeenAt = Date\.now\(\);\s*\n\s*if \(typeof s\.touch === "function"\) s\.touch\(\);/);
  assert.ok(auth.indexOf("app.use(refreshSessionWhenDue)") > auth.indexOf("app.use(sessionMiddleware)"));
});
test("session, user and plan come in ONE read; nothing is cached between requests", () => {
  assert.match(prefetch, /\.from\(sessionsTable\)\s*\n\s*\.leftJoin\(schema\.users/);
  assert.match(prefetch, /\.leftJoin\(schema\.companies/);
  // Taken by the request straight after the store read, then dropped.
  assert.match(prefetch, /pending\.delete\(sid\);/);
  assert.match(prefetch, /entry && entry\.userId === userId \? entry : null/);
  assert.match(authMw, /sessionUser\(req, req\.session\.userId, \(id\) => storage\.getUser\(id\)\)/);
  assert.match(read("server/middleware/plan.ts"), /prefetchedPlan\(req, companyId\) \?\? \(await storage\.getCompany\(companyId\)\)/);
});
test("login, logout, deactivation and role changes behave as before", () => {
  // Logout still destroys the session; deactivated users are still refused.
  assert.match(auth, /req\.session\.destroy\(/);
  assert.match(authMw, /isActive/);
  assert.match(read("server/authSession.ts"), /if \(!user\.isActive\)/);
  // Role and company come from the user row read on THIS request.
  assert.ok(!/userCache|USER_CACHE_TTL/.test(prefetch));
});
test("GET /api/estimates/:id is one joined read", () => {
  const i = server.indexOf('app.get("/api/estimates/:id", async');
  const body = server.slice(i, i + 600);
  assert.match(body, /getOwnedEstimate\(req, res, req\.params\.id\)/);
  assert.ok(!body.includes("storage.getEstimate("));
  assert.ok(!body.includes("enforceProjectCompany"));
});
test("Details in one request with one ownership check; the old endpoints stay", () => {
  const i = server.indexOf('app.get("/api/estimates/:id/details", requireAuth');
  assert.ok(i > 0);
  const body = server.slice(i, server.indexOf("\n  app.", i + 10));
  assert.equal((body.match(/getOwnedEstimate\(/g) ?? []).length, 1);
  for (const part of ["getEstimateEnotes", "getEnoteAttachmentCounts", "loadEstimateLayout", "estimateDetailCategories", '"enote.status"', "getEnoteTemplateSets"]) {
    assert.ok(body.includes(part), part);
  }
  for (const old of ['"/api/estimates/:id/enotes", requireAuth', '"/api/estimates/:id/enotes/attachment-counts"', '"/api/estimates/:id/details-layout"', '"/api/estimates/:id/enotes/category-state", requireAuth', '"/api/enote-template-sets", requireAuth']) {
    assert.ok(server.includes(`app.get(${old}`), old);
  }
  assert.deepEqual(Object.values(detailsBundleParts(undefined)).every(Boolean), true);
  assert.deepEqual(detailsBundleParts("rows"), { rows: true, counts: false, layout: false, categoryState: false, status: false, templateSets: false });
  assert.equal(isTeamCaller({ userCategory: "client" }, false), false, "layout/template sets stay team-only");
  assert.equal(isTeamCaller({ userCategory: "team" }, false), true);
  // The tab asks for it once; the parts land in the keys their own queries use.
  assert.match(enotes, /\/api\/estimates\/\$\{estimateId\}\/details/);
  assert.match(enotes, /queryFn: \(\) => fetchDetailsRows\(estimateId\)/);
  assert.match(enotes, /enabled: detailsLoaded/);
});
test("pool max 20, overridable", () => {
  assert.match(db, /Number\(process\.env\.DB_POOL_MAX\) : 20/);
  assert.match(db, /new Pool\(\{ connectionString: process\.env\.DATABASE_URL, max: poolMax \}\)/);
});
test("what isn't on screen waits for the first paint; Labour warms on hover or after it", () => {
  assert.match(page, /const afterFirstPaint = useAfterFirstPaint\(/);
  for (const k of ["queryKey: takeoffMeasurementsKey", '"takeoff/categories"', '"po-links"', '"/api/cost-codes"', '"/api/cost-categories"']) {
    const i = page.indexOf(k);
    assert.ok(i > 0, k);
    assert.match(page.slice(i, i + 220), /enabled: afterFirstPaint/, k);
  }
  assert.match(page, /ready=\{afterFirstPaint\}/);
  assert.match(read("client/src/components/estimates/EstimateChecklistPopover.tsx"), /enabled: !!projectId && \(ready \|\| isOpen\)/);
  assert.ok(!page.includes("if (projectIdFromParams && !isNewEstimate) prefetchLabour(projectIdFromParams);"), "no Labour fetch alongside the estimate");
  assert.match(page, /onMouseEnter=\{warmTab\(tab\)\}/);
  assert.match(page, /const estimateReadyForPrefetch = afterFirstPaint && !!estimate\?\.id;/);
});

// ── 2. Scope tab gone ──────────────────────────────────────────────────────
console.log("2. Scope tab");
test("the estimate's Scope view is gone; ?view=scope lands on Pricing", () => {
  assert.match(sharedViews, /export type EstimateViewMode = "pricing" \| "client";/);
  assert.ok(!sharedViews.includes('id: "scope"'));
  assert.ok(!/EstimateScopeView|ScopeSummaryText|useScopeRows|buildScopeRows/.test(page + views + sharedViews));
  assert.match(page, /if \(v === 'scope'\) \{[\s\S]{0,200}url\.searchParams\.delete\('view'\)/);
  assert.match(page, /return v === 'client' \? 'client' : 'pricing';/);
});
test("the project Scope page is untouched", () => {
  assert.ok(read("client/src/App.tsx").match(/scope/i));
  assert.ok(read("client/src/components/scope/StageCard.tsx").length > 0);
});

// ── 3. Pricing ↔ Client keeps your place ───────────────────────────────────
console.log("3. Client tab keeps your place");
test("the heading at the top is the last one at or above it", () => {
  const hs = [{ id: "a", top: -300 }, { id: "b", top: -20 }, { id: "c", top: 200 }];
  assert.equal(anchorAtTop(hs, 0), "b");
  assert.equal(anchorAtTop([{ id: "a", top: 50 }], 0), "a", "nothing above → the first");
  assert.equal(anchorAtTop([], 0), null);
});
test("a subgroup maps to its section; a missing group to the nearest shown", () => {
  const parent = (id: string) => ({ sub: "plumb" } as Record<string, string>)[id] ?? null;
  const order = ["prelim", "plumb", "sub", "hidden", "floor"];
  assert.equal(matchAnchor("sub", new Set(["prelim", "plumb", "floor"]), order, parent), "plumb");
  assert.equal(matchAnchor("hidden", new Set(["prelim", "plumb", "floor"]), order, parent), "plumb", "nearest before");
  assert.equal(matchAnchor("prelim", new Set(["floor"]), order, parent), "floor", "else nearest after");
  assert.equal(matchAnchor(null, new Set(["a"]), order, parent), null);
});
test("going back lands exactly where you left it; a different group scrolls to that group", () => {
  assert.deepEqual(planArrival({ scrollTop: 900, anchor: "plumb" }, { scrollTop: 1234, anchor: "plumb" }, "plumb"), { kind: "restore", scrollTop: 1234 });
  assert.deepEqual(planArrival({ scrollTop: 900, anchor: "floor" }, { scrollTop: 1234, anchor: "plumb" }, "floor"), { kind: "anchor", id: "floor" });
  assert.deepEqual(planArrival({ scrollTop: 0, anchor: null }, undefined, null), { kind: "stay" });
});
test("Client stays mounted once opened, so Pricing edits show on return without a reload", () => {
  assert.match(page, /\(estimateView === 'client' \|\| clientViewOpened\.current\) && estimate && \(/);
  assert.match(page, /className=\{estimateView !== 'client' \? 'hidden' : 'flex flex-1 min-h-0 flex-col'\}/);
  assert.match(page, /<EstimateViewTabs value=\{estimateView\} onChange=\{switchEstimateView\} \/>/);
  assert.match(views, /data-view-anchor=\{g\.id\}/);
  assert.match(read("client/src/components/estimates/EstimateGroupCard.tsx"), /data-view-anchor=\{group\.id\}/);
});

// ── 4. Estimate statuses ───────────────────────────────────────────────────
console.log("4. Estimate statuses");
const opts = [
  { id: "1", key: "draft", name: "Draft", isActive: true, sortOrder: 0 },
  { id: "2", key: "working", name: "Working", isActive: true, sortOrder: 1 },
  { id: "3", key: "approved", name: "Signed off", color: "#3B8160", isActive: true, sortOrder: 2 },
  { id: "4", key: "action", name: "Action", isActive: true, sortOrder: 3 },
  { id: "5", key: "pricing_2", name: "Pricing", isActive: true, sortOrder: 4 },
  { id: "6", key: "review_x", name: " REVIEW​", isActive: true, sortOrder: 5 },
  { id: "7", key: "revise_fdp", name: "Revise Fdp", isActive: true, sortOrder: 6 },
  { id: "8", key: "old", name: "Old", isActive: false, sortOrder: 7 },
];
test("the seven built-ins are always listed, with the company's name and colour", () => {
  const rows = builtinStatusRows(opts);
  assert.deepEqual(rows.map((r) => r.key), ["draft", "pricing", "review", "sent", "approved", "contract", "archived"]);
  const approved = rows.find((r) => r.key === "approved")!;
  assert.equal(approved.label, "Signed off");
  assert.equal(approved.color, "#3B8160");
  assert.equal(approved.setBy, "Set by Approve");
  assert.equal(rows.find((r) => r.key === "contract")!.label, "Contracted");
  assert.deepEqual(rows.filter((r) => r.pickable).map((r) => r.key), ["draft", "pricing", "review", "sent"]);
  assert.deepEqual(builtinStatusRows([]).map((r) => r.label), ["Draft", "Pricing", "Review", "Sent", "Approved", "Contracted", "Archived"]);
});
test("custom statuses: duplicates flagged and left out of the chip; old keys aren't custom", () => {
  const customs = customStatusRows(opts);
  assert.deepEqual(customs.map((c) => c.key), ["action", "pricing_2", "review_x", "revise_fdp"]);
  assert.deepEqual(customs.filter((c) => c.duplicateOf).map((c) => [c.key, c.duplicateOf]), [["pricing_2", "pricing"], ["review_x", "review"]]);
  assert.deepEqual(chipMenuCustomStatuses(opts).map((c) => c.key), ["action", "revise_fdp"]);
});
test("a custom status can't take a built-in's name (case and spaces ignored), or another's", () => {
  assert.match(customStatusNameError("pricing", opts)!, /built-in/);
  assert.match(customStatusNameError("  CONTRACTED ", opts)!, /built-in/);
  assert.match(customStatusNameError("Archive", opts)!, /built-in/);
  assert.match(customStatusNameError("action", opts)!, /already/);
  assert.equal(customStatusNameError("Action", opts, "4"), null, "renaming itself to the same name is fine");
  assert.equal(customStatusNameError("Site measure", opts), null);
  assert.match(customStatusNameError("", opts)!, /name/);
});
test("the server refuses: rekeying a built-in, a custom with a built-in's name or key", () => {
  const draft = opts[0];
  assert.match(estimateStatusOptionWriteError({ key: "pricing" }, draft, opts)!, /rekeyed/);
  assert.equal(estimateStatusOptionWriteError({ name: "Estimating" }, draft, opts), null, "renaming a built-in is fine");
  assert.match(estimateStatusOptionWriteError({ key: "draft", name: "Draft" }, null, opts)!, /settings row/, "one row per built-in");
  assert.equal(estimateStatusOptionWriteError({ key: "sent", name: "Issued" }, null, opts), null, "first change to Sent creates its row");
  assert.match(estimateStatusOptionWriteError({ key: "new", name: "Sent" }, null, opts)!, /built-in/);
  assert.match(estimateStatusOptionWriteError({ key: "approved" }, opts[3], opts)!, /belongs to a built-in/);
  assert.match(storage, /if \(isBuiltinStatusKey\(option\.key\)\) throw new StatusRuleError\("Built-in statuses can't be deleted\."\)/);
  assert.match(storage, /await this\.assertEstimateStatusWrite\(String\(\(option as any\)\.categoryId\)/);
});
test("Field Settings reads the chip's own list", () => {
  assert.match(fieldSettings, /selectedCategory\?\.key === 'estimate\.status' \? \(\s*\/\/[^\n]*\n\s*<EstimateStatusSettings \/>/);
  const settings = read("client/src/components/estimates/EstimateStatusSettings.tsx");
  assert.match(settings, /export const ESTIMATE_STATUS_KEY = \["\/api\/field-categories\/by-key\/estimate\.status"\]/);
  assert.match(page, /queryKey: \["\/api\/field-categories\/by-key\/estimate\.status"\]/);
  assert.match(settings, /<Lock /);
  assert.match(page, /const extraStatuses = chipMenuCustomStatuses\(estimateStatuses\);/);
});
test("Approve reads the normalised status", () => {
  const admin = { isAdmin: true };
  assert.equal(estimateApprovePolicy({ status: "review" }, admin).ok, true);
  assert.equal(estimateApprovePolicy({ status: " REVIEW " }, admin).ok, true);
  assert.equal(estimateApprovePolicy({ status: "review_x" }, admin, opts).ok, true, "an option named Review");
  assert.equal(estimateApprovePolicy({ status: "action" }, admin, opts).ok, false);
  assert.equal(estimateApprovePolicy({ status: "review" }, { isAdmin: false }).ok, false, "still admin-only");
  assert.match(server, /estimateApprovePolicy\(existing, \{ isAdmin: await callerIsAdmin\(req\) \}, statusCategory\?\.options \?\? null\)/);
  assert.match(page, /const inReview = resolveEstimateStatusKey\(estimate\.status, estimateStatuses\) === "review"/);
});
test("Allowances picks contract → approved → latest working", () => {
  const e = (id: string, status: string, version: number) => ({ id, status, version });
  assert.equal(pickCurrentEstimate([e("a", "draft", 1), e("b", "contract", 2), e("c", "approved", 3)])!.id, "b");
  assert.equal(pickCurrentEstimate([e("a", "draft", 1), e("c", "approved", 3)])!.id, "c");
  assert.equal(pickCurrentEstimate([e("a", "draft", 1), e("b", "pricing", 2), e("x", "archived", 3)])!.id, "b", "latest working, never archived");
  assert.equal(pickCurrentEstimate([e("a", "Contracted", 1), e("b", "draft", 2)])!.id, "a", "normalised");
  assert.equal(pickCurrentEstimate([]), null);
  assert.ok(!/status === "working"/.test(allowances + allowanceView));
  // Proposals r2: allowances come from the contracted estimate only, one shared rule.
  assert.match(allowanceView, /resolveContractedEstimateId.*@shared\/contractedEstimate/);
});
test("the data-fix script is a dry run unless --apply, and only merges working-stage duplicates", () => {
  const script = read("scripts/merge-duplicate-estimate-statuses.ts");
  assert.match(script, /const APPLY = process\.argv\.includes\("--apply"\);/);
  assert.match(script, /if \(!APPLY\) \{ console\.log\("\\nNothing written/);
  assert.match(script, /const WORKING: Record<string, string> = \{ draft: "draft", pricing: "pricing", review: "review", sent: "sent" \};/);
  assert.match(script, /BEGIN/);
});

// ── 5. Leftovers ───────────────────────────────────────────────────────────
console.log("5. Leftovers");
test("every add row reads Item name", () => {
  const all = labour + enotes + read("client/src/components/estimates/AddLineRow.tsx");
  assert.ok(!/Type an item|Item name…/.test(all));
  assert.match(labour, /placeholder="Item name"/);
});
test("template editors show a skeleton while loading, never 0 categories", () => {
  assert.match(templates, /const detailsRowsLoading = openDetailsSet\?\.id \? openDetailsRowsLoading : enoteTemplatesLoading;/);
  assert.match(templates, /const labourRowsLoading = openLabourSet\?\.id \? openLabourRowsLoading : allLabourTemplatesLoading;/);
  assert.match(templates, /emptyRequired=\{labourRowsLoading \? railLoading : railEmpty\}/);
  assert.match(templates, /emptyRequired=\{detailsRowsLoading \? railLoading : /);
  assert.match(templates, /testId="details-template-sheet-skeleton"/);
  assert.match(templates, /testId="labour-template-sheet-skeleton"/);
  assert.match(templates, /data-testid=\{`\$\{prefix\}-meta-loading`\}/);
  assert.match(read("client/src/pages/EstimateTemplateDetail.tsx"), /testId="estimate-template-skeleton"/);
  // The rail headings drop their counts while loading ("Required", not "Required · 0").
  assert.match(templates, /testIdPrefix="labour-template"\n\s+loading=\{labourRowsLoading\}/);
  assert.match(templates, /testIdPrefix="details-template"\n\s+loading=\{detailsRowsLoading\}/);
  const rail = read("client/src/components/estimates/CategoryRail.tsx");
  assert.match(rail, /const count = \(n: number\) => \(loading \? null : <> · \{n\}<\/>\);/);
  assert.match(rail, /\{requiredLabel\}\{count\(requiredCount\)\}/);
});
test("Client view finds its place even when opened for the first time", () => {
  const hook = read("client/src/components/estimates/useViewScrollMemory.ts");
  assert.match(hook, /if \(!el \|\| hs\.length === 0\) \{\n\s+if \(\+\+frame < 120\) raf = requestAnimationFrame\(arrive\);/);
  assert.match(hook, /if \(pending\.current !== p\) return;/);
});

console.log(`round9b: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
