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

// ── Clocked in with no signal ──
// Until its clock-in is sent there is no timesheet to clock out of, so the
// clock-out names the queued clock-in instead; it waits for it, and takes the
// real id once the server has given one.

const QUEUED_CLOCK = 'queued:';
export const isQueuedClockId = (timesheetId: unknown): boolean =>
  typeof timesheetId === 'string' && timesheetId.startsWith(QUEUED_CLOCK);

/** The stand-in timesheet id of a queued clock-in. */
export const queuedClockId = (clockIn: { id: string; payload: any }): string =>
  `${QUEUED_CLOCK}${clockIn.payload?.clientRequestId ?? clockIn.id}`;

/** A clock-in not sent yet, as far as "what am I clocked in on" goes. */
export interface QueuedClockIn {
  id: string;
  projectId: string | null;
  costCodeId: string | null;
  clockInTime: string;
}

/** `active` after every clock-in and clock-out still waiting to send. */
export function activeFromQueue<A extends { id: string }>(
  queue: Array<QueueItem & { createdAt?: string }>,
  active: A | null,
): A | QueuedClockIn | null {
  let now: A | QueuedClockIn | null = active;
  for (const a of queue) {
    if (a.status === 'failed') continue;
    if (a.type === 'clock-in') {
      // Clocking in ends whatever was running, as it does on the server.
      now = {
        id: queuedClockId(a),
        projectId: a.payload?.projectId ?? null,
        costCodeId: a.payload?.costCodeId ?? null,
        clockInTime: a.payload?.clientTime ?? a.createdAt ?? new Date().toISOString(),
      };
    } else if (a.type === 'clock-out' && now && a.payload?.timesheetId === now.id) {
      now = null;
    }
  }
  return now;
}

const isClockAction = (a: QueueItem) => a.type === 'clock-in' || a.type === 'clock-out';
/** A clock-in or clock-out still to send (one that failed for good isn't). */
export const hasClockWaiting = (queue: QueueItem[]): boolean =>
  queue.some(a => isClockAction(a) && a.status !== 'failed');
const isClockOutOf = (a: QueueItem, clockIn: QueueItem) =>
  a.type === 'clock-out' && a.payload?.timesheetId === queuedClockId(clockIn);

/**
 * The next action to send: in order, this person's, not failed, not tried yet
 * in this drain. Clock-ins and clock-outs never overtake one another: one that
 * has to be retried holds back those after it.
 */
export function nextToSend<T extends QueueItem>(queue: T[], userId: string, tried: ReadonlySet<string>): T | undefined {
  const mine = queue.filter(a => isVisibleTo(a, userId));
  let clockHeld = false;
  for (const a of mine) {
    if (a.status === 'failed') continue;
    if (tried.has(a.id)) {
      if (isClockAction(a)) clockHeld = true;
      continue;
    }
    if (isClockAction(a) && clockHeld) continue;
    // Its clock-in was refused: nothing to clock out of unless that is retried.
    if (a.type === 'clock-out' && mine.some(b => b.type === 'clock-in' && isClockOutOf(a, b))) continue;
    return a;
  }
  return undefined;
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
      const { _offlineId, _storageKey, _request, ...payload } = stored.payload || {};
      replacement = { ...stored, type: 'edit-diary-entry', payload: { ...payload, id: o.createdId }, status: 'pending', retryCount: 0, error: undefined };
    } else if (REPEATABLE.has(stored.type) || stored.type === 'create-diary-entry') {
      // (A create with no id back: sent again under the same request id.)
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
  const gaveUp = replacement?.status === 'failed';
  return queue.flatMap(a => {
    if (a.id === id) return replacement ? [replacement] : [];
    if (stored.type === 'clock-in' && isClockOutOf(a, stored)) {
      // Its clock-out: now there is a timesheet to name, or never will be.
      if (o.result === 'success' && o.createdId) return [{ ...a, payload: { ...a.payload, timesheetId: o.createdId } }];
      if (gaveUp) return [{ ...a, status: 'failed' as const, error: replacement!.error }];
    }
    return [a];
  });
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
