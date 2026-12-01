import { addToQueue, getQueue, isSyncing, saveQueue } from '../../services/offlineQueue';
import { deletePersistedPhoto } from '../../lib/photos';

// Edits to a server entry made with no signal wait in the offline queue. Until
// they are sent the server still has the old values, so both diary screens lay
// the waiting edit over what they load: reopening the entry shows what was
// typed, and a second edit starts from the first instead of undoing it.

/** Queue bookkeeping that isn't part of the entry itself. */
function entryFieldsOf(payload: any): Record<string, any> {
  const { id, _offlineId, _storageKey, _persistedPhotos, _photoGalleryFields, localPhotos, ...fields } = payload ?? {};
  return fields;
}

/** Entries with any edit still waiting to send applied on top. */
export async function withQueuedDiaryEdits<T extends { id: string }>(entries: T[]): Promise<T[]> {
  const edits = new Map<string, Record<string, any>>();
  for (const action of await getQueue()) {
    if (action.type !== 'edit-diary-entry' || !action.payload?.id) continue;
    edits.set(action.payload.id, { ...edits.get(action.payload.id), ...entryFieldsOf(action.payload) });
  }
  if (edits.size === 0) return entries;
  return entries.map(e => (edits.has(e.id) ? { ...e, ...edits.get(e.id) } : e));
}

/** The same, for one edit that was just queued. */
export function applyDiaryEdit<T extends { id: string }>(entries: T[], id: string, payload: any): T[] {
  return entries.map(e => (e.id === id ? { ...e, ...entryFieldsOf(payload) } : e));
}

/**
 * Queue an edit of a server entry. A second edit before the first has gone
 * replaces it: sending both would upload the first one's photos, delete the
 * phone's copies, and leave the second pointing at files that are gone.
 */
export async function queueDiaryEdit(id: string, payload: any): Promise<void> {
  // Mid-send the queue works from its own copy, so changing it in place would
  // be lost; add it as a separate edit instead.
  if (!isSyncing()) {
    const queue = await getQueue();
    const waiting = queue.filter(a => a.type === 'edit-diary-entry' && a.payload?.id === id);
    const last = waiting[waiting.length - 1];
    if (last) {
      const persisted = [
        ...new Set([...waiting.flatMap(a => a.payload?._persistedPhotos ?? []), ...(payload._persistedPhotos ?? [])]),
      ];
      last.payload = { id, ...payload, ...(persisted.length ? { _persistedPhotos: persisted } : {}) };
      last.status = 'pending';
      last.retryCount = 0;
      last.error = undefined;
      await saveQueue(queue.filter(a => a === last || !waiting.includes(a)));
      return;
    }
  }
  await addToQueue({ type: 'edit-diary-entry', payload: { id, ...payload } });
}

/** Forget edits of an entry that a later, successful save has replaced. */
export async function dropQueuedDiaryEdits(id: string): Promise<void> {
  // Mid-send the queue rewrites itself when it finishes; leave it alone.
  if (isSyncing()) return;
  const queue = await getQueue();
  const gone = queue.filter(a => a.type === 'edit-diary-entry' && a.payload?.id === id);
  if (gone.length === 0) return;
  await saveQueue(queue.filter(a => !gone.includes(a)));
  const photos: unknown[] = gone.flatMap(a => a.payload?._persistedPhotos ?? []);
  await Promise.all(photos.filter((u): u is string => typeof u === 'string').map(deletePersistedPhoto));
}
