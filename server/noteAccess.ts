import { parseMentionUserIds } from "./utils/mentions";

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
