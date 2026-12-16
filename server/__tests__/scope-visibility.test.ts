// Server-side Proposal filter: the scope API drops item types a role can't see.
// Run: NODE_ENV=test npx tsx server/__tests__/scope-visibility.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { filterScopeItemsForRole, isScopeAdminRoleName } from "../../shared/scopeVisibility";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const ROLE_PM = "role-pm";
const ROLE_SITE = "role-site";
const defs = [
  { name: "Scope", visibleToRoles: [] },
  { name: "Checklist", visibleToRoles: [] },
  { name: "Proposal", visibleToRoles: [ROLE_PM] },
];
const items = [
  { id: "a", itemType: "scope" },
  { id: "b", itemType: "proposal" },
  { id: "c", itemType: "checklist" },
  { id: "d", itemType: null },
];
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).join(",");

test("team role not on the Proposal list: Proposal removed, rest kept in order", () => {
  assert.equal(ids(filterScopeItemsForRole(items, defs, ROLE_SITE, "Site Lead")), "a,c,d");
});

test("role on the Proposal list sees Proposal", () => {
  assert.equal(ids(filterScopeItemsForRole(items, defs, ROLE_PM, "Project Manager")), "a,b,c,d");
});

test("admin-like roles see everything", () => {
  for (const name of ["Admin", "Owner", "General Manager"]) {
    assert.ok(isScopeAdminRoleName(name));
    assert.equal(ids(filterScopeItemsForRole(items, defs, ROLE_SITE, name)), "a,b,c,d");
  }
});

test("no role at all: restricted type hidden", () => {
  assert.equal(ids(filterScopeItemsForRole(items, defs, null, null)), "a,c,d");
});

test("Proposal with no role limit is visible to everyone", () => {
  const open = defs.map((d) => (d.name === "Proposal" ? { ...d, visibleToRoles: [] } : d));
  assert.equal(ids(filterScopeItemsForRole(items, open, ROLE_SITE, "Site Lead")), "a,b,c,d");
});

test("company with no type definitions: nothing filtered (as before)", () => {
  assert.equal(ids(filterScopeItemsForRole(items, [], ROLE_SITE, "Site Lead")), "a,b,c,d");
});

test("type matching ignores case", () => {
  const upper = [{ id: "x", itemType: "PROPOSAL" }];
  assert.equal(filterScopeItemsForRole(upper, defs, ROLE_SITE, "Site Lead").length, 0);
});

test("scope list and single-item routes both go through the filter", () => {
  const src = readFileSync(path.resolve("server/routes.ts"), "utf8");
  const list = src.slice(src.indexOf('app.get("/api/projects/:projectId/scope",'));
  assert.match(list.slice(0, 600), /scopeItemsForViewer\(req, items\)/);
  const one = src.slice(src.indexOf('app.get("/api/scope/:id",'));
  assert.match(one.slice(0, 700), /scopeItemsForViewer\(req, \[item\]\)/);
});

test("Scope page uses the same shared rule", () => {
  const src = readFileSync(path.resolve("client/src/components/scope/checklistCollapse.ts"), "utf8");
  assert.match(src, /from "@shared\/scopeVisibility"/);
});

console.log(`\n${passed} passed`);
