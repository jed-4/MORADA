/**
 * Who can read a note: visibility level, project membership and the notes
 * permissions, for a field worker, a project manager and an admin. The web
 * page and the phone use the same /api/notes routes, so this one rule covers
 * both. Run with:
 *   npx tsx server/__tests__/note-visibility-access.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canViewNote, type NoteViewer } from "../noteAccess";
import { normaliseNoteVisibility } from "@shared/noteVisibility";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.error(`  ✗ ${name}\n    ${(e as Error).message}`); }
};

const P1 = "project-1";
const P2 = "project-2";

// Owen: a carpenter on project 1 only. Reads project notes; not office.
const fieldWorker: NoteViewer = {
  id: "owen", isAdmin: false, canSeeOffice: false,
  canReadProjectNotes: true, canReadBusinessNotes: false, projectIds: new Set([P1]),
};
// A PM on project 1 with "See office-only notes" ticked.
const pm: NoteViewer = {
  id: "pm", isAdmin: false, canSeeOffice: true,
  canReadProjectNotes: true, canReadBusinessNotes: true, projectIds: new Set([P1]),
};
const admin: NoteViewer = {
  id: "boss", isAdmin: true, canSeeOffice: true,
  canReadProjectNotes: true, canReadBusinessNotes: true, projectIds: null,
};
// A role with no projects.notes tick at all.
const noNotes: NoteViewer = { ...fieldWorker, id: "temp", canReadProjectNotes: false };

const note = (o: Record<string, unknown> = {}) => ({
  type: "note", visibility: "office", ownerId: "author", projectId: P1, scope: "project", ...o,
});

console.log("note visibility levels");

test("Office only: field worker no; PM and admin yes", () => {
  assert.equal(canViewNote(fieldWorker, note()), false);
  assert.equal(canViewNote(pm, note()), true);
  assert.equal(canViewNote(admin, note()), true);
});

test("the old default 'team_only' (and anything unknown or empty) is read as Office only", () => {
  for (const visibility of ["team_only", null, undefined, "", "something_new"]) {
    assert.equal(canViewNote(fieldWorker, note({ visibility })), false, String(visibility));
    assert.equal(canViewNote(pm, note({ visibility })), true, String(visibility));
  }
});

test("Team and Shared with client: everyone on the project who reads notes", () => {
  for (const visibility of ["team", "client", "project_team", "everyone"]) {
    assert.equal(canViewNote(fieldWorker, note({ visibility })), true, visibility);
    assert.equal(canViewNote(pm, note({ visibility })), true, visibility);
  }
});

test("Private: owner and the people it names only — not the PM, not an admin", () => {
  const priv = note({ visibility: "private", ownerId: "owen" });
  assert.equal(canViewNote(fieldWorker, priv), true);
  assert.equal(canViewNote(pm, priv), false);
  assert.equal(canViewNote(admin, priv), false);
  assert.equal(canViewNote(pm, { ...priv, assigneeIds: ["pm"] }), true);
});

console.log("project membership");

test("a team note on a project the worker isn't on is hidden", () => {
  assert.equal(canViewNote(fieldWorker, note({ visibility: "team", projectId: P2 })), false);
  assert.equal(canViewNote(pm, note({ visibility: "team", projectId: P2 })), false);
  assert.equal(canViewNote(admin, note({ visibility: "team", projectId: P2 })), true);
});

test("an office note on another project stays hidden even with the office tick", () => {
  assert.equal(canViewNote(pm, note({ projectId: P2 })), false);
});

console.log("permissions");

test("no projects.notes tick: no project notes at any level", () => {
  for (const visibility of ["team", "client", "office"]) {
    assert.equal(canViewNote(noNotes, note({ visibility })), false, visibility);
  }
});

test("company-wide notes need business.notes", () => {
  const biz = note({ visibility: "team", projectId: null });
  assert.equal(canViewNote(fieldWorker, biz), false);
  assert.equal(canViewNote(pm, biz), true);
});

test("the author and anyone named keep their note whatever the level or project", () => {
  assert.equal(canViewNote(fieldWorker, note({ ownerId: "owen", projectId: P2 })), true);
  assert.equal(canViewNote(fieldWorker, note({ assigneeIds: ["owen"] })), true);
  assert.equal(canViewNote(fieldWorker, note({ contentHtml: "<p>@[Owen](userId:owen)</p>" })), true);
  assert.equal(canViewNote(noNotes, note({ ownerId: "temp" })), true);
});

test("a personal note that isn't private: owner and office only", () => {
  const personal = note({ scope: "personal", projectId: null, visibility: "team", ownerId: "pm" });
  assert.equal(canViewNote(pm, personal), true);
  assert.equal(canViewNote(fieldWorker, personal), false);
  assert.equal(canViewNote(admin, personal), true);
});

test("no viewer (signed out) sees nothing; tasks are left to the task rule", () => {
  assert.equal(canViewNote(null, note({ visibility: "team" })), false);
  assert.equal(canViewNote(fieldWorker, note({ type: "task", projectId: P2 })), true);
});

console.log("what the phone sends");

test("old phone builds' words land on the new levels", () => {
  assert.equal(normaliseNoteVisibility("team_only"), "office");
  assert.equal(normaliseNoteVisibility("everyone"), "team");
  assert.equal(normaliseNoteVisibility("private"), "private");
  assert.equal(normaliseNoteVisibility("client"), "client");
});

console.log("every note route runs the check");

test("each /api/notes route reads through isHiddenNote, and writes through mayWriteNote", () => {
  const src = readFileSync(new URL("../routes.ts", import.meta.url), "utf8");
  const block = (sig: string) => {
    const start = src.indexOf(sig);
    assert.ok(start >= 0, `missing route ${sig}`);
    const next = src.indexOf("\n  app.", start + sig.length);
    return src.slice(start, next < 0 ? undefined : next);
  };
  const list = block('app.get("/api/notes", ');
  assert.match(list, /canViewNote\(viewer, n\)/, "list filters by canViewNote");
  assert.match(list, /enforceProjectCompany/, "list checks the project's company");
  assert.match(block('app.get("/api/notes/:id"'), /isHiddenNote/);
  const post = block('app.post("/api/notes", ');
  assert.match(post, /userCanWriteNotes/);
  assert.match(post, /viewer\.projectIds/, "create checks project membership");
  for (const sig of ['app.patch("/api/notes/:id"', 'app.delete("/api/notes/:id"', 'app.post("/api/notes/:id/archive"', 'app.post("/api/notes/:id/unarchive"']) {
    const b = block(sig);
    assert.match(b, /isHiddenNote/, `${sig} hides`);
    assert.match(b, /mayWriteNote/, `${sig} checks permission`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
