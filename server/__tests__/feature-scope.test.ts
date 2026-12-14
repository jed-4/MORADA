/**
 * The shared scope module (project | business | all) and the minutes display
 * rules that ride on it: location mapping, attendee summary, action counts.
 *
 * Run with:  npx tsx server/__tests__/feature-scope.test.ts
 */
import assert from "node:assert/strict";
import {
  ALL_SCOPE, BUSINESS_SCOPE, inScope, parseScope, projectScope, scopeFromPath, scopeKey,
  scopeNewItemProjectId, scopeQuery, scopeShowsProject,
} from "../../shared/featureScope";
import { attendeeNames, attendeeSummary, normaliseAttendees, sameAttendee, splitAttendeeText } from "../../shared/minuteAttendees";
import { CLIENT_NOTE_ID_RE, hasRealTitle, isBlankNote, minuteRowPreview, noteDisplayTitle, noteRowPreview, stripMarkdown } from "../../shared/notePreview";
import { minuteActionCounts } from "../../shared/minuteActionItems";
import { isProjectSite, resolveLocation } from "../../client/src/components/minutes/minuteLocation";

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e: any) { failed++; console.error(`  ✗ ${name}\n      ${e?.message || e}`); }
}

console.log("\nFeature scope + minutes display\n");

test("scope comes from the URL alone", () => {
  assert.deepEqual(scopeFromPath("/projects/p1/minutes"), projectScope("p1"));
  assert.deepEqual(scopeFromPath("/projects/p1/minutes/m9?x=1"), projectScope("p1"));
  assert.deepEqual(scopeFromPath("/business/notes"), BUSINESS_SCOPE);
  assert.deepEqual(scopeFromPath("/business/minutes/m9"), BUSINESS_SCOPE);
  // The header's All Items links: never a project, whatever the sidebar holds.
  assert.deepEqual(scopeFromPath("/minutes"), ALL_SCOPE);
  assert.deepEqual(scopeFromPath("/notes"), ALL_SCOPE);
  assert.deepEqual(scopeFromPath("/minutes/m9"), ALL_SCOPE);
});

test("query string, cache key, new-item project, project column", () => {
  assert.equal(scopeQuery(projectScope("a b")), "within=project&projectId=a%20b");
  assert.equal(scopeQuery(BUSINESS_SCOPE), "within=business");
  assert.equal(scopeQuery(ALL_SCOPE), "within=all");
  assert.equal(scopeKey(projectScope("p1")), "project:p1");
  assert.equal(scopeNewItemProjectId(projectScope("p1")), "p1");
  assert.equal(scopeNewItemProjectId(BUSINESS_SCOPE), null);
  assert.equal(scopeNewItemProjectId(ALL_SCOPE), null);
  assert.equal(scopeShowsProject(ALL_SCOPE), true);
  assert.equal(scopeShowsProject(BUSINESS_SCOPE), false);
  assert.equal(scopeShowsProject(projectScope("p1")), false);
});

test("parseScope: within=, the older projectId forms, and the fallback", () => {
  assert.deepEqual(parseScope({ within: "all" }), ALL_SCOPE);
  assert.deepEqual(parseScope({ within: "business" }), BUSINESS_SCOPE);
  assert.deepEqual(parseScope({ within: "project", projectId: "p1" }), projectScope("p1"));
  assert.equal(parseScope({ within: "project" }), null);
  assert.equal(parseScope({ within: "project", projectId: "null" }), null);
  assert.deepEqual(parseScope({ projectId: "null" }), BUSINESS_SCOPE);
  assert.deepEqual(parseScope({ projectId: "p2" }), projectScope("p2"));
  assert.deepEqual(parseScope({}), ALL_SCOPE);
  assert.equal(parseScope({}, null), null);
});

test("inScope", () => {
  assert.equal(inScope(ALL_SCOPE, "p1"), true);
  assert.equal(inScope(ALL_SCOPE, null), true);
  assert.equal(inScope(BUSINESS_SCOPE, null), true);
  assert.equal(inScope(BUSINESS_SCOPE, "p1"), false);
  assert.equal(inScope(projectScope("p1"), "p1"), true);
  assert.equal(inScope(projectScope("p1"), "p2"), false);
});

