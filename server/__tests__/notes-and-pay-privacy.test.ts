/**
 * Private notes, pay on timesheets, the cost code a timesheet counts under,
 * and mention markup in message search. Run with:
 *   npx tsx server/__tests__/notes-and-pay-privacy.test.ts
 */
import assert from "node:assert/strict";
import { canSeeNote, changesPrivacy, isNoteOwner, letsOthersIn } from "../noteAccess";
import { stripAllocationPay, stripTimesheetPay, stripTimesheetRateOnly } from "../timesheetPay";
import { MENTION_SQL_PATTERN, stripMentionMarkup } from "../utils/mentions";
import { resolveTimesheetCostCodeId } from "@shared/labourHoursEntries";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.error(`  ✗ ${name}\n    ${(e as Error).message}`); }
};

console.log("private notes");

const priv = (o: Record<string, unknown> = {}) => ({ type: "note", visibility: "private", ownerId: "owner", ...o });

test("a private note: owner yes; a colleague and an admin no", () => {
  assert.equal(canSeeNote({ id: "owner" }, priv()), true);
  assert.equal(canSeeNote({ id: "x" }, priv()), false);
  assert.equal(canSeeNote({ id: "boss", roleName: "Admin" } as any, priv()), false);
  assert.equal(canSeeNote(undefined, priv()), false);
});

test("people the owner assigned or mentioned are let in", () => {
  assert.equal(canSeeNote({ id: "x" }, priv({ assigneeId: "x" })), true);
  assert.equal(canSeeNote({ id: "x" }, priv({ assigneeIds: ["y", "x"] })), true);
  assert.equal(canSeeNote({ id: "x" }, priv({ contentHtml: "<p>@[Xan](userId:x)</p>" })), true);
  assert.equal(canSeeNote({ id: "x" }, priv({ content: "@[Xan](userId:x)" })), true);
  assert.equal(canSeeNote({ id: "x" }, priv({ content: "@[Yan](userId:y)", assigneeIds: ["y"] })), false);
});

test("every other visibility, and tasks, are untouched", () => {
  for (const visibility of ["team_only", "project_team", "everyone", null]) {
    assert.equal(canSeeNote({ id: "x" }, priv({ visibility })), true, String(visibility));
  }
  assert.equal(canSeeNote({ id: "x" }, priv({ type: "task" })), true);
});

test("a private note with no owner stays visible rather than lost", () => {
  assert.equal(canSeeNote({ id: "x" }, priv({ ownerId: null })), true);
});

test("privacy changes are only crossings to or from private", () => {
  assert.equal(changesPrivacy(priv(), "everyone"), true);
  assert.equal(changesPrivacy(priv({ visibility: "team_only" }), "private"), true);
  assert.equal(changesPrivacy(priv(), "private"), false);
  assert.equal(changesPrivacy(priv({ visibility: "team_only" }), "everyone"), false);
  assert.equal(changesPrivacy(priv(), undefined), false);
  assert.equal(isNoteOwner({ id: 7 }, priv({ ownerId: "7" })), true);
});

test("letting someone new into a private note is spotted, resending the same people isn't", () => {
  const note = priv({ assigneeIds: ["x"], content: "@[Yan](userId:y)" });
  assert.equal(letsOthersIn(note, { assigneeIds: ["x", "z"] }), true);
  assert.equal(letsOthersIn(note, { assigneeId: "z" }), true);
  assert.equal(letsOthersIn(note, { contentHtml: "<p>@[Zed](userId:z)</p>" }), true);
  assert.equal(letsOthersIn(note, { content: "@[Zed](userId:z)" }), true);
  assert.equal(letsOthersIn(note, { assigneeIds: ["x", "owner"], content: "@[Yan](userId:y) more" }), false);
  assert.equal(letsOthersIn(note, { assigneeIds: [] }), false);
  assert.equal(letsOthersIn(priv({ visibility: "team_only" }), { assigneeIds: ["z"] }), false);
});

console.log("timesheet pay");

const sheet = {
  id: "t", userId: "u", duration: "8.00", hourlyRate: "50.00", total: "400.00", totalCost: 1, costPerHour: 1,
  costCodeSplits: [{ id: "s", costCodeId: "c", duration: "8.00", hourlyRate: "50.00", total: "400.00" }],
};

test("no field that gives the rate away survives, hours do", () => {
  const out = stripTimesheetPay(sheet);
  assert.deepEqual(out, {
    id: "t", userId: "u", duration: "8.00",
    costCodeSplits: [{ id: "s", costCodeId: "c", duration: "8.00" }],
  });
  assert.equal(sheet.costCodeSplits[0].total, "400.00", "the stored row isn't mutated");
});

test("a row without splits is fine, and doesn't gain any", () => {
  assert.deepEqual(stripTimesheetPay({ id: "t", total: "1" }), { id: "t" });
});

test("pricing an allowance keeps totals, loses the rate — as before", () => {
  const out = stripTimesheetRateOnly(sheet);
  assert.equal(out.total, "400.00");
  assert.equal(out.costCodeSplits[0].total, "400.00");
  assert.equal("hourlyRate" in out, false);
});

test("an allocation keeps its hours only", () => {
  assert.deepEqual(stripAllocationPay({ id: "a", hours: "2", amount: 1, chargeRateCents: 2, costRateCents: 3 }), { id: "a", hours: "2" });
});

console.log("resolved cost code");

const work = new Map([["w", "from-work"]]);
test("split, then the timesheet, then the work item, then null", () => {
  assert.equal(resolveTimesheetCostCodeId({ costCodeId: "own", workItemId: "w", costCodeSplits: [{ costCodeId: "split" }] }, work), "split");
  assert.equal(resolveTimesheetCostCodeId({ costCodeId: "own", workItemId: "w", costCodeSplits: [] }, work), "own");
  assert.equal(resolveTimesheetCostCodeId({ costCodeId: null, workItemId: "w" }, work), "from-work");
  assert.equal(resolveTimesheetCostCodeId({ costCodeId: null, workItemId: "unknown" }, work), null);
  assert.equal(resolveTimesheetCostCodeId({ costCodeId: null, workItemId: null }, work), null);
});

console.log("mention markup in search");

test("the SQL pattern reduces markup to the same text people see", () => {
  const raw = "Hi @[Jo Bloggs](userId:1f2e-aa) and @[Al](userId:9): slab (50%) [ok]";
  const viaSql = raw.replace(new RegExp(MENTION_SQL_PATTERN, "g"), "@$1");
  assert.equal(viaSql, "Hi @Jo Bloggs and @Al: slab (50%) [ok]");
  assert.equal(viaSql, stripMentionMarkup(raw));
  assert.equal(/userId|1f2e/.test(viaSql), false);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
