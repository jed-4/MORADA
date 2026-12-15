/**
 * Header actions (§4.1): linked proposal, send state, save status. Run with:
 *   npx tsx client/src/components/estimates/__tests__/header-actions.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pickLinkedProposal, proposalHref, proposalLabel, saveStatus, totalMismatch } from "../headerActionsModel";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const props = [
  { id: "p1", name: "Main build", proposalNumber: "P-001", estimateId: "revA", status: "sent", version: 1, updatedAt: "2026-12-01" },
  { id: "p2", name: "Main build", proposalNumber: "P-001", estimateId: "revB", status: "draft", version: 2, updatedAt: "2026-12-10" },
  { id: "p3", name: "Old", estimateId: "revB", status: "superseded", version: 3, updatedAt: "2026-12-12" },
  { id: "p4", name: "Other job", estimateId: "zzz", status: "draft", version: 1 },
];

test("this revision's proposal wins; superseded ones don't count", () => {
  assert.equal(pickLinkedProposal(props, "revB", ["revA", "revB"])?.id, "p2");
});

test("falls back to a proposal from another revision of the same estimate", () => {
  assert.equal(pickLinkedProposal(props, "revC", ["revA", "revB", "revC"])?.id, "p2");
  assert.equal(pickLinkedProposal(props, "revA", ["revA"])?.id, "p1");
});

test("none for an estimate nothing quotes", () => {
  assert.equal(pickLinkedProposal(props, "nope", ["nope"]), null);
  assert.equal(pickLinkedProposal(undefined, "revA"), null);
});

test("newest version, then newest edit", () => {
  const list = [
    { id: "a", estimateId: "e", version: 1, updatedAt: "2026-12-14" },
    { id: "b", estimateId: "e", version: 2, updatedAt: "2026-12-01" },
    { id: "c", estimateId: "e", version: 2, updatedAt: "2026-12-05" },
  ];
  assert.equal(pickLinkedProposal(list, "e")?.id, "c");
});

test("estimates are never sent (round 3 §2): no Send button, dialog or send link", () => {
  const root = process.cwd();
  const header = readFileSync(join(root, "client/src/components/estimates/EstimateHeaderActions.tsx"), "utf8");
  const detail = readFileSync(join(root, "client/src/pages/EstimateDetail.tsx"), "utf8");
  const phone = readFileSync(join(root, "client/src/components/estimates/EstimatePhoneView.tsx"), "utf8");
  for (const src of [header, detail, phone]) {
    assert.doesNotMatch(src, /button-send-to-client|dialog-send-confirm|Send to client|send=1|send: true/);
  }
  // Round 5 §1: Export PDF is the first item in ⋮.
  assert.match(detail, /data-testid="button-export-pdf"/);
});

test("labels and the Export PDF link", () => {
  assert.equal(proposalLabel(props[1]), "Main build #P-001 · Rev B");
  assert.equal(proposalLabel({ id: "x" }), "Proposal");
  assert.equal(proposalHref("proj", props[1]), "/projects/proj/proposals/p2");
});

test("save status", () => {
  assert.equal(saveStatus(0, null), "idle");
  assert.equal(saveStatus(2, "error"), "saving");
  assert.equal(saveStatus(0, "success"), "saved");
  assert.equal(saveStatus(0, "error"), "error");
});

test("proposal total vs estimate: flag a gap, allow 1c rounding", () => {
  assert.deepEqual(totalMismatch({ id: "x", totalAmount: 332173 }, 5473978), { proposalCents: 332173, estimateCents: 5473978 });
  assert.equal(totalMismatch({ id: "x", totalAmount: 5473979 }, 5473978), null);
  assert.equal(totalMismatch({ id: "x", totalAmount: null }, 5473978), null);
  assert.equal(totalMismatch(null, 5473978), null);
  assert.equal(totalMismatch({ id: "x", totalAmount: 100 }, null), null);
});

console.log(`header actions: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
