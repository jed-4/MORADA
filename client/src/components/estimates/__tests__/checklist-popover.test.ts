/**
 * Estimate header "Estimation checklist" popover (r9 §3). Run with:
 *   npx tsx client/src/components/estimates/__tests__/checklist-popover.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  checklistButtonLabel,
  createFromTemplateBody,
  estimationInstances,
  estimationTemplates,
  isItemTicked,
  overallProgress,
  pillTone,
  showGroupLabels,
  tickBody,
} from "../checklistPopoverModel";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const instances = [
  { id: "a", name: "03 - ESTIMATION", completedCount: 2, totalCount: 10, templateType: "Estimation" },
  { id: "b", name: "Site start", completedCount: 5, totalCount: 5, templateType: "Job" },
  { id: "c", name: "Estimate review", completedCount: 0, totalCount: 4, templateType: "Estimate" },
  { id: "d", name: "Estimation notes", completedCount: 1, totalCount: 1, templateType: null },
  { id: "e", name: "QS pass", completedCount: 0, totalCount: 4, templateType: "Estimation" },
];

test("only instances whose type is exactly Estimation are listed", () => {
  assert.deepEqual(estimationInstances(instances).map((i) => i.id), ["a", "e"]);
});

test("no fuzzy matching on case or name", () => {
  assert.deepEqual(estimationInstances([{ id: "x", name: "Estimation", templateType: "estimation" }]), []);
});

test("overall progress sums the listed checklists", () => {
  assert.deepEqual(overallProgress(estimationInstances(instances)), { done: 2, total: 14 });
});

test("button reads 'Checklist 2/14', or just 'Checklist' with none", () => {
  assert.deepEqual(checklistButtonLabel(estimationInstances(instances)), { label: "Checklist", count: "2/14" });
  assert.deepEqual(checklistButtonLabel([]), { label: "Checklist", count: null });
});

test("pill tone: muted at 0, green in progress and complete", () => {
  assert.equal(pillTone(0, 4), "none");
  assert.equal(pillTone(0, 0), "none");
  assert.equal(pillTone(2, 4), "progress");
  assert.equal(pillTone(4, 4), "complete");
});

test("group labels only when more than one group has items", () => {
  assert.equal(showGroupLabels([{ totalCount: 3 }]), false);
  assert.equal(showGroupLabels([{ totalCount: 3 }, { totalCount: 0 }]), false);
  assert.equal(showGroupLabels([{ totalCount: 3 }, { totalCount: 1 }]), true);
});

test("ticked = completed or n/a", () => {
  assert.equal(isItemTicked("completed"), true);
  assert.equal(isItemTicked("na"), true);
  assert.equal(isItemTicked("pending"), false);
});

test("tick body matches the Checklists page PATCH", () => {
  assert.deepEqual(tickBody(true), { status: "completed" });
  assert.deepEqual(tickBody(false), { status: "pending" });
});

test("templates: Estimation type only, archived hidden", () => {
  const t = [
    { id: "1", name: "Estimation", type: "Estimation", isArchived: false },
    { id: "2", name: "Old estimation", type: "Estimation", isArchived: true },
    { id: "3", name: "Job start", type: "Job", isArchived: false },
    { id: "4", name: "Lead", type: "Lead" },
  ];
  assert.deepEqual(estimationTemplates(t).map((x) => x.id), ["1"]);
});

test("create-from-template body mirrors ProjectChecklists createMutation, all groups", () => {
  const body = createFromTemplateBody(
    { id: "t1", name: "03 - ESTIMATION", description: null, defaultVisibility: null },
    "p1",
  );
  assert.deepEqual(body, {
    templateId: "t1",
    name: "03 - ESTIMATION",
    description: "",
    priority: "medium",
    dueDate: null,
    assigneeId: "",
    visibility: "everyone",
    projectId: "p1",
  });
  assert.equal("selectedGroupIds" in body, false);
  assert.equal(
    createFromTemplateBody({ id: "t", name: "n", defaultVisibility: "assignee_only" }, "p").visibility,
    "assignee_only",
  );
});

const popover = readFileSync(join(process.cwd(), "client/src/components/estimates/EstimateChecklistPopover.tsx"), "utf8");
const detail = readFileSync(join(process.cwd(), "client/src/pages/EstimateDetail.tsx"), "utf8");

test("old type filter and wide variant are gone", () => {
  assert.equal(popover.includes("DropdownMenu"), false);
  assert.equal(popover.includes("TYPE_FILTERS"), false);
  assert.equal(/\bwide\??:|\bwide\b[,}]|\{wide\b/.test(popover), false);
});

test("popover keeps the existing endpoints (no new ones)", () => {
  assert.ok(popover.includes("/api/checklist-instance-items/${itemId}"));
  assert.ok(popover.includes('"/api/checklist-instances", "POST"'));
  assert.ok(popover.includes("/api/checklist-instance-groups/${group.id}/items"));
});

test("mounted once, right before Comments in the header", () => {
  const mounts = detail.match(/<EstimateChecklistPopover\b/g) ?? [];
  assert.equal(mounts.length, 1);
  const checklistAt = detail.indexOf("<EstimateChecklistPopover");
  const commentsAt = detail.indexOf("<EstimateNotesPopover", checklistAt);
  assert.ok(checklistAt > 0 && commentsAt > checklistAt);
  assert.ok(commentsAt - checklistAt < 300, "Comments follows the checklist directly");
});

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
