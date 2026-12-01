/**
 * "Just Me (Private)" notes are for their owner only. The server's project
 * notes list doesn't filter on `visibility` yet, so the phone does.
 */
export const isNoteVisibleTo = (
  note: { visibility?: string | null; ownerId?: string | null },
  userId: string | undefined,
): boolean => note.visibility !== 'private' || (!!userId && note.ownerId === userId);
