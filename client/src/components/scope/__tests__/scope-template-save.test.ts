/**
 * Scope template saves (round 9 follow-up). Run with:
 *   npx tsx client/src/components/scope/__tests__/scope-template-save.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { moveInTemplate, parseScopeTemplateData, scopeTemplateBlob, settingsChange, type ScopeTemplateBlob } from "../scopeTemplateSave";
import { TemplateItemsSaveQueue } from "../../estimates/TemplateItemsSaveQueue";

let passed = 0;
let failed = 0;
const pending: Promise<void>[] = [];
const test = (name: string, fn: () => void | Promise<void>) => {
  const run = (async () => {
    try { await fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
  })();
  pending.push(run);
};
const src = readFileSync(join(process.cwd(), "client/src/pages/ScopeTemplateDetail.tsx"), "utf8");

// ── Parsing (moved out of the page, same rules) ──────────────────────────────
test("parse: empty → one General stage", () => {
  assert.deepEqual(parseScopeTemplateData(null), { stages: [{ id: "stage-general", name: "General", sortOrder: 0 }], items: [] });
});
test("parse: old flat array → stages from item.stage", () => {
  const d = parseScopeTemplateData([{ id: "a", stage: "Demo", sortOrder: 0 }, { id: "b", sortOrder: 1 }]);
  assert.deepEqual(d.stages.map(s => s.name), ["Demo", "General"]);
  assert.equal(d.items[0].stageId, "stage-demo");
  assert.equal(d.items[1].stageId, "stage-general");
});
test("parse: nested { templateData } and { stages, items }", () => {
  const inner = { stages: [{ id: "s1", name: "One", sortOrder: 0 }], items: [{ id: "i", stageId: "s1", sortOrder: 0 }] };
  assert.deepEqual(parseScopeTemplateData({ templateData: inner }), inner);
  assert.deepEqual(parseScopeTemplateData(inner), inner);
});

// ── The blob is the whole state ──────────────────────────────────────────────
test("blob: name, category, description and templateData together", () => {
  const b = scopeTemplateBlob({ name: "Reno", category: null, description: "x", templateData: { stages: [], items: [] } });
  assert.deepEqual(Object.keys(b).sort(), ["category", "description", "name", "templateData"]);
  assert.equal(b.templateData.stages.length, 1, "always one stage");
});

// ── Settings save once, on leaving the field ─────────────────────────────────
const cur: ScopeTemplateBlob = { name: "Reno", category: "Residential", description: null, templateData: { stages: [], items: [] } };
test("settings: unchanged → nothing sent", () => {
  assert.equal(settingsChange("name", "Reno", cur), null);
  assert.equal(settingsChange("name", "  Reno ", cur), null);
  assert.equal(settingsChange("description", "", cur), null);
});
test("settings: a blank name keeps the old one", () => {
  assert.equal(settingsChange("name", "   ", cur), null);
});
test("settings: changed values, cleared category → null", () => {
  assert.deepEqual(settingsChange("name", "Bathroom reno", cur), { name: "Bathroom reno" });
  assert.deepEqual(settingsChange("category", "", cur), { category: null });
  assert.deepEqual(settingsChange("description", "Notes", cur), { description: "Notes" });
});
test("settings inputs type into a draft and save on blur (no PATCH per keystroke)", () => {
  for (const f of ["name", "category", "description"]) {
    assert.ok(src.includes(`onChange={(e) => setSettingsDraft(d => ({ ...d, ${f}: e.target.value }))}`), f);
    assert.ok(src.includes(`onBlur={() => saveSetting("${f}")}`), f);
  }
  assert.ok(!src.includes("updateMutation"), "the old per-keystroke mutation is gone");
});

test("closing Settings (Done, Esc, outside click) saves what is still typed", () => {
  assert.ok(src.includes("onOpenChange={(o) => (o ? setSettingsDialogOpen(true) : closeSettings())}"));
  assert.ok(src.includes("<Button onClick={closeSettings}>"));
  const a = src.indexOf("const closeSettings = ");
  const body = src.slice(a, src.indexOf("\n  };\n", a));
  assert.match(body, /settingsChange\(f, settingsDraft\[f\], cur\)/);
  assert.match(body, /commitTemplate\(\(\) => change\)/);
});

// ── Page wiring ──────────────────────────────────────────────────────────────
test("every structural edit is an updater on the newest cached template", () => {
  assert.ok(!src.includes("saveTemplateData("), "no more blobs built from render-time state");
  for (const h of ["handleDragEnd", "handleAddStage", "handleRenameStage", "handleChangeStageType", "handleDeleteStage", "handleAddItem", "handleSaveEdit", "handleChangeLines", "handleDeleteItem"]) {
    const a = src.indexOf(`const ${h} = `);
    assert.ok(a > 0, h);
    const body = src.slice(a, src.indexOf("\n  };\n", a));
    assert.match(body, /updateTemplateData\(d => /, h);
  }
  assert.match(src, /const cached = queryClient\.getQueryData<ScopeTemplate>\(detailKey\);/);
  assert.match(src, /void queryClient\.cancelQueries\(\{ queryKey: detailKey, exact: true \}\);/);
  assert.match(src, /void saveQueue\.push\(next\);/);
});
test("one queue per template, shared with the estimate items template", () => {
  assert.match(src, /templateSaveQueue<ScopeTemplateBlob>\(`scope-template:\$\{id\}`/);
});
test("no success toasts before the server answers; 'Saved' only while the queue is empty", () => {
  for (const t of ["Stage added", "Stage deleted", "Item added", "Item updated"]) assert.ok(!src.includes(`title: "${t}"`), t);
  assert.ok(src.includes('{ idle: "saved", saving: "saving", retrying: "saving", failed: "failed" }'));
  assert.ok(src.includes('testId="scope-template"') && src.includes("onRetry={() => { void saveQueue?.retry(); }}"));
  const ui = readFileSync(join(process.cwd(), "client/src/components/scope/ScopeUI.tsx"), "utf8");
  assert.ok(ui.includes("Not saved · Retry"));
});
test("the detail query is not refetched after each save (it would overwrite queued edits)", () => {
  const a = src.indexOf("onDrained:");
  assert.ok(a > 0);
  const line = src.slice(a, src.indexOf("\n", a));
  assert.ok(line.includes('queryKey: ["/api/scope-templates"], exact: true'), line);
});

// ── Queue behaviour with scope blobs: 12 rapid edits, then a failure ────────
const blob = (n: number): ScopeTemplateBlob => ({ ...cur, templateData: { stages: [{ id: "s", name: `v${n}`, sortOrder: 0 }], items: [] } });
test("12 rapid edits: one request at a time, and the last one is what the server has", async () => {
  const sent: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const q = new TemplateItemsSaveQueue<ScopeTemplateBlob>({
    send: async (b) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(r => setTimeout(r, 5));
      sent.push(b.templateData.stages[0].name);
      inFlight--;
    },
    unloadTarget: null,
  });
  const results = [];
  for (let i = 1; i <= 12; i++) results.push(q.push(blob(i)));
  assert.ok((await Promise.all(results)).every(Boolean));
  assert.equal(maxInFlight, 1);
  assert.equal(sent[sent.length - 1], "v12");
  assert.ok(sent.length < 12, `coalesced (${sent.length} requests)`);
});
test("a failed save never reports success and keeps the newest state for Retry", async () => {
  let fail = true;
  const sent: string[] = [];
  const q = new TemplateItemsSaveQueue<ScopeTemplateBlob>({
    send: async (b) => { if (fail) throw new Error("ERR_TIMED_OUT"); sent.push(b.templateData.stages[0].name); },
    wait: async () => {},
    unloadTarget: null,
  });
  assert.equal(await q.push(blob(1)), false);
  assert.equal(q.getStatus(), "failed");
  assert.equal(q.peekPending()?.templateData.stages[0].name, "v1");
  fail = false;
  assert.equal(await q.retry(), true);
  assert.deepEqual(sent, ["v1"]);
});

// ── Rapid edits against a pretend server ────────────────────────────────────
const item = (id: string, stageId = "a", sortOrder = 0) => ({ id, stageId, sortOrder, title: id, checklistItems: [] as { id: string; text: string }[] });
/** The page's commitTemplate: each edit starts from the newest cached copy, then the whole state is queued. */
function editor(serverFails: () => boolean) {
  let cache: ScopeTemplateBlob = {
    ...cur,
    templateData: { stages: [{ id: "a", name: "A", sortOrder: 0 }, { id: "b", name: "B", sortOrder: 1 }], items: [item("check")] },
  };
  let server = cache;
  let requests = 0;
  const q = new TemplateItemsSaveQueue<ScopeTemplateBlob>({
    send: async (b) => {
      requests++;
      await new Promise((r) => setTimeout(r, 1 + (requests % 3) * 3));
      if (serverFails()) throw new Error("timeout");
      server = JSON.parse(JSON.stringify(b));
    },
    wait: async () => {},
    unloadTarget: null,
  });
  return {
    q,
    edit: (fn: (d: any) => any) => { cache = { ...cache, templateData: fn(cache.templateData) }; return q.push(cache); },
    server: () => server.templateData as any,
    cache: () => cache.templateData as any,
    requests: () => requests,
  };
}
const addItem = (id: string) => (d: any) => ({ ...d, items: [...d.items, item(id, "a", d.items.length)] });
const addLine = (id: string) => (d: any) => ({
  ...d,
  items: d.items.map((i: any) => (i.id === "check" ? { ...i, checklistItems: [...i.checklistItems, { id, text: id }] } : i)),
});

