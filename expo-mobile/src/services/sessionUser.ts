import * as SecureStore from 'expo-secure-store';

// The signed-in user, kept in the keychain beside the session id so the app
// opens with no signal. SecureStore values are limited to ~2 KB, so the JSON
// is stored in pieces. The record carries the session it belongs to: a copy
// left by another session is never used.

const META = 'session_user';
const partKey = (i: number) => `session_user_${i}`;
const PART = 1800;

// One write at a time.
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
};

let lastWritten: string | null = null;

/** ASCII only, so a character count is a byte count. */
const toAscii = (s: string) => s.replace(/[^\x20-\x7e]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const clear = async () => {
  lastWritten = null;
  const meta = await SecureStore.getItemAsync(META).catch(() => null);
  // The count first: without it the pieces are never read.
  await SecureStore.deleteItemAsync(META).catch(() => {});
  const n = Number(meta) || 0;
  for (let i = 0; i < n; i++) await SecureStore.deleteItemAsync(partKey(i)).catch(() => {});
};

export const clearSessionUser = () => serial(clear);

export const saveSessionUser = (sessionId: string, user: unknown) => serial(async () => {
  const json = toAscii(JSON.stringify({ sessionId, user }));
  if (json === lastWritten) return;
  try {
    await clear();
    const n = Math.ceil(json.length / PART);
    for (let i = 0; i < n; i++) await SecureStore.setItemAsync(partKey(i), json.slice(i * PART, (i + 1) * PART));
    await SecureStore.setItemAsync(META, String(n));
    lastWritten = json;
  } catch (e) {
    console.warn('Failed to save user:', e);
  }
});

export const loadSessionUser = <T>(sessionId: string): Promise<T | null> => serial(async () => {
  try {
    const n = Number(await SecureStore.getItemAsync(META)) || 0;
    if (!n) return null;
    let json = '';
    for (let i = 0; i < n; i++) json += (await SecureStore.getItemAsync(partKey(i))) ?? '';
    const record = JSON.parse(json);
    return record?.sessionId === sessionId && record.user?.id ? (record.user as T) : null;
  } catch {
    return null;
  }
});