test("attendees: names joined with ', ', the rest as +N", () => {
  assert.equal(attendeeSummary([]), "");
  assert.equal(attendeeSummary(["Stu Gibson"]), "Stu Gibson");
  assert.equal(attendeeSummary(["Stu Gibson", { name: "Greg & Virginia", contactId: "c1" }]), "Stu Gibson, Greg & Virginia");
  assert.equal(attendeeSummary(["Jed", { name: "Ailin" }, "Tim", { name: "Josh" }]), "Jed, Ailin +2");
  assert.equal(attendeeSummary("not an array"), "");
});

test("location: older free text maps onto the presets", () => {
  const site = "41 Boanyo Ave, Kiama NSW 2533";
  assert.equal(isProjectSite("41 Boanyo Ave", site), true);
  assert.equal(isProjectSite("41 Boanyo", site), true);
  assert.equal(isProjectSite("Boanyo", site), false);
  assert.equal(isProjectSite("14 Byrne", site), false);
  assert.equal(isProjectSite("Irwin Compound, 1770 Steve Irwin Way", "Irwin Compound, 1770 Steve Irwin Way"), true);
  assert.deepEqual(resolveLocation("41 Boanyo Ave", site), { kind: "onsite", short: "On site", value: `On-site · ${site}` });
  assert.equal(resolveLocation("Onsite", site).kind, "onsite");
  assert.equal(resolveLocation("Onsite", site).value, `On-site · ${site}`);
  assert.equal(resolveLocation("Onsite", null).short, "On site");
  assert.equal(resolveLocation("Office · 4 Terralong St", site).short, "Office");
  assert.equal(resolveLocation("Zoom", site).kind, "video");
  assert.deepEqual(resolveLocation("Clients Home", site), { kind: "custom", short: "Clients Home", value: "Clients Home" });
  assert.deepEqual(resolveLocation("", site), { kind: "none", short: "", value: "" });
  assert.deepEqual(resolveLocation(null, site), { kind: "none", short: "", value: "" });
});

test("action items: one count for the list and the panel", () => {
  const tasks = [
    { status: "todo", completedAt: null },
    { status: "done", completedAt: null },
    { status: "todo", completedAt: new Date() },
  ];
  assert.deepEqual(minuteActionCounts(tasks, []), { open: 1, total: 3 });
  assert.deepEqual(minuteActionCounts(tasks, [{ completed: false }, { completed: true }]), { open: 2, total: 5 });
  assert.deepEqual(minuteActionCounts([], null), { open: 0, total: 0 });
});

test("attendees typed in one box split per person; couples stay together", () => {
  assert.deepEqual(splitAttendeeText("Stu Gibson, Greg & Virginia"), ["Stu Gibson", "Greg & Virginia"]);
  assert.deepEqual(splitAttendeeText("Tim; Josh\nLynne"), ["Tim", "Josh", "Lynne"]);
  assert.deepEqual(splitAttendeeText("Sarah / Stuart"), ["Sarah", "Stuart"]);
  assert.deepEqual(splitAttendeeText("Ben & Karlie Hennessy"), ["Ben & Karlie Hennessy"]);
  assert.deepEqual(splitAttendeeText("Trista and Sam Zerner"), ["Trista and Sam Zerner"]);
  assert.deepEqual(splitAttendeeText("4/11 walk"), ["4/11 walk"]); // a slash inside a word isn't a separator
  const picked = { name: "Jed Smith", userId: "u1" };
  assert.deepEqual(normaliseAttendees([picked, "Tim, Josh", "", 7]), [picked, "Tim", "Josh"]);
  assert.deepEqual(attendeeNames(["Tim, Josh"]), ["Tim", "Josh"]);
  assert.equal(attendeeSummary(["Stu Gibson, Greg & Virginia", "Tim"]), "Stu Gibson, Greg & Virginia +1");
});

