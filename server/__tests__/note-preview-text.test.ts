/**
 * Notes list previews: no tags, no raw entities ("&nbsp;" leaked into the
 * WINDOWS SPECS preview). Run with:
 *   npx tsx server/__tests__/note-preview-text.test.ts
 */
import assert from "node:assert/strict";
import { decodeEntities, htmlToPlainText, notePreviewText } from "@shared/notePreview";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.error(`  ✗ ${name}\n    ${(e as Error).message}`); }
};

test("WINDOWS SPECS: &nbsp; becomes a space, never text", () => {
  const html = "<p>Double-glazed&nbsp;matte black&nbsp;aluminium frames</p><p>&nbsp;</p>";
  const out = htmlToPlainText(html);
  assert.equal(out, "Double-glazed matte black aluminium frames");
  assert.doesNotMatch(out, /&nbsp;|&[a-z]+;/);
});

test("blocks don't run words together; whitespace collapses", () => {
  assert.equal(htmlToPlainText("<h1>Steel</h1><ul><li><p>Floor 2.7</p></li><li><p>Wall</p></li></ul>"), "Steel Floor 2.7 Wall");
  assert.equal(htmlToPlainText("a<br>b<br/>c"), "a b c");
});

test("entities decode: named, numeric, hex; unknown ones are left alone", () => {
  assert.equal(decodeEntities("R&amp;D &lt;3 &#8212; &#x2019; &unknown;"), "R&D <3 — ’ &unknown;");
});

test("plain stored text that already carries entities is cleaned too", () => {
  assert.equal(notePreviewText({ contentText: "Villa 3 @ 3.0,&nbsp;1 @ 2.4" }), "Villa 3 @ 3.0, 1 @ 2.4");
});

test("HTML wins over a stale stored text; preview is capped", () => {
  assert.equal(notePreviewText({ contentHtml: "<p>new</p>", contentText: "old&nbsp;" }), "new");
  assert.equal(notePreviewText({ contentHtml: `<p>${"x".repeat(300)}</p>` }, 20).length, 20);
  assert.equal(notePreviewText({}), "");
});

test("script / style bodies never reach a preview", () => {
  assert.equal(htmlToPlainText("<p>ok</p><script>alert(1)</script><style>p{}</style>"), "ok");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

// noteBodyHtml — phone notes carry plain text only
{
  const { noteBodyHtml } = await import("../../shared/notePreview");
  const assert = (await import("node:assert/strict")).default;
  assert.equal(noteBodyHtml({ contentHtml: "<p>hi</p>", content: "x" }), "<p>hi</p>");
  assert.equal(noteBodyHtml({ contentHtml: "", content: "a <b>\nline 2" }), "<p>a &lt;b&gt;</p><p>line 2</p>");
  assert.equal(noteBodyHtml({ contentHtml: null, content: "" }), "");
  console.log("✓ noteBodyHtml falls back to escaped plain text");
}

// toEditorHtml — legacy minutes / notes must open, never crash the editor
{
  const { toEditorHtml } = await import("../../shared/notePreview");
  const assert = (await import("node:assert/strict")).default;
  assert.equal(toEditorHtml("<p>ok</p>"), "<p>ok</p>");
  assert.equal(toEditorHtml("a < b\nc"), "<p>a &lt; b</p><p>c</p>");
  assert.equal(toEditorHtml(null), "");
  assert.equal(toEditorHtml(""), "");
  const doc = { type: "doc", content: [
    { type: "heading", content: [{ type: "text", text: "Agenda" }] },
    { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Roof <done>" }] }] }] },
  ] };
  assert.equal(toEditorHtml(doc), "<p>Agenda</p><p>Roof &lt;done&gt;</p>");
  assert.equal(toEditorHtml(JSON.stringify(doc)), "<p>Agenda</p><p>Roof &lt;done&gt;</p>");
  assert.equal(toEditorHtml('{"type": broken'), '<p>{&quot;type&quot;: broken</p>');
  console.log("✓ toEditorHtml handles HTML, text, JSON docs, broken JSON and null");
}