test("rapid edits of every kind all persist, in order, once each", async () => {
  const t = editor(() => false);
  const saves: Promise<boolean>[] = [];
  for (let n = 1; n <= 10; n++) {
    saves.push(t.edit(addItem(`item${n}`)));
    saves.push(t.edit(addLine(`line${n}`)));
    if (n % 3 === 0) await new Promise((r) => setTimeout(r, 2)); // some land while a save is in flight
  }
  saves.push(t.edit((d) => ({ ...d, stages: d.stages.map((s: any) => (s.id === "b" ? { ...s, name: "Renamed" } : s)) })));
  saves.push(t.edit((d) => moveInTemplate(d, "item10", "item1")));
  assert.notEqual(t.q.getStatus(), "idle", "not 'Saved' while anything is waiting");
  assert.ok((await Promise.all(saves)).every(Boolean));
  await t.q.whenIdle();
  assert.equal(t.q.getStatus(), "idle");
  assert.deepEqual(t.server(), t.cache());
  assert.equal(t.server().items.length, 11);
  assert.deepEqual(t.server().items.find((i: any) => i.id === "check").checklistItems.map((l: any) => l.id), Array.from({ length: 10 }, (_, i) => `line${i + 1}`));
  assert.equal(t.server().stages[1].name, "Renamed");
  assert.ok(t.requests() < 22);
});
test("a failure mid-burst says failed; Retry sends everything once, nothing doubled", async () => {
  let down = true;
  const t = editor(() => down);
  const saves = [t.edit(addItem("one")), t.edit(addItem("two")), t.edit(addLine("line"))];
  assert.ok((await Promise.all(saves)).every((ok) => ok === false));
  assert.equal(t.q.getStatus(), "failed");
  assert.equal(t.server().items.length, 1, "nothing reached the server");
  down = false;
  assert.equal(await t.q.retry(), true);
  await t.q.whenIdle();
  assert.equal(t.q.getStatus(), "idle");
  assert.deepEqual(t.server().items.map((i: any) => i.id), ["check", "one", "two"]);
  assert.equal(t.server().items[0].checklistItems.length, 1);
});