test("notes with no title show their first line, never 'Untitled'", () => {
  assert.equal(hasRealTitle("Untitled"), false);
  assert.equal(hasRealTitle("  "), false);
  assert.equal(hasRealTitle("Site visit"), true);
  assert.equal(noteDisplayTitle({ title: "Site visit", contentHtml: "<p>x</p>" }), "Site visit");
  const n = { title: "Untitled", contentHtml: "<h2>Tile order</h2><p>Confirm grout colour</p><p>Call Dave</p>" };
  assert.equal(noteDisplayTitle(n), "Tile order");
  assert.equal(noteRowPreview(n), "Confirm grout colour Call Dave"); // the borrowed line isn't repeated
  assert.equal(noteDisplayTitle({ title: "", contentText: "Quick thought\nmore" }), "Quick thought");
  assert.equal(noteDisplayTitle({ title: null, contentHtml: "<p>" + "a".repeat(100) + "</p>" }).length, 81); // 80 + …
  assert.equal(noteDisplayTitle({ title: "Untitled", contentHtml: "" }), "New note");
  assert.equal(noteRowPreview({ title: "Real", contentHtml: "<p>Body</p>" }), "Body");
});

test("attendee match ignores a typed role: 'Steve Irwin (Client)' is the Steve Irwin contact", () => {
  assert.ok(sameAttendee("Steve Irwin (Client)", { name: "Steve Irwin", contactId: "c1", kind: "client" }));
  assert.ok(!sameAttendee("Steve Irwin (Client)", { name: "Terri Irwin", contactId: "c2", kind: "client" }));
});

test("minute list preview: first real line, past headings, 'Notes' labels, links and the title", () => {
  assert.equal(minuteRowPreview({ title: "Progress", contentHtml: "<h2>1. Progress Update</h2><p>Frame signed off.</p>" }), "Frame signed off.");
  assert.equal(minuteRowPreview({ title: "X", contentHtml: "<p>Notes</p><p>https://notes.granola.ai/d/abc</p><p>Stone benchtops.</p>" }), "Stone benchtops.");
  assert.equal(minuteRowPreview({ title: "Site", contentText: "Site\nPour booked Tuesday" }), "Pour booked Tuesday");
  assert.equal(minuteRowPreview({ title: "Empty", contentHtml: "" }), "");
  assert.equal(minuteRowPreview({ title: "L", contentText: "x".repeat(200) }, 10), "xxxxxxxxxx…");
});

test("minute list preview: the summary first, markdown and HTML stripped, one line", () => {
  assert.equal(minuteRowPreview({ title: "P", aiSummary: "**Frame** signed off; lock-up at _85%_.\nNext: [doors](http://x).", contentHtml: "<p>body</p>" }), "Frame signed off; lock-up at 85%. Next: doors.");
  assert.equal(minuteRowPreview({ title: "P", aiSummary: "<p>Agreed <strong>stone</strong> tops.</p>" }), "Agreed stone tops.");
  assert.equal(minuteRowPreview({ title: "P", aiSummary: "   ", contentText: "## Notes\n- **Pour** booked Tuesday" }), "Pour booked Tuesday");
  assert.equal(minuteRowPreview({ title: "P", aiSummary: null, contentHtml: "" }), "");
});

test("stripMarkdown: marks off, plain text untouched", () => {
  assert.equal(stripMarkdown("### Heading"), "Heading");
  assert.equal(stripMarkdown("- [x] done item"), "done item");
  assert.equal(stripMarkdown("1. Item one"), "Item one");
  assert.equal(stripMarkdown("see `code` and *this*"), "see code and this");
  assert.equal(stripMarkdown("snake_case_name stays"), "snake_case_name stays");
  assert.equal(stripMarkdown("2 * 3 * 4"), "2 * 3 * 4");
});

test("isBlankNote: nothing written — a new note left like this is thrown away", () => {
  assert.equal(isBlankNote({ title: "Untitled", contentHtml: "", contentText: "" }), true);
  assert.equal(isBlankNote({ title: "  ", contentHtml: "<p></p><p><br></p>" }), true);
  assert.equal(isBlankNote({ title: "Kitchen", contentHtml: "" }), false);
  assert.equal(isBlankNote({ title: "Untitled", contentHtml: "<p>hi</p>" }), false);
  assert.equal(isBlankNote({ title: "", contentText: "typed on the phone" }), false);
  assert.equal(isBlankNote({ title: "", contentHtml: '<p><img src="/objects/x.png"></p>' }), false);
  assert.ok(CLIENT_NOTE_ID_RE.test("a2b05da9-30b1-41e7-94e6-1378d1492a9c"));
  assert.ok(!CLIENT_NOTE_ID_RE.test("not-a-uuid"));
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
