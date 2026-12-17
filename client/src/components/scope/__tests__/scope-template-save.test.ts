/**
 * Scope template saves (round 9 follow-up). Run with:
 *   npx tsx client/src/components/scope/__tests__/scope-template-save.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseScopeTemplateData, scopeTemplateBlob, settingsChange, type ScopeTemplateBlob } from "../scopeTemplateSave";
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
test("no success toasts before the server answers; no 'Saved' indicator", () => {
  for (const t of ["Stage added", "Stage deleted", "Item added", "Item updated"]) assert.ok(!src.includes(`title: "${t}"`), t);
  assert.ok(!/>\s*Saved\s*</.test(src));
  assert.ok(src.includes('data-testid="scope-template-retry"') && src.includes("Not saved · Retry"));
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

Promise.all(pending).then(() => {
  console.log(`scope-template-save: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
});
