// Pure rules of the offline queue (no React Native imports, so they run under
// node: npx tsx src/services/queueMerge.test.ts). offlineQueue.ts does the I/O.

export interface QueueItem {
  id: string;
  type: string;
  payload: any;
  /** Who created it. Missing on items queued by older versions of the app. */
  userId?: string;
  retryCount: number;
  status: 'pending' | 'syncing' | 'failed';
  error?: string;
}

/** Yours, or made by an older version that didn't record who. */
export const isVisibleTo = (action: { userId?: string }, userId: string | null | undefined): boolean =>
  !action.userId || action.userId === userId;

/** The next action to send: in order, this person's, not failed, not tried yet in this drain. */
export function nextToSend<T extends QueueItem>(queue: T[], userId: string, tried: ReadonlySet<string>): T | undefined {
  return queue.find(a => a.status !== 'failed' && !tried.has(a.id) && isVisibleTo(a, userId));
}

/** What a caller was handed by getQueue(): id → the action as JSON. */
export type QueueSnapshot = ReadonlyMap<string, string>;

export const snapshotOf = (queue: QueueItem[]): QueueSnapshot =>
  new Map(queue.map(a => [a.id, JSON.stringify(a)]));

/**
 * Merge a list someone read, changed and is saving back (`next`) into what is
 * stored NOW (`current`), which may have moved on since they read `base`:
 *  - changed in `next`        → their version
 *  - removed from `next`      → removed
 *  - unchanged                → the stored version
 *  - stored but never shown to them (other people's, queued since) → kept
 *  - sent by a drain meanwhile → stays gone, so it can't be sent twice
 * With no `base` nothing is ever removed.
 */
export function mergeSavedQueue<T extends QueueItem>(base: QueueSnapshot | null, next: T[], current: T[]): T[] {
  const nextById = new Map(next.map(a => [a.id, a]));
  const currentIds = new Set(current.map(a => a.id));
  const out: T[] = [];
  for (const stored of current) {
    const theirs = nextById.get(stored.id);
    if (!theirs) {
      if (!base?.has(stored.id)) out.push(stored);
      continue;
    }
    const before = base?.get(stored.id);
    out.push(before === undefined || before !== JSON.stringify(theirs) ? theirs : stored);
  }
  for (const a of next) {
    if (!currentIds.has(a.id) && !base?.has(a.id)) out.push(a);
  }
  return out;
}

export type SendResult = 'success' | 'retry' | 'permanent' | 'pause';

export interface SendOutcome {
  result: SendResult;
  /** The action's payload as the drain last saw it stored (JSON). */
  knownPayload: string;
  /** Id of the thing the send created, when known. */
  createdId?: string;
  error?: string;
  maxRetries: number;
}

/** Safe to send again: the server just ends up with the same values. */
const REPEATABLE = new Set(['edit-diary-entry', 'edit-timesheet']);

/**
 * Record how one send went. Only that action changes; edits made to it while
 * it was being sent are kept and go out next.
 */
export function applyOutcome<T extends QueueItem>(queue: T[], id: string, o: SendOutcome): T[] {
  if (o.result === 'pause') return queue;
  const stored = queue.find(a => a.id === id);
  if (!stored) return queue;
  const edited = JSON.stringify(stored.payload) !== o.knownPayload;

  let replacement: T | null;
  if (o.result === 'success') {
    if (!edited) {
      replacement = null;
    } else if (stored.type === 'create-diary-entry' && o.createdId) {
      // The entry is on the server as it was; what was typed since follows as an edit.
      const { _offlineId, _storageKey, ...payload } = stored.payload || {};
      replacement = { ...stored, type: 'edit-diary-entry', payload: { ...payload, id: o.createdId }, status: 'pending', retryCount: 0, error: undefined };
    } else if (REPEATABLE.has(stored.type) || stored.type === 'create-diary-entry') {
      // (A create with no id back: a second copy beats losing the edit.)
      replacement = { ...stored, status: 'pending', retryCount: 0, error: undefined };
    } else {
      replacement = null;
    }
  } else if (edited) {
    replacement = stored; // the failure was about the old version
  } else if (o.result === 'permanent') {
    replacement = { ...stored, status: 'failed', error: o.error || 'Rejected by server' };
  } else {
    const retryCount = stored.retryCount + 1;
    replacement = retryCount >= o.maxRetries
      ? { ...stored, retryCount, status: 'failed', error: 'Max retries exceeded' }
      : { ...stored, retryCount, status: 'pending' };
  }
  return queue.flatMap(a => (a.id !== id ? [a] : replacement ? [replacement] : []));
}

/** Queue types the Timesheets screen owns. */
export const TIMESHEET_TYPES = ['clock-in', 'clock-out', 'log-hours', 'edit-timesheet', 'delete-timesheet'] as const;
const timesheetTypes: ReadonlySet<string> = new Set(TIMESHEET_TYPES);
export const isTimesheetType = (type: string): boolean => timesheetTypes.has(type);

/** Failed actions of these types removed; everything else untouched. */
export function withoutFailed<T extends QueueItem>(queue: T[], types: readonly string[], userId: string | null | undefined): T[] {
  return queue.filter(a => !(a.status === 'failed' && types.includes(a.type) && isVisibleTo(a, userId)));
}

/** Will a retry never help? 401 (and 403 with no session) only means "sign in again". */
export function isPermanentStatus(status: number, hasSession: boolean): boolean {
  if (status === 401 || (status === 403 && !hasSession)) return false;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/** Two lists of `{ id }` rows joined; on a clash the first list wins. */
export function mergeById<T extends { id?: string }>(a: T[], b: T[]): T[] {
  const ids = new Set(a.map(x => x?.id));
  return [...a, ...b.filter(x => !ids.has(x?.id))];
}
