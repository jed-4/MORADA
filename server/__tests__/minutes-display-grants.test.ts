/**
 * Minutes: Australian dates, clean names, where a minute came from, and who
 * may see a project's minutes.
 *   npx tsx server/__tests__/minutes-display-grants.test.ts
 */
import assert from "node:assert/strict";
import {
  cleanPersonName, firstName, formatAuDate, formatAuDateTime, formatAuNumericDate,
  minuteAttachments, minuteSource, parseAuNumericDate,
} from "../../shared/minuteDisplay";
import { attendeeKind, attendeeLabel } from "../../shared/minuteAttendees";
import { grantedProjectIds, projectVisible, seesAllProjects } from "../projectGrants";

process.env.TZ = process.env.TZ || "Australia/Sydney";

// 4 November, not 11 April.
const nov4 = new Date(2026, 10, 4, 15, 0);
assert.equal(formatAuNumericDate(nov4), "04/11/2026");
assert.equal(formatAuDate(nov4), "4 Nov 2026");
assert.equal(formatAuDateTime(nov4), "Wed 4 Nov 2026 · 3:00 PM");
assert.deepEqual(parseAuNumericDate("4/11/2026"), { year: 2026, month: 11, day: 4 });
assert.deepEqual(parseAuNumericDate("04/11/2026"), { year: 2026, month: 11, day: 4 });
assert.equal(parseAuNumericDate("31/02/2026"), null);
assert.equal(parseAuNumericDate("13/13/2026"), null);
assert.equal(formatAuDate(null), "");
assert.equal(formatAuDate(new Date(2025, 5, 25)), "25 Jun 2025");
assert.equal(formatAuDate(new Date(2025, 8, 3)), "3 Sep 2025");

// Names
assert.equal(cleanPersonName("CONNIE Lighthouse", "Lighthouse Projects"), "Connie");
assert.equal(cleanPersonName("Mark Evans", "Lighthouse Projects"), "Mark Evans");
assert.equal(cleanPersonName("  DAVE   smith "), "Dave smith");
assert.equal(firstName("CONNIE Lighthouse"), "Connie");
assert.equal(cleanPersonName(null), "");

// Source
const g = minuteSource({ contentText: "Notes…\nSource: Granola notes https://notes.granola.ai/d/abc123." });
assert.equal(g.kind, "granola");
assert.equal(g.url, "https://notes.granola.ai/d/abc123");
assert.equal(minuteSource({ contentText: "Typed by hand" }).kind, "manual");
assert.equal(minuteSource({ recordingUrl: "https://notes.granola.ai/t/x" }).label, "Granola notes");

// Attachments: junk in the column never breaks the page
assert.deepEqual(minuteAttachments(null), []);
assert.deepEqual(minuteAttachments([{ name: "a.pdf" }]), []);
assert.equal(minuteAttachments([{ name: "a.pdf", objectPath: "/objects/x" }]).length, 1);

// Attendees
assert.equal(attendeeLabel({ name: "Mark Evans", kind: "guest", role: "Certifier" }), "Mark Evans · Certifier");
assert.equal(attendeeLabel({ name: "Dave", kind: "trade", company: "Coastline Electrical" }), "Dave · Coastline Electrical");
assert.equal(attendeeLabel("Jed"), "Jed");
assert.equal(attendeeKind({ name: "Jed", userId: "u1" }), "team");

// Project grants
const deps = { getUserProjectAccess: async (_: string) => [{ projectId: "p1" }, { projectId: null }] };
assert.equal(seesAllProjects({ roleName: "Admin" }), true);
assert.equal(seesAllProjects({ roleName: "General Manager" }), true);
assert.equal(seesAllProjects({ roleName: "Carpenter" }), false);
(async () => {
  assert.equal(await grantedProjectIds(deps, { id: "u", roleName: "Owner" }), null);
  const granted = await grantedProjectIds(deps, { id: "u", roleName: "Carpenter" });
  assert.deepEqual([...granted!], ["p1"]);
  assert.equal(projectVisible(granted, { id: "u" }, { id: "p1" }), true);
  assert.equal(projectVisible(granted, { id: "u" }, { id: "p2" }), false);
  assert.equal(projectVisible(granted, { id: "u" }, { id: "p2", ownerId: "u" }), true);
  assert.equal(projectVisible(null, { id: "u" }, { id: "p9" }), true);
  assert.deepEqual([...(await grantedProjectIds(deps, { roleName: "Carpenter" }))!], []);
  console.log("minutes display + grants: all passed");
})().catch((e) => { console.error(e); process.exit(1); });

// Legacy typed attendees
assert.equal(attendeeKind("Steve Irwin (Client)"), "client");
assert.equal(attendeeLabel("Steve Irwin (Client)"), "Steve Irwin");
assert.equal(attendeeKind("Lenny Builder (Builder)"), "team");
assert.equal(attendeeLabel("Mark Evans (Certifier)"), "Mark Evans · Certifier");
assert.equal(attendeeKind("Mark Evans (Certifier)"), "guest");
assert.equal(attendeeKind({ name: "Steve Irwin (Client)" }), "client");
assert.equal(attendeeLabel({ name: "Steve Irwin (Client)" }), "Steve Irwin");
assert.equal(attendeeKind({ name: "Lenny (Builder)", userId: "u2" }), "team");
