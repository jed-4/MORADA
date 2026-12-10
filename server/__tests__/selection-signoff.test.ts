/**
 * Run with:  NODE_ENV=test npx tsx server/__tests__/selection-signoff.test.ts
 */
import assert from "node:assert";
import {
  afterOptionEdit, changeRequestRefusal, clientSign, declinedChangeReason, isVisibleToClient, materialChanges, openSelection,
  returnToDraft, setProcurement, clientStatusOf, procurementOf, signOnBehalf, teamSign, undoApproval, type SignoffState,
} from "@shared/selectionSignoff";
import { applyOptionVisibility, applySelectionVisibility, applySelectionVisibilityToOne } from "../selectionVisibility";

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}
const st = (status: string, clientOptionId: string | null = null, teamOptionId: string | null = null, procurementStatus = "not_ordered"): SignoffState =>
  ({ status, procurementStatus, clientOptionId, teamOptionId });
const next = (r: any): SignoffState => { assert.ok(r.ok, r.error); return r.next; };
const refused = (r: any, code: number) => { assert.equal(r.ok, false); assert.equal(r.code, code); };

check("drafts and unknown statuses are hidden from the client", () => {
  assert.equal(isVisibleToClient(st("draft")), false);
  assert.equal(isVisibleToClient({}), false);
  assert.equal(isVisibleToClient(null), false);
  for (const s of ["open", "pending_client", "pending_builder", "approved", "ordered", "received"]) {
    assert.equal(isVisibleToClient(st(s)), true);
  }
});
check("ordering needs approval, and holds the approval until it's put back", () => {
  assert.equal((setProcurement(st("open"), "ordered") as any).code, 409);
  assert.equal((setProcurement(st("pending_client", null, "a"), "installed") as any).code, 409);
  assert.equal((setProcurement(st("approved", "a", "a"), "lost") as any).code, 400);
  assert.deepEqual(setProcurement(st("approved", "a", "a"), "installed"), { ok: true, to: "installed" });
  for (const p of ["ordered", "on_site", "installed"]) {
    refused(undoApproval(st("approved", "a", "a", p), "x"), 409);
    assert.equal(changeRequestRefusal(st("approved", "a", "a", p), "x")?.code, 409);
  }
  assert.ok(undoApproval(st("approved", "a", "a"), "x").ok);
});
check("a change request blocks ordering, not putting it back", () => {
  const asked = { ...st("approved", "a", "a"), changeRequestedAt: new Date() };
  assert.equal((setProcurement(asked, "ordered") as any).code, 409);
  assert.equal(setProcurement({ ...asked, procurementStatus: "ordered" }, "not_ordered").ok, true);
});
check("older rows still read as ordered", () => {
  assert.equal(procurementOf({ status: "received" }), "on_site");
  assert.equal(procurementOf({ status: "ordered", procurementStatus: "not_ordered" }), "ordered");
});
check("a client is told only that it's too late, never where the order is", () => {
  for (const p of ["ordered", "on_site", "installed"]) assert.equal(clientStatusOf(st("approved", "a", "a", p)), "ordered");
  assert.equal(clientStatusOf(st("approved", "a", "a")), "approved");
  assert.equal(clientStatusOf(st("open")), "open");
  const out = applySelectionVisibilityToOne({
    id: "s", projectId: "p", name: "Tiles", ...st("approved", "a", "a", "installed"), purchaseOrderId: "po",
    orderedAt: new Date(), receivedAt: new Date(), installedAt: new Date(), options: [],
  } as any, { isClient: true, canSeePending: true, canSeePricing: false });
  assert.equal(out.status, "ordered");
  for (const f of ["procurementStatus", "purchaseOrderId", "orderedAt", "receivedAt", "installedAt"]) assert.equal(f in out, false, f);
});
check("a client can't sign a draft, and isn't told it exists", () => refused(clientSign(st("draft"), "a"), 404));
check("client first, then team on the same option, approves", () => {
  const one = next(clientSign(st("open"), "a"));
  assert.deepEqual(one, st("pending_builder", "a"));
  assert.deepEqual(next(teamSign(one, "a")), st("approved", "a", "a"));
});
check("team first, then client on the same option, approves", () => {
  const one = next(teamSign(st("open"), "a"));
  assert.deepEqual(one, st("pending_client", null, "a"));
  assert.deepEqual(next(clientSign(one, "a")), st("approved", "a", "a"));
});
check("one side alone never approves", () => {
  assert.equal((clientSign(st("open"), "a") as any).approved, false);
  assert.equal((teamSign(st("open"), "a") as any).approved, false);
});
check("client picking a different option goes back to the builder", () =>
  assert.deepEqual(next(clientSign(st("pending_client", null, "a"), "b")), st("pending_builder", "b")));
check("team picking a different option goes back to the client", () =>
  assert.deepEqual(next(teamSign(st("pending_builder", "a"), "b")), st("pending_client", null, "b")));
