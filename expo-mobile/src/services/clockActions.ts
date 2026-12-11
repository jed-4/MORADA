import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { apiFetch, apiRequest, canSendLater } from './api';
import { addToQueue, getQueue, isOnline, sentClockInId, syncQueue } from './offlineQueue';
import { forgetActiveTimesheet, writeActiveTimesheet } from './activeTimesheet';
import { hasClockWaiting, isQueuedClockId } from './queueMerge';
import { getOwnerId } from './localOwner';

/**
 * Clock in / out: the Timesheets buttons, and the "Clock in" button on an
 * arrival notification.
 *  - the time is the tap (`clientTime`), even when it is sent later
 *  - offline, the request fails to reach the server, or the session ran out
 *    → offline queue
 *  - the server says no → thrown, so the caller can say why
 *  - a clock-in that reached the server but whose answer was lost is sent
 *    again under the same id, and the server doesn't start a second one
 */
export type ClockResult = 'sent' | 'queued';

/**
 * Earlier clock-ins or clock-outs still to send? Then this one goes in line
 * behind them: sent ahead, the server would see the day out of order.
 */
const mustWaitItsTurn = async (): Promise<boolean> => hasClockWaiting(await getQueue());

export async function clockInNow(args: { projectId: string | null; costCodeId: string; clientTime?: string }): Promise<ClockResult> {
  const payload = {
    projectId: args.projectId,
    costCodeId: args.costCodeId,
    clientTime: args.clientTime ?? new Date().toISOString(),
    clientRequestId: Crypto.randomUUID(),
  };
  if (args.projectId) rememberCostCode(args.projectId, args.costCodeId).catch(() => {});
  const online = await isOnline();
  if (!online || (await mustWaitItsTurn())) {
    await addToQueue({ type: 'clock-in', payload });
    if (online) syncQueue();
    return 'queued';
  }
  try {
    const res = await apiRequest('/api/timesheets/clock-in', 'POST', payload);
    const created = await res.json().catch(() => null);
    if (created?.id && created.isActive !== false) {
      await writeActiveTimesheet((await getOwnerId().catch(() => null)) ?? undefined, created);
    }
    return 'sent';
  } catch (err) {
    if (!canSendLater(err)) throw err;
    await addToQueue({ type: 'clock-in', payload });
    return 'queued';
  }
}

export async function clockOutNow(args: {
  timesheetId: string;
  /** When that timesheet started: finds it again if its clock-in is still to send. */
  clockInTime?: string | null;
  clientTime?: string;
  breakDuration?: number;
}): Promise<ClockResult> {
  // Clocked in with no signal, and that has been sent since.
  const timesheetId = sentClockInId(args.timesheetId) ?? args.timesheetId;
  const payload = {
    timesheetId,
    clientTime: args.clientTime ?? new Date().toISOString(),
    ...(args.breakDuration ? { breakDuration: args.breakDuration } : {}),
    ...(isQueuedClockId(timesheetId) && args.clockInTime ? { clockInTime: args.clockInTime } : {}),
  };
  const online = await isOnline();
  if (!online || isQueuedClockId(timesheetId) || (await mustWaitItsTurn())) {
    await addToQueue({ type: 'clock-out', payload });
    if (online) syncQueue();
    return 'queued';
  }
  try {
    await apiRequest('/api/timesheets/clock-out', 'POST', payload);
    await forgetActiveTimesheet((await getOwnerId().catch(() => null)) ?? undefined, timesheetId);
    return 'sent';
  } catch (err) {
    if (!canSendLater(err)) throw err;
    await addToQueue({ type: 'clock-out', payload });
    return 'queued';
  }
}

// ── Last cost code per job ───────────────────────────────────────────────────

const LAST_COST_CODE_KEY = 'morada_last_cost_code_by_project';

async function readMap(): Promise<Record<string, string>> {
  try {
    const raw = await AsyncStorage.getItem(LAST_COST_CODE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export async function rememberCostCode(projectId: string, costCodeId: string): Promise<void> {
  const map = await readMap();
  map[projectId] = costCodeId;
  await AsyncStorage.setItem(LAST_COST_CODE_KEY, JSON.stringify(map));
}

/**
 * The cost code this person last used on this job: remembered on the phone,
 * else their most recent timesheet on the job (the mobile client only ever
 * gets its own timesheets back). null = ask them.
 */
export async function lastCostCodeFor(projectId: string): Promise<string | null> {
  const map = await readMap();
  if (map[projectId]) return map[projectId];
  try {
    const rows = await apiFetch<Array<{ date: string; costCodeId?: string | null; costCodes?: Array<{ costCodeId?: string }> }>>(
      `/api/timesheets?projectId=${encodeURIComponent(projectId)}`,
    );
    const sorted = [...(rows || [])].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    for (const ts of sorted) {
      const id = ts.costCodeId || ts.costCodes?.[0]?.costCodeId;
      if (id) {
        rememberCostCode(projectId, id).catch(() => {});
        return id;
      }
    }
  } catch {
    // offline or failed — ask
  }
  return null;
}
