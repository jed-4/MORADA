/**
 * Defects in the client portal (DEFECTS-PLAN PR 3): who can see what, the
 * plain stages, Mark done, and what the projection leaves out.
 * Run with:  NODE_ENV=test npx tsx server/__tests__/defects-client.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import {
  clientCanMarkDone,
  clientDefectStage,
  isClientVisibilityForced,
  resolveClientVisible,
} from "@shared/defects";
import {
  CLIENT_PORTAL_PERMISSIONS,
  CLIENT_PORTAL_SECTIONS,
  DEFAULT_CLIENT_PORTAL_GRANTS,
  PORTAL_KEYS,
  translateLegacyClientGrants,
} from "@shared/clientPortalPermissions";
import {
  clientDefectAccessAllowsReport,
  clientDefectAccessAllowsView,
  normaliseClientDefectAccess,
} from "@shared/defectClientView";
import { canClientSeeTab } from "../../client/src/lib/clientSections";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await check("forced visible: reported by the client, or the client is fixing it", () => {
    assert.strictEqual(isClientVisibilityForced({ raisedByClient: true }), true);
    assert.strictEqual(isClientVisibilityForced({ responsible: "client" }), true);
    assert.strictEqual(isClientVisibilityForced({ responsible: "team" }), false);
    assert.strictEqual(isClientVisibilityForced({ assignedContactId: "c1" }), false); // old trade row
    assert.strictEqual(isClientVisibilityForced({}), false);
  });

  await check("resolveClientVisible: forced wins; otherwise the request, else as it was", () => {
    assert.strictEqual(resolveClientVisible(false, { responsible: "client" }, false), true);
    assert.strictEqual(resolveClientVisible(false, { raisedByClient: true }), true);
    assert.strictEqual(resolveClientVisible(false, { responsible: "team" }, true), true);
    assert.strictEqual(resolveClientVisible(true, { responsible: "team" }, false), false);
    assert.strictEqual(resolveClientVisible(true, { responsible: "trade" }), true); // left alone
    // Moving off the client doesn't hide it by itself.
    assert.strictEqual(resolveClientVisible(true, { responsible: "team" }), true);
  });

  await check("plain stages; a trade's rejection never shows", () => {
    assert.strictEqual(clientDefectStage("open"), "logged");
    assert.strictEqual(clientDefectStage("rejected"), "logged");
    assert.strictEqual(clientDefectStage("sent"), "being_fixed");
    assert.strictEqual(clientDefectStage("accepted"), "being_fixed");
    assert.strictEqual(clientDefectStage("fixed"), "fixed");
    assert.strictEqual(clientDefectStage("closed"), "closed");
    assert.strictEqual(clientDefectStage("weird"), "logged");
  });

  await check("Mark done: only the client's own, and only before it's fixed", () => {
    assert.strictEqual(clientCanMarkDone({ stage: "open", responsible: "client" }), true);
    assert.strictEqual(clientCanMarkDone({ stage: "rejected", responsible: "client" }), true);
    assert.strictEqual(clientCanMarkDone({ stage: "fixed", responsible: "client" }), false);
    assert.strictEqual(clientCanMarkDone({ stage: "closed", responsible: "client" }), false);
    assert.strictEqual(clientCanMarkDone({ stage: "open", responsible: "team" }), false);
    assert.strictEqual(clientCanMarkDone({ stage: "open", assignedContactId: "c1" }), false);
  });

  await check("projection: no trade, checker, comments or money; after photos only once fixed", async () => {
    const { toClientDefect } = await import("@shared/defectClientView");
    const base: any = {
      id: "d1", projectId: "p1", number: 7, title: "Door sticks", description: "Ensuite door",
      location: "Ensuite", stage: "sent", dueDate: null, closedAt: null, createdAt: new Date("2026-12-01"),
      raisedByClient: true, responsible: "trade", assignedContactId: "c1", assignedContactName: "Smith Carpentry",
      ownerUserId: "u1", ownerName: "Sam", backchargeCents: 50000, notes: "internal",
      attachments: [
        { url: "/objects/company/co/uploads/a", name: "a.jpg", type: "image/jpeg", kind: "before" },
        { url: "/objects/company/co/uploads/b", name: "b.jpg", type: "image/jpeg", kind: "after" },
        { url: "/objects/company/co/uploads/c.pdf", name: "c.pdf", type: "application/pdf" },
      ],
    };
    const v = toClientDefect(base);
    const json = JSON.stringify(v);
    for (const leak of ["Smith Carpentry", "Sam", "50000", "internal", "c1", "u1"]) {
      assert.ok(!json.includes(leak), `leaked ${leak}`);
    }
    assert.strictEqual(v.ref, "D-007");
    assert.strictEqual(v.stage, "being_fixed");
    assert.strictEqual(v.before.length, 1);
    assert.strictEqual(v.after.length, 0, "after photos hidden while being fixed");
    assert.strictEqual(v.raisedByClient, true);
    assert.strictEqual(v.canMarkDone, false);
    const fixed = toClientDefect({ ...base, stage: "fixed" });
    assert.deepStrictEqual(fixed.after, ["/api/projects/p1/client-defects/d1/photos/1"]);
  });

  await check("portal.defects: in the catalogue, panel, defaults; granted with handover on first boot", () => {
    const row = CLIENT_PORTAL_PERMISSIONS.find((p) => p.key === PORTAL_KEYS.defects);
    assert.deepStrictEqual(row?.actions, ["view", "add", "edit"]);
    assert.ok(CLIENT_PORTAL_SECTIONS.some((s) => s.view.key === PORTAL_KEYS.defects));
    assert.deepStrictEqual(DEFAULT_CLIENT_PORTAL_GRANTS[PORTAL_KEYS.defects], ["view", "add", "edit"]);
    assert.deepStrictEqual(translateLegacyClientGrants({ [PORTAL_KEYS.handover]: ["view"] })[PORTAL_KEYS.defects], ["view", "add", "edit"]);
    assert.ok(!(PORTAL_KEYS.defects in translateLegacyClientGrants({ "projects.schedule": ["view"] })));
  });

  await check("per-job client access: none by default, steps up view → report", () => {
    for (const v of [undefined, null, "", "bogus", "none"]) assert.strictEqual(normaliseClientDefectAccess(v), "none");
    assert.strictEqual(clientDefectAccessAllowsView("none"), false);
    assert.strictEqual(clientDefectAccessAllowsView("view"), true);
    assert.strictEqual(clientDefectAccessAllowsReport("view"), false);
    assert.strictEqual(clientDefectAccessAllowsView("report"), true);
    assert.strictEqual(clientDefectAccessAllowsReport("report"), true);
  });

  await check("Defects tab: hidden on a job with no access, even when the role allows it", () => {
    const all = () => true;
    const only = (k: string) => (key: string) => key === k;
    assert.strictEqual(canClientSeeTab("defects", all, { clientDefectAccess: "none", shareHandoverWithClient: false }), false);
    assert.strictEqual(canClientSeeTab("defects", all, { clientDefectAccess: "view", shareHandoverWithClient: false }), true);
    // Handover shared alone still shows the tab (its own switch).
    assert.strictEqual(canClientSeeTab("defects", all, { clientDefectAccess: "none", shareHandoverWithClient: true }), true);
    // Job on, but the role doesn't allow defects and handover isn't shared.
    assert.strictEqual(canClientSeeTab("defects", only(PORTAL_KEYS.schedule), { clientDefectAccess: "report", shareHandoverWithClient: false }), false);
    // Other tabs ignore the job switch.
    assert.strictEqual(canClientSeeTab("schedule", only(PORTAL_KEYS.schedule), { clientDefectAccess: "none" }), true);
  });

  console.log(`\n${passed} passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