check("a client can't move their own sign-off", () => refused(clientSign(st("pending_builder", "a"), "b"), 409));
check("nothing can be signed once finalised", () => {
  for (const s of ["approved", "ordered", "received", "completed"]) {
    refused(clientSign(st(s, "a", "a"), "b"), 409);
    refused(teamSign(st(s, "a", "a"), "b"), 409);
    refused(signOnBehalf(st(s, "a", "a"), "b", "phone"), 409);
  }
});
check("on behalf needs a note", () => {
  refused(signOnBehalf(st("open"), "a", "  "), 400);
  assert.deepEqual(next(signOnBehalf(st("open"), "a", "By phone")), st("approved", "a", "a"));
});
check("undo clears both sign-offs, needs a reason, and never touches an order", () => {
  assert.deepEqual(next(undoApproval(st("approved", "a", "a"), "Discontinued")), st("open"));
  refused(undoApproval(st("approved", "a", "a"), ""), 400);
  refused(undoApproval(st("ordered", "a", "a"), "x"), 409);
  refused(undoApproval(st("received", "a", "a"), "x"), 409);
  refused(undoApproval(st("open"), "x"), 409);
});
check("draft round trip only before a sign-off", () => {
  assert.deepEqual(next(openSelection(st("draft"))), st("open"));
  assert.deepEqual(next(returnToDraft(st("open"))), st("draft"));
  refused(returnToDraft(st("pending_builder", "a")), 409);
  refused(openSelection(st("open")), 409);
});
check("material edits void the client's sign-off; cost-only edits don't", () => {
  const o = { name: "Tile", quantity: 1, specifications: { a: 1, b: 2 }, unitCost: 100 };
  const same = { before: 500, after: 500 };
  assert.deepEqual(materialChanges(o, { ...o, unitCost: 900, specifications: { b: 2, a: 1 } }, same), []);
  assert.deepEqual(materialChanges({ ...o, sku: null }, { ...o, sku: "" }, same), []);
  const price = materialChanges(o, o, { before: 500, after: 600 });
  assert.deepEqual(price, [{ field: "clientPrice", from: 500, to: 600 }]);
  assert.deepEqual(afterOptionEdit(st("pending_builder", "a"), "a", price)?.next, st("pending_client"));
  assert.equal(afterOptionEdit(st("pending_builder", "a"), "b", price), null);
  assert.equal(afterOptionEdit(st("approved", "a", "a"), "a", price), null);
});
check("re-signing after an edit still needs the team", () => {
  const edited = st("pending_client");
  assert.deepEqual(next(clientSign(edited, "a")), st("pending_builder", "a"));
});

check("a half-signed selection can be reopened by the team", () =>
  assert.deepEqual(next(undoApproval(st("pending_builder", "a"), "Client changed their mind")), st("open")));
check("a change request needs an approval, a reason, and nothing ordered or already asked", () => {
  assert.equal(changeRequestRefusal(st("draft"), "x")?.code, 404);
  assert.equal(changeRequestRefusal(st("open"), "x")?.code, 409);
  assert.equal(changeRequestRefusal(st("pending_builder", "a"), " ")?.code, 400);
  assert.equal(changeRequestRefusal(st("ordered", "a", "a"), "x")?.code, 409);
  assert.equal(changeRequestRefusal({ ...st("approved", "a", "a"), changeRequestedAt: new Date() }, "x")?.code, 409);
  assert.equal(changeRequestRefusal(st("pending_builder", "a"), "Too dark"), null);
  assert.equal(changeRequestRefusal(st("approved", null, "a"), "Too dark"), null);
});

check("a decline reason stays with the client until something newer happens", () => {
  const asked = { type: "change_requested", note: "Too dark" };
  const declined = { type: "change_request_declined", note: "Lead time" };
  const held = st("pending_builder", "a");
  assert.equal(declinedChangeReason(held, [asked, declined]), "Lead time");
  assert.equal(declinedChangeReason(st("approved", "a", "a"), [asked, declined, { type: "team_approved" }, { type: "procurement_changed" }]), "Lead time");
  assert.equal(declinedChangeReason(st("approved", null, "a"), [asked, declined]), "Lead time");
  assert.equal(declinedChangeReason({ ...held, changeRequestedAt: new Date() }, [asked, declined, asked]), null);
  assert.equal(declinedChangeReason(st("pending_client", null, "b"), [asked, declined, { type: "team_approved" }]), null);
  assert.equal(declinedChangeReason(st("approved", "b", "b"), [asked, declined, { type: "team_approved" }, { type: "client_approved" }]), null);
  assert.equal(declinedChangeReason(held, []), null);
});

const client = { isClient: true, canSeePending: true, canSeePricing: true };
const team = { isClient: false, canSeePending: true, canSeePricing: true };
const row = (status: string, over: any = {}) => ({
  id: "s", status, options: [
    { id: "a", selectionId: "s", name: "A", visibleToClient: true, isSelectedByClient: true },
    { id: "b", selectionId: "s", name: "B", visibleToClient: true, isSelectedByClient: false },
  ], ...over,
});
check("a client is never sent a draft, by any read shape; the team is", () => {
  assert.deepEqual(applySelectionVisibility([row("draft"), row("open")], client).map((s: any) => s.status), ["open"]);
  assert.equal(applySelectionVisibilityToOne(row("draft"), client), null);
  assert.deepEqual(applyOptionVisibility(row("draft").options, row("draft"), client), []);
  assert.equal(applySelectionVisibility([row("draft")], team).length, 1);
});
check("the team's pick isn't shown to the client as their own", () => {
  const seen = applySelectionVisibilityToOne(row("pending_client", { teamSignedOptionId: "a" }), client).options[0];
  assert.equal(seen.isSelectedByClient, false);
  assert.equal(seen.builderApproved, true);
  const own = applySelectionVisibilityToOne(row("pending_builder", { clientSignedOptionId: "a" }), client).options[0];
  assert.equal(own.isSelectedByClient, true);
});

console.log(`\n${passed} passed`);
