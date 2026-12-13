import { parseMentionUserIds } from "./utils/mentions";
import { normaliseNoteVisibility } from "@shared/noteVisibility";

/**
 * Who may see a note marked "private" ("Just Me"): its owner, and anyone the
 * owner brought in by assigning them or @mentioning them in it. Nobody else —
 * admins included, which is what "Just Me" tells the person writing it.
 *
 * Tasks and minute action items share the table but have their own rule
 * (shared/taskAccess.ts), so a row of type "task" is never hidden here.
 * A private note with no owner recorded stays visible: hiding it would lose it
 * for everyone.
 */
interface NoteRow {
  type?: string | null;
  visibility?: string | null;
  ownerId?: string | null;
  assigneeId?: string | null;
  assigneeIds?: string[] | null;
  content?: string | null;
  contentHtml?: string | null;
}

type Viewer = { id?: string | number | null } | null | undefined;

export function isNoteOwner(user: Viewer, note: NoteRow): boolean {
  if (!note.ownerId) return true;
  return user?.id != null && String(user.id) === String(note.ownerId);
}

export function canSeeNote(user: Viewer, note: NoteRow): boolean {
  if (note.type === "task" || note.visibility !== "private") return true;
  if (isNoteOwner(user, note)) return true;
  if (user?.id == null) return false;
  const id = String(user.id);
  return note.assigneeId === id
    || (note.assigneeIds ?? []).includes(id)
    || parseMentionUserIds(note.contentHtml).includes(id)
    || parseMentionUserIds(note.content).includes(id);
}

/** True when setting this visibility would make the note private, or open a private one up. */
export function changesPrivacy(note: NoteRow, nextVisibility: string | null | undefined): boolean {
  if (note.type === "task" || nextVisibility == null) return false;
  return (note.visibility === "private") !== (nextVisibility === "private");
}

/**
 * The edits that let people into a private note (assigning or @mentioning
 * them) are the owner's too, or whoever they shared it with could share it on.
 */
export function letsOthersIn(
  note: NoteRow,
  patch: Pick<NoteRow, "assigneeId" | "assigneeIds" | "content" | "contentHtml">,
): boolean {
  if (note.type === "task" || note.visibility !== "private") return false;
  const named = (n: typeof patch) => [
    ...(n.assigneeId ? [n.assigneeId] : []),
    ...(n.assigneeIds ?? []),
    ...parseMentionUserIds(n.contentHtml),
    ...parseMentionUserIds(n.content),
  ];
  const already = new Set([...named(note), note.ownerId]);
  return named(patch).some((id) => !already.has(id));
}

// ─── Visibility levels + project membership ─────────────────────────────────
//
// canSeeNote above is only the "private" rule. canViewNote is the whole
// decision every note route makes: level, project membership and permission.
// It is pure so it can be tested without a database; noteViewerFor (in
// server/noteViewer.ts) builds the viewer from the session.


export interface NoteViewer {
  id: string;
  /** Admin / Owner / General Manager: every project, every level but private. */
  isAdmin: boolean;
  /** projects.notes_office view (or admin). */
  canSeeOffice: boolean;
  /** projects.notes view: may read notes that belong to a project. */
  canReadProjectNotes: boolean;
  /** business.notes view: may read company-wide (no-project) notes. */
  canReadBusinessNotes: boolean;
  /** Projects this person is on. null = all of them (admins). */
  projectIds: Set<string> | null;
}

interface ScopedNoteRow extends NoteRow {
  projectId?: string | null;
  scope?: string | null;
}

/** The note names this person: assigned, or @mentioned in the body. */
export function namesViewer(note: NoteRow, userId: string): boolean {
  return note.assigneeId === userId
    || (note.assigneeIds ?? []).includes(userId)
    || parseMentionUserIds(note.contentHtml).includes(userId)
    || parseMentionUserIds(note.content).includes(userId);
}

export function canViewNote(viewer: NoteViewer | null | undefined, note: ScopedNoteRow): boolean {
  if (!viewer?.id) return false;
  // Tasks share the table but have their own rule (shared/taskAccess.ts).
  if (note.type === "task") return true;

  const level = normaliseNoteVisibility(note.visibility);
  if (level === "private") return canSeeNote({ id: viewer.id }, note);

  // Whoever wrote it, and whoever it deliberately names, always keep it.
  const isOwner = !!note.ownerId && String(note.ownerId) === viewer.id;
  if (isOwner || namesViewer(note, viewer.id)) return true;

  // A personal note that isn't private is still its owner's, plus the office.
  if (note.scope === "personal" && !note.projectId) {
    return viewer.isAdmin || viewer.canSeeOffice;
  }

  if (note.projectId) {
    if (!viewer.canReadProjectNotes) return false;
    if (viewer.projectIds && !viewer.projectIds.has(String(note.projectId))) return false;
  } else if (!viewer.canReadBusinessNotes) {
    return false;
  }

  if (level === "office") return viewer.isAdmin || viewer.canSeeOffice;
  return true; // team, client
}
