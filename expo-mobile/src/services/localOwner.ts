import AsyncStorage from '@react-native-async-storage/async-storage';
import { mergeById } from './queueMerge';

// Whose data is on this phone.
//
// Some stores are not keyed by person (the offline diary copies, a few
// per-project caches). When a DIFFERENT person signs in, the previous person's
// unsent diary copies are put aside under their id and come back when they
// sign in again; plain caches are dropped.

const OWNER_KEY = 'morada_local_owner';
const STASH_PREFIX = 'morada_stash:';
/** Unsent work: put aside, never deleted. (services/diaryOffline.ts keys.) */
const KEEP_PREFIXES = ['buildpro_diary_list_offline', 'buildpro_diary_offline'];
/** Copies of server data: dropped when someone else signs in. */
const DROP_PREFIXES = [
  'deliveries:pos:',
  'defects:refs:',
  'morada_last_cost_code_by_project',
  'morada_geofence_fences',
  'morada_geofence_prompted',
  '@buildpro/schedule_project_id',
];

let activeUserId: string | null = null;

/** The signed-in person, or null when nobody is. */
export const getActiveUserId = () => activeUserId;
export const setActiveUserId = (id: string | null) => { activeUserId = id; };

/** The signed-in person, else the last one (background tasks, just signed out). */
export async function getOwnerId(): Promise<string | null> {
  if (activeUserId) return activeUserId;
  try {
    return await AsyncStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

const startsWithAny = (key: string, prefixes: string[]) => prefixes.some(p => key.startsWith(p));
const stashKey = (userId: string, key: string) => `${STASH_PREFIX}${userId}:${key}`;

async function readList(key: string): Promise<any[]> {
  try {
    const parsed = JSON.parse((await AsyncStorage.getItem(key)) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Make the phone's local data this person's. Safe to run again after a crash part-way. */
export async function switchLocalOwner(userId: string): Promise<void> {
  const owner = await AsyncStorage.getItem(OWNER_KEY);
  const keys = [...(await AsyncStorage.getAllKeys())];
  if (owner && owner !== userId) {
    for (const key of keys.filter(k => startsWithAny(k, KEEP_PREFIXES))) {
      const mine = await readList(key);
      if (mine.length) {
        const to = stashKey(owner, key);
        await AsyncStorage.setItem(to, JSON.stringify(mergeById(mine, await readList(to))));
      }
      await AsyncStorage.removeItem(key);
    }
    const drop = keys.filter(k => startsWithAny(k, DROP_PREFIXES));
    if (drop.length) await AsyncStorage.multiRemove(drop);
  }
  if (owner !== userId) await AsyncStorage.setItem(OWNER_KEY, userId);
  const prefix = stashKey(userId, '');
  for (const key of keys.filter(k => k.startsWith(prefix))) {
    const live = key.slice(prefix.length);
    await AsyncStorage.setItem(live, JSON.stringify(mergeById(await readList(live), await readList(key))));
    await AsyncStorage.removeItem(key);
  }
}

/** A diary entry finished sending after its author signed out: drop the copy put aside. */
export async function removeStashedDiaryEntry(userId: string | undefined, storageKey: string, entryId: string): Promise<void> {
  if (!userId) return;
  const key = stashKey(userId, storageKey);
  const list = await readList(key);
  const rest = list.filter(e => e?.id !== entryId);
  if (rest.length !== list.length) await AsyncStorage.setItem(key, JSON.stringify(rest));
}

/** Account deleted: nothing of theirs stays. */
export async function forgetLocalOwner(userId: string): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const owner = await AsyncStorage.getItem(OWNER_KEY);
    const gone = keys.filter(k =>
      k.startsWith(stashKey(userId, '')) ||
      (owner === userId && (k === OWNER_KEY || startsWithAny(k, KEEP_PREFIXES) || startsWithAny(k, DROP_PREFIXES))),
    );
    if (gone.length) await AsyncStorage.multiRemove(gone);
  } catch {
    // Best effort.
  }
}
