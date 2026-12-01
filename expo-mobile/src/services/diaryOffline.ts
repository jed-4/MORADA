import AsyncStorage from '@react-native-async-storage/async-storage';

// Local store for diary entries created/edited offline, displayed alongside
// server entries until the offline queue syncs them. Two screens keep separate
// stores (global list vs per-project), so helpers take the storage key.

export const DIARY_LIST_OFFLINE_KEY = 'buildpro_diary_list_offline';
export const DIARY_PROJECT_OFFLINE_KEY = 'buildpro_diary_offline';

export async function getOfflineDiaryEntries(storageKey: string): Promise<any[]> {
  try {
    const data = await AsyncStorage.getItem(storageKey);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

export async function saveOfflineDiaryEntries(storageKey: string, entries: any[]): Promise<void> {
  try {
    await AsyncStorage.setItem(storageKey, JSON.stringify(entries));
  } catch {
    // best-effort; the entry is still queued for sync
  }
}

// One change at a time: the queue removes sent entries while the screens save.
let changing: Promise<unknown> = Promise.resolve();

/** Change what is stored NOW, never a copy read earlier (a sent entry would come back). */
export function changeOfflineDiaryEntries<T = any>(storageKey: string, change: (entries: T[]) => T[]): Promise<T[]> {
  const run = changing.then(async () => {
    const entries = await getOfflineDiaryEntries(storageKey);
    const next = change(entries);
    await saveOfflineDiaryEntries(storageKey, next);
    return next;
  });
  changing = run.catch(() => {});
  return run;
}

export async function removeOfflineDiaryEntry(storageKey: string, entryId: string): Promise<void> {
  await changeOfflineDiaryEntries(storageKey, (entries) => entries.filter((e) => e?.id !== entryId));
}