// ── Drags ───────────────────────────────────────────────────────────────────
const data = () => ({
  stages: [{ id: "a", name: "A", sortOrder: 0 }, { id: "b", name: "B", sortOrder: 1 }, { id: "c", name: "C", sortOrder: 2 }],
  items: [item("1", "a", 0), item("2", "a", 1), item("3", "a", 2), item("4", "b", 0), item("5", "b", 1)],
});
const order = (d: any, stageId: string) => d.items.filter((i: any) => i.stageId === stageId).sort((x: any, y: any) => x.sortOrder - y.sortOrder).map((i: any) => i.id).join("");
test("drag: within a stage, to another stage, into an empty stage, and stages", () => {
  assert.equal(order(moveInTemplate(data(), "1", "3"), "a"), "231");
  assert.equal(order(moveInTemplate(data(), "3", "1"), "a"), "312");
  const across = moveInTemplate(data(), "1", "4");
  assert.equal(order(across, "a"), "23");
  assert.equal(order(across, "b"), "415");
  const empty = moveInTemplate(data(), "2", "c");
  assert.equal(order(empty, "c"), "2");
  assert.equal(empty.items.length, 5);
  assert.deepEqual(moveInTemplate(data(), "c", "a").stages.map((s) => s.id + s.sortOrder), ["c0", "a1", "b2"]);
});
test("drag: nothing moved = the same object, so nothing saves", () => {
  const d = data();
  for (const [from, to] of [["1", "1"], ["1", "a"], ["1", "gone"], ["gone", "1"], ["a", "4"]]) assert.equal(moveInTemplate(d, from, to), d, `${from} → ${to}`);
});

Promise.all(pending).then(() => {
  console.log(`scope-template-save: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
});
