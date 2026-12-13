/**
 * Who can read a note. Four levels, enforced on the server (server/noteAccess.ts)
 * and only labelled here:
 *
 *   private — the person who wrote it, plus anyone they assigned or @mentioned
 *   office  — the office: admin roles, and roles with "See office-only notes"
 *             (projects.notes_office) ticked. The default for a new note.
 *   team    — everyone on the project who can read project notes
 *   client  — as "team", and marked as shared with the client
 *
 * Older rows and older phone builds use other words. "team_only" was the old
 * default and is read as office, so a note nobody chose a level for never
 * reaches the site by accident; "project_team" and "everyone" both meant the
 * whole team. Anything unknown is read as office too: the safe side.
 */
export const NOTE_VISIBILITIES = ["private", "office", "team", "client"] as const;
export type NoteVisibility = (typeof NOTE_VISIBILITIES)[number];

export const DEFAULT_NOTE_VISIBILITY: NoteVisibility = "office";

export function normaliseNoteVisibility(value: string | null | undefined): NoteVisibility {
  switch (value) {
    case "private":
      return "private";
    case "team":
    case "project_team":
    case "everyone":
      return "team";
    case "client":
      return "client";
    default:
      return "office";
  }
}

export const NOTE_VISIBILITY_LABELS: Record<NoteVisibility, string> = {
  private: "Only me",
  office: "Office only",
  team: "Team only",
  client: "Shared with client",
};

export const NOTE_VISIBILITY_HINTS: Record<NoteVisibility, string> = {
  private: "You, and anyone you assign or @mention",
  office: "Admins and roles that can see office notes",
  team: "Everyone on this project's team",
  client: "The project team; marked as shared with the client",
};
