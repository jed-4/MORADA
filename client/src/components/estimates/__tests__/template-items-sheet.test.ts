/**
 * Round 9 · the estimate items template draws the live Pricing sheet. Run with:
 *   npx tsx client/src/components/estimates/__tests__/template-items-sheet.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TEMPLATE_ITEMS_DEFAULT_COLUMNS,
  groupsWithMatches,
  normaliseTemplateItems,
  templateCounts,
  templateEstimateLines,
  templateGroupTotals,
  templateGroups,
  templateLineFromAddRow,
  templateLineToEstimateItem,
  templateLineToPanelLine,
  templateMoney,
  type TemplateItem,
} from "../TemplateItemsModel";
import { TemplateItemsSaveQueue, templateSaveQueue } from "../TemplateItemsSaveQueue";
import { toTemplatePatch } from "../TemplateEstimateGrid";

let passed = 0;
let failed = 0;
const pending: Promise<void>[] = [];
const test = (name: string, fn: () => void | Promise<void>) => {
  const run = async () => {
    try { await fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
  };
  pending.push(run());
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
/** Source without comments, so a rule written in a comment can't satisfy a check. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const PAGE = "client/src/pages/EstimateTemplateDetail.tsx";
const GRID = "client/src/components/estimates/TemplateEstimateGrid.tsx";
const QUEUE = "client/src/components/estimates/TemplateItemsSaveQueue.ts";
const page = code(PAGE);
const grid = code(GRID);
const queueSrc = code(QUEUE);
const both = page + grid;

// ── Sample blob: two groups (one nested), an assembly with components ───────
const sample: TemplateItem[] = [
  { id: "g1", name: "Kitchen", isGroup: true, sortOrder: 0, costCodeId: "cc1", costCodeTitle: "01 - Prelim" },
  { id: "g2", name: "Joinery", isGroup: true, sortOrder: 1, parentGroupName: "Kitchen" },
  { id: "l1", name: "Benchtop", groupName: "Kitchen", isGroup: false, sortOrder: 2, quantity: 2, unit: "lm", unitPrice: 45050, markup: 10, wastagePercent: 5, allowance: "None", type: "Material", costCodeId: "cc1", costCodeTitle: "01 - Prelim", description: "<p>Stone</p>", proposalVisible: true, shownAs: "price", priceListItemId: "pl1" },
  { id: "l2", name: "Cabinets", groupName: "Joinery", isGroup: false, sortOrder: 3, quantity: 1, unit: "ea", unitPrice: 1234567, markup: 15, wastagePercent: 0, allowance: "Prime Cost", type: "Subcontractor", proposalVisible: false, shownAs: "included", quantityFormula: "{Base cabinets} * 1" },
  { id: "a1", name: "Tiling assembly", groupName: "Joinery", isGroup: false, sortOrder: 4, quantity: 10, unitPrice: 0, markup: 0, wastagePercent: 0, allowance: "None", type: "Material", assemblyId: "asm1", assemblyVersion: 3 } as TemplateItem,
  { id: "a1c1", name: "Tiles", groupName: "Joinery", isGroup: false, sortOrder: 5, quantity: 11, unit: "m2", unitPrice: 3990, markup: 20, wastagePercent: 10, allowance: "None", type: "Material", parentItemId: "a1", assemblyComponentId: "c1", assemblyQtyMode: "factor", assemblyQtyFactor: 1.1 } as TemplateItem,
  { id: "u1", name: "Site clean", isGroup: false, sortOrder: 6, quantity: 3, unit: "hr", unitPrice: 8500, markup: 0, wastagePercent: 0, allowance: "Provisional Sum", type: "Labour" },
];

/** The totals the template page showed before this round (its own formula). */
const oldLine = (i: TemplateItem) => {
  const uc = (i.unitPrice ?? 0) / 100;
  const cost = uc * (i.quantity ?? 0) * (1 + (i.wastagePercent ?? 0) / 100);
  return { cost, amount: cost * (1 + (i.markup ?? 0) / 100) };
};
const oldTotals = (items: TemplateItem[]) => items.filter((i) => !i.isGroup).reduce(
  (acc, i) => ({ cost: acc.cost + oldLine(i).cost, amount: acc.amount + oldLine(i).amount }),
  { cost: 0, amount: 0 },
);

