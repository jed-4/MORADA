// Mobile copy of shared/noteVisibility.ts — the phone can't reach the web
// app's @shared alias. Keep the two in step. The server enforces the levels;
// this only names them and reads old stored words the same way the server does.
export type NoteVisibility = 'private' | 'office' | 'team' | 'client';

export function normaliseNoteVisibility(value: string | null | undefined): NoteVisibility {
  switch (value) {
    case 'private':
      return 'private';
    case 'team':
    case 'project_team':
    case 'everyone':
      return 'team';
    case 'client':
      return 'client';
    default:
      return 'office';
  }
}

export const VISIBILITY_LABELS: Record<NoteVisibility, string> = {
  private: 'Only me',
  office: 'Office only',
  team: 'Team only',
  client: 'Shared with client',
};
