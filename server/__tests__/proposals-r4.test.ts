/**
 * Proposals r4: closing out, labels, crumbs, and the Client tab's row order.
 *   npx tsx --tsconfig tsconfig.pdfrender.json server/__tests__/proposals-r4.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canRecordDecision, canRevise, shownProposalStatus, statusOnReopen } from "@shared/proposalLifecycle";
import { rowsInPrintedOrder } from "@shared/printedOrder";
import { proposalActions } from "../../client/src/components/proposals/proposalActions";
import { proposalStatusLabel } from "../../client/src/components/proposals/ProposalStatusChip";

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed++; console.log(`  ✓ ${name}`); };
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const past = new Date(Date.now() - 5 * 86400000);
const future = new Date(Date.now() + 5 * 86400000);

check("a decision can be recorded from Ready, Sent, Viewed and Expired only", () => {
  for (const s of ["ready", "sent", "viewed", "expired"]) assert.equal(canRecordDecision({ status: s }), true, s);
  for (const s of ["draft", "accepted", "rejected", "superseded"]) assert.equal(canRecordDecision({ status: s }), false, s);
  assert.equal(canRecordDecision({ status: "sent", isArchived: true }), false);
});

check("an expired Ready proposal can be closed out or revised without being sent", () => {
  const a = proposalActions({ status: "ready", isArchived: false, expiryDate: past } as any);
  assert.ok(a.markApproved && a.markDeclined && a.archive && a.createRevision && a.unlock);
  assert.equal(a.send, false, "one primary action");
  assert.equal(canRevise({ status: "ready", expiryDate: past }), true);
  assert.equal(canRevise({ status: "ready", expiryDate: future }), false);
  assert.equal(canRevise({ status: "ready" }), false);
  assert.equal(canRevise({ status: "draft" }), false);
});

check("no state offers both Send and Revision", () => {
  for (const status of ["draft", "ready", "sent", "viewed", "expired", "accepted", "rejected", "superseded"]) {
    for (const isArchived of [false, true]) for (const expiryDate of [null, past, future]) {
      const a = proposalActions({ status, isArchived, expiryDate } as any);
      assert.ok(!(a.send && a.createRevision), `${status} ${isArchived}`);
    }
  }
});

check("reopen goes back to the state it was open in", () => {
  assert.equal(statusOnReopen({ status: "accepted" }), "ready", "never sent");
  assert.equal(statusOnReopen({ status: "rejected", isArchived: true, sentDate: past }), "sent");
  assert.equal(statusOnReopen({ status: "accepted", sentDate: past, viewCount: 2 }), "viewed");
  assert.equal(statusOnReopen({ status: "draft", isArchived: true }), "draft");
  assert.equal(statusOnReopen({ status: "sent" }), null);
  assert.equal(statusOnReopen({ status: "superseded", isArchived: true }), null);
});

check("badges: Declined stays Declined once filed away, the rest read Archived", () => {
  assert.equal(shownProposalStatus({ status: "rejected", isArchived: true }), "rejected");
  assert.equal(shownProposalStatus({ status: "sent", isArchived: true }), "archived");
  assert.equal(shownProposalStatus({ status: "ready", expiryDate: past }), "expired");
  assert.equal(shownProposalStatus({ status: "accepted", expiryDate: past }), "accepted");
});

check("labels read Approved and Declined, whatever the seeded list says", () => {
  assert.equal(proposalStatusLabel("accepted"), "Approved");
  assert.equal(proposalStatusLabel("accepted", "Accepted"), "Approved");
  assert.equal(proposalStatusLabel("rejected", "Rejected"), "Declined");
  assert.equal(proposalStatusLabel("accepted", "Won"), "Won", "a company's own name is kept");
});

check("crumbs inside a project start at the project", () => {
  assert.doesNotMatch(read("client/src/lib/pageCrumbs.ts"), /All projects/);
});

check("no bright green left in the proposal's buttons", () => {
  const builder = read("client/src/components/proposals/ProposalBuilder.tsx");
  assert.doesNotMatch(builder, /bg-\[#3B8160\] text-white/);
  assert.match(builder, /bg-\[#87749A\][^']*hover:bg-\[#756288\]/);
});

// ── the order of a stored PDF ──
const row = (name: string, inc: number, kind = "Prime Cost") => ({ name, kind, quantity: 1, unitIncCents: inc, unitExCents: null, amountCents: null });
const line = (name: string, inc: string, kind = "Prime Cost") => [name, kind, "1", "item", inc];
const doc = (...lines: string[][]) => [
  "Estimate", "Item", "Qty", "Unit", "Tapware", "Prime Cost", "1",
  "Allowances", "Item", "Qty", "Unit", "Unit (inc)", ...lines.flat(), "Total allowances (inc GST)", "$1.00", "Tiles",
];

check("rows follow the document, and none is lost, added or changed", () => {
  const rows = [row("Tiles", 100), row("Tapware", 200), row("Tapware ensuite", 300)];
  const out = rowsInPrintedOrder(rows, doc(line("Tapware ensuite", "$3.00"), line("Tiles", "$1.00"), line("Tapware", "$2.00")))!;
  assert.deepEqual(out, [rows[2], rows[0], rows[1]]);
});
check("a wrapped, hyphenated name still matches", () => {
  const rows = [row("A", 1), row("Freestanding bath", 2)];
  const out = rowsInPrintedOrder(rows, doc(["Freestand-", "ing bath", "Prime Cost", "1"], line("A", "$0.01")))!;
  assert.deepEqual(out.map((r) => r.name), ["Freestanding bath", "A"]);
});
check("two lines with one name are told apart by their figures", () => {
  const rows = [row("Tiles", 11000), row("Tiles", 22000)];
  const out = rowsInPrintedOrder(rows, doc(line("Tiles", "$220.00"), line("Tiles", "$110.00")))!;
  assert.deepEqual(out.map((r) => r.unitIncCents), [22000, 11000]);
});
check("a note opening with another row's name is not that row", () => {
  const rows = [row("Tiles", 1), row("Bath", 2), row("Sink", 3)];
  const out = rowsInPrintedOrder(rows, doc(line("Bath", "$0.02"), ["Tiles by others"], line("Sink", "$0.03"), line("Tiles", "$0.01")))!;
  assert.deepEqual(out.map((r) => r.name), ["Bath", "Sink", "Tiles"]);
});
check("a row added since stays after the row it follows", () => {
  const rows = [row("A1", 1), row("New", 9), row("B1", 2)];
  const out = rowsInPrintedOrder(rows, doc(line("B1", "$0.02"), line("A1", "$0.01")))!;
  assert.deepEqual(out.map((r) => r.name), ["B1", "A1", "New"]);
});
check("a document with no readable schedule changes nothing", () => {
  assert.equal(rowsInPrintedOrder([row("A", 1)], ["Scope", "Nothing here"]), null);
  assert.equal(rowsInPrintedOrder([row("A", 1), row("B", 1), row("C", 1)], doc(line("Z", "$1.00"))), null);
});
console.log(`proposals r4: ${passed} passed`);