// ── 1. The page draws the live sheet's own parts ─────────────────────────────
test("the template grid uses the shared floating group card, not a copy", () => {
  assert.match(grid, /import \{ EstimateGroupCard \} from "@\/components\/estimates\/EstimateGroupCard"/);
  assert.match(grid, /<EstimateGroupCard[\s\S]{0,80}floating/);
  assert.ok(grid.includes("floatingGridLayout(columns)"));
  assert.match(grid, /<EstimateGridHeader\s+variant="floating"/);
  assert.ok(grid.includes('className="space-y-2 py-2 estimate-floating"'));
  assert.ok(grid.includes("bg-[#F9F6F1] dark:bg-[#1C1A19]"));
  // A template has no group status / group proposal switch.
  assert.ok(grid.includes("hideGroupStatus") && grid.includes("hideGroupProposalEye"));
});
test('"+ Add line" is the live AddLineRow, resting', () => {
  assert.match(grid, /renderAddLineRow=\{[\s\S]{0,120}<AddLineRow\b[\s\S]{0,900}?\n\s*resting\n\s*\/>/);
  assert.match(grid, /<AddLineRow\b[\s\S]{0,300}?\n\s*fluid\n/);
});
test("the selected line opens the live side panel (EstimateLinePanel)", () => {
  assert.match(grid, /import \{ EstimateLinePanel \} from "@\/components\/estimates\/EstimateLinePanel"/);
  assert.match(grid, /<EstimateLinePanel[\s\S]{0,200}line=\{templateLineToPanelLine\(panelRow\)/);
  assert.match(grid, /openLinePanel,/);
  // Fields a template has nowhere to keep are left out, not shown dead.
  assert.match(grid, /omitFields=\{\["supplier", "links", "notes", "status"/);
});
test("the dark summary bar is the live one, fed by the shared money helpers", () => {
  assert.match(grid, /<EstimateSummaryBar money=\{money\} \/>/);
  assert.ok(grid.includes("templateMoney(allLines)"));
  assert.ok(grid.includes("templateGroupTotals(allLines, groups)"));
});
test("the allowance chip shows: the Allow. column is on by default", () => {
  const allow = TEMPLATE_ITEMS_DEFAULT_COLUMNS.find((c) => c.id === "allowance");
  assert.ok(allow?.visible, "Allow. visible");
  for (const id of ["status", "notes", "redistributedMargin", "outline"]) {
    assert.ok(!TEMPLATE_ITEMS_DEFAULT_COLUMNS.some((c) => c.id === id), `${id} not offered on a template`);
  }
  assert.deepEqual(
    TEMPLATE_ITEMS_DEFAULT_COLUMNS.filter((c) => c.visible).map((c) => c.id),
    ["item", "quantity", "unitType", "unitCostExTax", "wastage", "markup", "allowance", "clientPriceExTax"],
  );
});
test("header: name + TemplateBadge + templateMetaLine; PageToolbar; breadcrumb names the template", () => {
  assert.match(page, /<TemplateBadge \/>/);
  assert.match(page, /templateMetaLine\(\{\s*kind: "Estimate items template",\s*counts: \[\[groupCount, "group"\], \[lineCount, "line"\]\],\s*updatedAt: template\.updatedAt,\s*createdAt: template\.createdAt,?\s*\}\)/);
  // No "by …": estimate_templates records the creator, not the last editor.
  assert.ok(!/updatedBy:/.test(page));
  assert.match(page, /<PageToolbar/);
  assert.match(page, /usePageTitle\(template\?\.name/);
  assert.match(page, /placeholder="Search items…"/);
});
test("Properties and Export sit in the shared TemplateMoreMenu", () => {
  assert.match(page, /<TemplateMoreMenu\s+onProperties=\{handleOpenSettings\}\s+onExport=\{\(\) => \{ void handleExportXLSX\(\); \}\}\s+testIdPrefix="items-template"/);
  // Items templates have no item specification and no not-required concept.
  assert.ok(!/onItemSpecification=|onToggleHideNotRequired=/.test(page));
});
test("no estimate-only chrome on the template: Next category, TO DO, Saved, lock, comments, approve, send", () => {
  for (const banned of ["Next category", "TO DO", '"Saved"', ">Saved<", "Saved ✓", "EstimateLockToggle", "Lock estimate", "Comments", "Approve", "Send to client", "EstimateStatusPill", "StatusFilter"]) {
    assert.ok(!both.includes(banned), `template editor must not show "${banned}"`);
  }
  // No Scope / Client tabs.
  assert.ok(!/PageTabs|EstimateScopeView|EstimateClientView/.test(both));
});
test("phone: a read-only list, no sideways scroll", () => {
  assert.match(page, /isMobile \? \(\s*<TemplateItemsPhoneList/);
  const phone = code("client/src/components/estimates/TemplateItemsPhoneList.tsx");
  assert.ok(phone.includes("overflow-x-hidden"));
  assert.ok(!/onChange|onClick|apiRequest|commit/.test(phone), "phone list is read-only");
});

// ── 2. Saving ────────────────────────────────────────────────────────────────
test("one write path: the page's own writes build from the newest lines", () => {
  assert.match(page, /const commitItems = useCallback\(\s*\(build: \(current: TemplateItem\[\]\) => TemplateItem\[\]\) =>\s*saveItems\(normaliseTemplateSubLines\(build\(latestItems\(\)\)\)\)/);
  assert.match(page, /confirmDeleteItem = \(\) => \{[\s\S]{0,200}commitItems\(\(current\) => current\.filter/);
  assert.match(page, /handleAddItem = [\s\S]{0,120}commitItems\(\(current\) =>/);
  assert.match(page, /<TemplateEstimateGrid[\s\S]{0,80}commit=\{commitItems\}/);
  // The old render-time builders are gone.
  assert.ok(!/items\.map\(\(i\) => \(i\.id === itemId/.test(page));
  assert.ok(!/saveItems\(items\.filter/.test(page));
  assert.ok(!grid.includes("latestItems.current"));
});
test("a failed save keeps the edits, toasts destructive, and the toolbar says Not saved · Retry", () => {
  assert.ok(!/pendingBlob\.current = null/.test(page), "never drops the pending blob");
  assert.match(page, /onRetrying:[\s\S]{0,120}title: "Couldn't save — your changes are kept; retrying",\s*variant: "destructive"/);
  assert.match(page, /onGaveUp:[\s\S]{0,200}variant: "destructive",\s*action:[\s\S]{0,120}<ToastAction[\s\S]{0,80}q\.retry\(\)/);
  assert.ok(page.includes("Not saved · Retry"));
  assert.match(page, /saveStatus === "failed"/);
  // The server's lines never come back over a queued edit.
  assert.ok(!/invalidateQueries\(\{ queryKey: templateKey/.test(page));
});
test("closing the tab with unsaved edits warns (beforeunload), and the queue outlives the page", () => {
  assert.match(queueSrc, /addEventListener\("beforeunload"/);
  assert.match(queueSrc, /removeEventListener\("beforeunload"/);
  assert.match(page, /templateSaveQueue<TemplateItem\[\]>\(`estimate-template:\$\{templateId\}`/);
});
test("properties save on blur, not per keystroke", () => {
  assert.match(page, /onBlur=\{\(e\) => commitName\(e\.target\.value\)\}/);
  assert.match(page, /onBlur=\{\(e\) => commitDescription\(e\.target\.value\)\}/);
  assert.ok(!/onChange=\{\(e\) => \{?[^}]*updateMutation/.test(page));
});

const deferred = () => {
  let resolve!: (v?: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

test("queue: only the latest blob is sent after the one in flight", async () => {
  const sent: string[] = [];
  const gates: Array<ReturnType<typeof deferred>> = [];
  const q = new TemplateItemsSaveQueue<string>({
    send: (b) => { sent.push(b); const d = deferred(); gates.push(d); return d.promise; },
    wait: async () => {},
    unloadTarget: null,
  });
  const p1 = q.push("a");
  q.push("b");
  const p3 = q.push("c");
  assert.deepEqual(sent, ["a"]);
  gates[0].resolve();
  await tick();
  assert.deepEqual(sent, ["a", "c"], "b is skipped: c is the complete state");
  gates[1].resolve();
  assert.equal(await p1, true);
  assert.equal(await p3, true);
  assert.equal(q.getStatus(), "idle");
  assert.equal(q.hasUnsaved(), false);
});

test("queue: a failure keeps the newest blob, retries once, then waits as failed", async () => {
  const sent: string[] = [];
  const gates: Array<ReturnType<typeof deferred>> = [];
  let retrying = 0;
  let gaveUp = 0;
  const q = new TemplateItemsSaveQueue<string>({
    send: (b) => { sent.push(b); const d = deferred(); gates.push(d); return d.promise; },
    onRetrying: () => { retrying++; },
    onGaveUp: () => { gaveUp++; },
    wait: async () => {},
    unloadTarget: null,
  });
  const done = q.push("v1");
  // An edit made WHILE v1 is in flight.
  q.push("v2");
  gates[0].reject(new Error("500"));
  await tick();
  assert.equal(retrying, 1);
  // The retry sends the NEWEST blob (v2) — the edit made in flight survives.
  assert.deepEqual(sent, ["v1", "v2"]);
  gates[1].reject(new Error("500"));
  await tick();
  assert.equal(gaveUp, 1);
  assert.equal(q.getStatus(), "failed");
  assert.equal(q.peekPending(), "v2", "kept, not thrown away");
  assert.equal(q.hasUnsaved(), true);
  assert.equal(await done, false, "never reported as saved");
  // Retry: the kept blob goes, and only now is it saved.
  const again = q.retry();
  assert.deepEqual(sent, ["v1", "v2", "v2"]);
  gates[2].resolve();
  assert.equal(await again, true);
  assert.equal(q.getStatus(), "idle");
  assert.equal(q.peekPending(), null);
});

test("queue: a failed blob with no newer edit is put back, not dropped", async () => {
  let n = 0;
  const q = new TemplateItemsSaveQueue<string>({
    send: async () => { n++; throw new Error("offline"); },
    wait: async () => {},
    unloadTarget: null,
  });
  assert.equal(await q.push("only"), false);
  assert.equal(n, 2, "one automatic retry");
  assert.equal(q.peekPending(), "only");
});

test("queue: the beforeunload guard is on exactly while something is unsaved", async () => {
  const events: string[] = [];
  let handler: any = null;
  const target = {
    addEventListener: (t: string, h: any) => { events.push(`+${t}`); handler = h; },
    removeEventListener: (t: string) => { events.push(`-${t}`); },
  };
  const gate = deferred();
  let fail = true;
  const q = new TemplateItemsSaveQueue<string>({
    send: () => (fail ? Promise.reject(new Error("x")) : gate.promise),
    wait: async () => {},
    unloadTarget: target,
  });
  await q.push("x");
  assert.deepEqual(events, ["+beforeunload"], "still guarded after giving up");
  const e = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true; } };
  handler(e);
  assert.equal(e.prevented, true);
  fail = false;
  const r = q.retry();
  gate.resolve();
  assert.equal(await r, true);
  assert.deepEqual(events, ["+beforeunload", "-beforeunload"]);
});

test("queue registry: one queue per template for the life of the tab", () => {
  const make = () => ({ send: async () => {}, unloadTarget: null });
  const a = templateSaveQueue("estimate-template:t-1", make);
  const b = templateSaveQueue("estimate-template:t-1", make);
  const c = templateSaveQueue("estimate-template:t-2", make);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

// ── 3. Adapters ──────────────────────────────────────────────────────────────
test("line ⇄ estimate item round trip loses no field (money crosses cents ⇄ dollars once)", () => {
  for (const t of sample.filter((i) => !i.isGroup)) {
    const e = templateLineToEstimateItem(t) as any;
    assert.equal(e.unitCostExTax, (t.unitPrice ?? 0) / 100);
    // Everything the shared cells / panel can write, written back.
    const data: Record<string, any> = {
      name: e.name, description: e.description, costCode: e.costCode, unitType: e.unitType,
      unitCostExTax: e.unitCostExTax, markupPercent: e.markupPercent, allowance: e.allowance,
      wastagePercent: e.wastagePercent, type: e.type, priceListItemId: e.priceListItemId,
      proposalVisible: e.proposalVisible, shownAs: e.shownAs,
      quantity: e.quantity,
    };
    if (e.quantityFormula) data.quantityFormula = e.quantityFormula;
    const costCodes = [{ id: "cc1", code: "01", title: "Prelim" }] as any;
    const back = { ...t, ...toTemplatePatch(data, costCodes) };
    const norm = (x: any) => JSON.parse(JSON.stringify({
      ...x,
      description: x.description || undefined,
      unit: x.unit || undefined,
      costCodeId: x.costCodeId || undefined,
      costCodeTitle: x.costCodeId ? x.costCodeTitle : undefined,
      priceListItemId: x.priceListItemId ?? null,
      quantityFormula: x.quantityFormula ?? null,
      proposalVisible: x.proposalVisible ?? true,
      shownAs: x.shownAs || "price",
    }));
    assert.deepEqual(norm(back), norm(t), `round trip of ${t.id}`);
  }
});
test("panel line: Ungrouped is null; everything else is the grid's line", () => {
  const u = templateLineToPanelLine(sample.find((i) => i.id === "u1")!);
  assert.equal(u.groupId, null);
  const l = templateLineToPanelLine(sample.find((i) => i.id === "l1")!);
  assert.equal(l.groupId, "Kitchen");
  assert.equal(l.unitCostExTax, 450.5);
  assert.equal(l.allowance, "None");
});
test("groups: names are ids, parents and defaults survive", () => {
  const gs = templateGroups(sample) as any[];
  assert.deepEqual(gs.map((g) => [g.id, g.parentGroupId, g.name]), [
    ["Kitchen", null, "Kitchen"],
    ["Joinery", "Kitchen", "Joinery"],
    ["ungrouped", null, "General"],
  ]);
  assert.equal(gs[0].defaultCostCode, "cc1");
});
test('"+ Add line": the typed rate (dollars) lands as cents, on the group\'s default code', () => {
  const line = templateLineFromAddRow(sample, "Kitchen", { name: "Splashback", quantity: 3, unit: "m2", unitCostExTax: 123.45 }, [] as any);
  assert.equal(line.unitPrice, 12345);
  assert.equal(line.groupName, "Kitchen");
  assert.equal(line.costCodeId, "cc1");
  assert.equal(line.quantity, 3);
  assert.equal(line.unit, "m2");
  assert.equal(line.isGroup, false);
  const picked = templateLineFromAddRow(sample, "ungrouped", { name: "Tap", quantity: 1, unit: "", unitCostExTax: 0.1 + 0.2, priceListItemId: "pl9" }, [] as any);
  assert.equal(picked.unitPrice, 30);
  assert.equal(picked.groupName, undefined);
  assert.equal(picked.priceListItemId, "pl9");
});
test("normalise: older blobs get ids and defaults, and nothing else changes", () => {
  const rows = normaliseTemplateItems([{ name: "x", isGroup: false } as any, { id: "k", name: "y", isGroup: false, sortOrder: 9, type: "Labour", allowance: "Prime Cost" } as any]);
  assert.ok(rows[0].id.startsWith("fallback-"));
  assert.equal(rows[0].allowance, "None");
  assert.equal(rows[0].type, "Material");
  assert.equal(rows[1].type, "Labour");
  assert.equal(rows[1].sortOrder, 9);
  assert.deepEqual(normaliseTemplateItems(null), []);
});

// ── 4. Totals equal what the template showed before ──────────────────────────
// Lines whose money lands on whole cents: the old float sum and the shared
// per-line-rounded sum must agree exactly.
const wholeCents: TemplateItem[] = [
  { id: "g", name: "Slab", isGroup: true, sortOrder: 0 },
  { id: "w1", name: "Concrete", groupName: "Slab", isGroup: false, sortOrder: 1, quantity: 12, unitPrice: 25000, markup: 10, wastagePercent: 5 },
  { id: "w2", name: "Mesh", groupName: "Slab", isGroup: false, sortOrder: 2, quantity: 4, unitPrice: 8800, markup: 25, wastagePercent: 0 },
  { id: "w3", name: "Pump", isGroup: false, sortOrder: 3, quantity: 1, unitPrice: 120000, markup: 0, wastagePercent: 0, allowance: "Provisional Sum" },
  { id: "w4", name: "Assembly", groupName: "Slab", isGroup: false, sortOrder: 4, quantity: 2, unitPrice: 0, assemblyId: "x" } as TemplateItem,
  { id: "w4c", name: "Bar chairs", groupName: "Slab", isGroup: false, sortOrder: 5, quantity: 50, unitPrice: 120, markup: 50, wastagePercent: 0, parentItemId: "w4" } as TemplateItem,
];
test("summary bar figures equal the old template totals for a sample blob", () => {
  const money = templateMoney(templateEstimateLines(wholeCents));
  const old = oldTotals(wholeCents);
  assert.equal(money.costCents, Math.round(old.cost * 100), "builder cost (the old footer's Builder cost)");
  assert.equal(money.exGstCents, Math.round(old.amount * 100), "client ex GST (the old footer's Client ex GST)");
  assert.equal(money.builderMarginCents, 0, "a template has no builder margin");
  assert.equal(money.gstCents, Math.round(money.exGstCents * 0.1));
  assert.equal(money.totalCents, money.exGstCents + money.gstCents);
});
test("fractional-cent lines: the bar rounds per line, as the estimate does (within 1c a line of the old float sum)", () => {
  // The old footer summed unrounded floats; shared/pricing.ts rounds each
  // line to the cent first — what the estimate made from this template shows.
  const money = templateMoney(templateEstimateLines(sample));
  const old = oldTotals(sample);
  const n = sample.filter((i) => !i.isGroup).length;
  assert.ok(Math.abs(money.costCents - old.cost * 100) <= n, "builder cost");
  assert.ok(Math.abs(money.exGstCents - old.amount * 100) <= n, "client ex GST");
});
test("group totals roll up through subgroups and include assembly components", () => {
  const lines = templateEstimateLines(sample);
  const totals = templateGroupTotals(lines, templateGroups(sample));
  // Each line to the cent first (shared/pricing.ts), then summed.
  const amt = (ids: string[]) => ids.reduce((s, id) => s + Math.round(oldLine(sample.find((i) => i.id === id)!).amount * 100), 0) / 100;
  assert.equal(totals.Joinery.clientAmountExTax, amt(["l2", "a1", "a1c1"]));
  assert.equal(totals.Kitchen.clientAmountExTax, amt(["l1", "l2", "a1", "a1c1"]));
  assert.equal(totals.ungrouped.clientAmountExTax, amt(["u1"]));
  assert.equal(totals.Kitchen.lineCount, 4);
  const sumTop = Math.round((totals.Kitchen.clientAmountExTax + totals.ungrouped.clientAmountExTax) * 100);
  assert.equal(sumTop, templateMoney(lines).exGstCents, "groups add up to the bar");
});
test("counts and search", () => {
  assert.deepEqual(templateCounts(sample), { groupCount: 2, lineCount: 4 });
  assert.equal(groupsWithMatches(sample, ""), null);
  assert.deepEqual(Array.from(groupsWithMatches(sample, "tiles")!).sort(), ["Joinery", "Kitchen"]);
  assert.deepEqual(Array.from(groupsWithMatches(sample, "stone")!).sort(), ["Kitchen"], "searches descriptions");
  assert.equal(groupsWithMatches(sample, "nothing-here")!.size, 0);
});

Promise.all(pending).then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
});
