import AsyncStorage from '@react-native-async-storage/async-storage';

// The timesheet this person is clocked in on, remembered so Clock out is still
// offered in a dead spot. Per person: never shown to anyone else.

const keyFor = (userId: string) => `morada_active_timesheet:${userId}`;

export async function readActiveTimesheet<T extends { id: string; clockInTime?: string | null }>(userId: string | undefined): Promise<T | null> {
  if (!userId) return null;
  try {
    const raw = await AsyncStorage.getItem(keyFor(userId));
    const ts = raw ? (JSON.parse(raw) as T) : null;
    return ts?.id ? ts : null;
  } catch {
    return null;
  }
}

export async function writeActiveTimesheet(userId: string | undefined, ts: { id: string } | null): Promise<void> {
  if (!userId) return;
  try {
    if (ts) await AsyncStorage.setItem(keyFor(userId), JSON.stringify(ts));
    else await AsyncStorage.removeItem(keyFor(userId));
  } catch {
    // Best effort.
  }
}

/** Clocked out of this one: stop remembering it (a later clock-in is left alone). */
export async function forgetActiveTimesheet(userId: string | undefined, timesheetId: string): Promise<void> {
  const ts = await readActiveTimesheet(userId);
  if (ts?.id === timesheetId) await writeActiveTimesheet(userId, null);
}
