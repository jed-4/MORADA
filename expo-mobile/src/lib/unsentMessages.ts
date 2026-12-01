import type { Message } from '../components/messages/types';

// Messages on their way (pending) or that didn't make it (failed), kept per
// person and channel while the app runs: leaving a thread and coming back
// shows them again, with Retry. Pure (no React Native), see
// unsentMessages.test.ts. Cleared on sign-out.

type Updater = (prev: Message[]) => Message[];

export const threadKey = (userId: string | undefined, channelId: string) => `${userId ?? ''}:${channelId}`;

const isUnsent = (m: Message) => !!(m.pending || m.failed);

interface Entry {
  userId: string;
  channelId: string;
  locals: Message[];
  /** Server messages already known: never the answer to an unsent one. */
  seenIds: ReadonlySet<string>;
}

const store = new Map<string, Entry>();

const inChannel = (channelId: string) => (m: Message) => !m.channelId || m.channelId === channelId;

export function rememberUnsent(userId: string | undefined, channelId: string, messages: Message[]): void {
  const locals = messages.filter(isUnsent);
  const key = threadKey(userId, channelId);
  if (locals.length === 0) store.delete(key);
  else {
    const seenIds = new Set(store.get(key)?.seenIds);
    for (const m of messages) if (!isUnsent(m)) seenIds.add(m.id);
    store.set(key, { userId: userId ?? '', channelId, locals, seenIds });
  }
}

export const unsentFor = (userId: string | undefined, channelId: string): Message[] =>
  store.get(threadKey(userId, channelId))?.locals ?? [];

export const seenBefore = (userId: string | undefined, channelId: string): ReadonlySet<string> =>
  store.get(threadKey(userId, channelId))?.seenIds ?? new Set();

/**
 * A send finished after its thread was left: apply the same change to what is
 * kept for threads not on screen. Only changes to messages already kept there
 * take effect.
 */
export function updateUnsentOffScreen(update: Updater, onScreen: ReadonlySet<string>): void {
  for (const [key, entry] of [...store]) {
    if (onScreen.has(key)) continue;
    const ids = new Set(entry.locals.map(m => m.id));
    const locals = update(entry.locals).filter(m => isUnsent(m) && ids.has(m.id));
    if (locals.length === 0) store.delete(key);
    else store.set(key, { ...entry, locals });
  }
}

export const clearUnsentMessages = () => store.clear();

/** A change meant for one channel can't put its messages in another. */
export const onlyChannel = (messages: Message[], channelId: string): Message[] => {
  const ok = inChannel(channelId);
  return messages.every(ok) ? messages : messages.filter(ok);
};

/** Phone clocks run a little ahead; more than this and it is left to its own send to finish. */
export const MATCH_TOLERANCE_MS = 15_000;

/**
 * Which pending messages has the server already got? Same sender and text,
 * created no earlier than the pending one (with tolerance), not a message we
 * already knew, and each server message answers for one pending message only.
 * Failed ones are never matched: only Retry or discard removes them.
 */
export function deliveredTempIds(
  locals: Message[],
  server: Message[],
  seenIds: ReadonlySet<string>,
  toleranceMs = MATCH_TOLERANCE_MS,
): Set<string> {
  const delivered = new Set<string>();
  const used = new Set<string>();
  for (const temp of locals) {
    if (!temp.pending || temp.failed || !temp.content) continue;
    const from = new Date(temp.createdAt).getTime() - toleranceMs;
    const match = server.find(s =>
      !seenIds.has(s.id) && !used.has(s.id) &&
      s.userId === temp.userId && s.content === temp.content &&
      new Date(s.createdAt).getTime() >= from,
    );
    if (!match) continue;
    used.add(match.id);
    delivered.add(temp.id);
  }
  return delivered;
}
