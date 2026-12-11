import { useCallback, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { apiRequest, uploadPhoto, uploadFileFromUri, attachFileToBill, isPermanentError, getSessionId, ApiError } from './api';
import { refreshWidgetSnapshot } from './widgetSnapshot';
import { removeOfflineDiaryEntry } from './diaryOffline';
import { getActiveUserId, getOwnerId, removeStashedDiaryEntry } from './localOwner';
import {
  applyOutcome, isQueuedClockId, isVisibleTo, mergeSavedQueue, nextToSend, queuedClockId, snapshotOf, withoutFailed,
  type QueueSnapshot, type SendResult,
} from './queueMerge';
import { postDiaryEntry } from './diarySend';
import type { SaveRequest } from './saveRequest';
import { forgetActiveTimesheet, writeActiveTimesheet } from './activeTimesheet';
import { momentISO } from '../lib/dates';
import { withPhotoObjectsPreserved } from '../components/diary/diaryPhotoPath';
import { deletePersistedPhoto } from '../lib/photos';
import { storeDeliveryPO, type DeliveryPayload } from '../lib/deliveries';

const QUEUE_KEY = 'buildpro_offline_queue';
const MAX_RETRIES = 5;

export interface QueuedAction {
  id: string;
  type: 'clock-in' | 'clock-out' | 'log-hours' | 'edit-timesheet' | 'delete-timesheet' | 'create-diary-entry' | 'edit-diary-entry' | 'delete-diary-entry' | 'update-checklist-item' | 'complete-checklist' | 'create-receipt' | 'create-defect' | 'create-delivery' | 'site-arrive' | 'site-leave';
  payload: any;
  photoUri?: string;
  /** Who created it; only they send it or see it. Missing on items from older versions. */
  userId?: string;
  createdAt: string;
  retryCount: number;
  status: 'pending' | 'syncing' | 'failed';
  error?: string;
}

/**
 * Payload of a queued 'create-receipt' action (see sendReceipt). `photos`,
 * `billId` and `attached` are filled in as each step succeeds and saved
 * straight away, so a retry carries on from where the last attempt stopped
 * instead of uploading twice or creating a second bill.
 */
export interface ReceiptPayload {
  /** POST /api/bills body, without objectPath. */
  bill: Record<string, any>;
  /** Made once on the phone: the server makes one bill however often it is sent. */
  clientRequestId?: string;
  /** One per page, in order. Local URIs should come from persistPhoto(). */
  photos: Array<{ uri: string; objectPath?: string }>;
  /** Set once the bill exists on the server. */
  billId?: string;
  /** How many of pages 2+ have been attached to the bill. */
  attached?: number;
  /** Shown in "waiting to send" lists, e.g. "Receipt · $42.50". */
  label?: string;
}

const pageFileName = (index: number, pdf = false) => `receipt_${Date.now()}_p${index + 1}.${pdf ? 'pdf' : 'jpg'}`;
/** A page shared in as a PDF (Share into Morada, #44) rather than a photo. */
const isPdfPage = (photo: { uri: string }) => /\.pdf$/i.test(photo.uri.split('?')[0]);

/**
 * Create a receipt bill with every page attached. Page 1 rides inline on
 * POST /api/bills (the server attaches it); pages 2+ go through POST
 * /api/bills/:id/attachments, which appends to the same attachments list, so
 * the bill shows every page. Pages without an objectPath are uploaded first.
 *
 * Mutates `payload` as it goes and calls `onStep` after each step, so the
 * caller can save progress. Throws on the first failure; calling it again with
 * the same payload resumes. Returns the bill id.
 */
export const sendReceipt = async (
  payload: ReceiptPayload,
  onStep?: () => Promise<void> | void,
): Promise<string | undefined> => {
  for (let i = 0; i < payload.photos.length; i++) {
    const photo = payload.photos[i];
    if (photo.objectPath) continue;
    const pdf = isPdfPage(photo);
    const { objectPath } = await uploadFileFromUri(photo.uri, pageFileName(i, pdf), pdf ? 'application/pdf' : 'image/jpeg');
    photo.objectPath = objectPath;
    await onStep?.();
  }

  // The inline page is always filed as image/jpeg by the server, so a PDF
  // first page goes through the attachments call (with its real type) instead.
  const inlineFirst = !!payload.photos[0] && !isPdfPage(payload.photos[0]);
  if (!payload.billId) {
    const first = inlineFirst ? payload.photos[0]?.objectPath : undefined;
    const res = await apiRequest('/api/bills', 'POST', {
      ...payload.bill,
      ...(payload.clientRequestId ? { clientRequestId: payload.clientRequestId } : {}),
      ...(first ? { objectPath: first } : {}),
    });
    const created = await res.json().catch(() => null);
    payload.billId = created?.id;
    payload.attached = 0;
    await onStep?.();
  }

  const rest = inlineFirst ? payload.photos.slice(1) : payload.photos;
  if (payload.billId) {
    for (let i = payload.attached || 0; i < rest.length; i++) {
      const objectPath = rest[i].objectPath;
      if (objectPath) {
        const pdf = isPdfPage(rest[i]);
        const pageNo = inlineFirst ? i + 1 : i;
        let filename = objectPath.split('/').pop() || pageFileName(pageNo, pdf);
        if (pdf && !/\.pdf$/i.test(filename)) filename = `${filename}.pdf`;
        await attachFileToBill(payload.billId, objectPath, filename, pdf ? 'application/pdf' : 'image/jpeg');
      }
      payload.attached = i + 1;
      await onStep?.();
    }
  }
  return payload.billId;
};

/**
 * Payload of a queued 'create-defect' action (see sendDefect). Same resume
 * rule as a receipt: each photo's objectPath, then `defectId`, is saved the
 * moment that step succeeds, so a retry never uploads a photo twice. The
 * create itself carries `clientRequestId`, and the server answers a repeat of
 * that id with the defect it already made — so even a create whose response
 * was lost (signal dropped mid-request) can't make a duplicate.
 */
export interface DefectPayload {
  projectId: string;
  /** uuid, made once on the phone when the defect is saved. */
  clientRequestId: string;
  /** POST /api/projects/:projectId/defects body, without photos/clientRequestId. */
  defect: Record<string, any>;
  /** Local URIs should come from persistPhoto(). */
  photos: Array<{ uri: string; objectPath?: string; kind?: 'before' | 'after' | 'trade' }>;
  /** Set once the defect exists on the server. */
  defectId?: string;
  /** Shown in "waiting to send" lists, e.g. "Defect at Kitchen". */
  label?: string;
}

/**
 * Upload a defect's photos (skipping ones already up), then create it.
 * Mutates `payload` and calls `onStep` after each step so the caller can save
 * progress. Throws on the first failure; calling again resumes. Returns the
 * defect id.
 */
export const sendDefect = async (
  payload: DefectPayload,
  onStep?: () => Promise<void> | void,
): Promise<string | undefined> => {
  for (let i = 0; i < payload.photos.length; i++) {
    const photo = payload.photos[i];
    if (photo.objectPath) continue;
    const { objectPath } = await uploadFileFromUri(photo.uri, `defect_${Date.now()}_${i + 1}.jpg`, 'image/jpeg');
    photo.objectPath = objectPath;
    await onStep?.();
  }

  if (!payload.defectId) {
    const res = await apiRequest(`/api/projects/${payload.projectId}/defects`, 'POST', {
      ...payload.defect,
      clientRequestId: payload.clientRequestId,
      photos: payload.photos
        .filter(p => p.objectPath)
        .map((p, i) => ({
          url: p.objectPath,
          name: p.objectPath!.split('/').pop() || `photo-${i + 1}.jpg`,
          type: 'image/jpeg',
          kind: p.kind || 'before',
        })),
    });
    const created = await res.json().catch(() => null);
    payload.defectId = created?.id;
    await onStep?.();
  }
  return payload.defectId;
};

export type { DeliveryPayload };

/**
 * Upload a delivery check-in's docket photos, then each line's photos
 * (skipping any already up), then POST the check-in. Mutates `payload` and
 * calls `onStep` after each step so the caller can save progress. Throws on
 * the first failure; calling again resumes. A 200 `replayed: true` (this
 * clientRequestId was already saved) counts as success. Returns the delivery id.
 */
export const sendDelivery = async (
  payload: DeliveryPayload,
  onStep?: () => Promise<void> | void,
): Promise<string | undefined> => {
  const upload = async (photo: { uri: string; objectPath?: string }, name: string) => {
    if (photo.objectPath) return;
    const { objectPath } = await uploadFileFromUri(photo.uri, name, 'image/jpeg');
    photo.objectPath = objectPath;
    await onStep?.();
  };
  for (let i = 0; i < payload.docketPhotos.length; i++) {
    await upload(payload.docketPhotos[i], `docket_${Date.now()}_${i + 1}.jpg`);
  }
  for (let li = 0; li < payload.items.length; li++) {
    const item = payload.items[li];
    for (let i = 0; i < item.photos.length; i++) {
      await upload(item.photos[i], `delivery_${Date.now()}_${li + 1}_${i + 1}.jpg`);
    }
  }

  if (!payload.deliveryId) {
    const res = await apiRequest(`/api/deliveries/pos/${payload.poId}/check-ins`, 'POST', {
      clientRequestId: payload.clientRequestId,
      receivedAt: payload.receivedAt,
      docketNumber: payload.docketNumber,
      notes: payload.notes,
      docketPhotoUrls: payload.docketPhotos.map(p => p.objectPath).filter((p): p is string => !!p),
      items: payload.items.map(item => ({
        purchaseOrderItemId: item.purchaseOrderItemId,
        qtyReceived: item.qtyReceived,
        condition: item.condition,
        note: item.note,
        photoUrls: item.photos.map(p => p.objectPath).filter((p): p is string => !!p),
      })),
    });
    const body = await res.json().catch(() => null);
    // The id doubles as the "sent" flag; fall back to the request id so a
    // body that won't parse can't make the next drain post again (the server
    // would replay it anyway).
    payload.deliveryId = body?.delivery?.id || payload.clientRequestId;
    await onStep?.();
    if (body?.po) await storeDeliveryPO(payload.projectId, body.po).catch(() => {});
  }
  return payload.deliveryId;
};

/** Check-ins still waiting in the queue (not failed), optionally for one project. */
export const getPendingDeliveries = async (projectId?: string): Promise<DeliveryPayload[]> => {
  const queue = await getQueue();
  return queue
    .filter(a => a.type === 'create-delivery' && a.status !== 'failed')
    .map(a => a.payload as DeliveryPayload)
    .filter(p => !projectId || p?.projectId === projectId);
};

let syncListeners: Array<() => void> = [];

export const addSyncListener = (listener: () => void) => {
  syncListeners.push(listener);
  return () => {
    syncListeners = syncListeners.filter(l => l !== listener);
  };
};

const notifyListeners = () => {
  syncListeners.forEach(l => l());
};

// Every read-change-write of the stored queue goes through here, one at a
// time, so two of them can never overwrite each other.
let lock: Promise<unknown> = Promise.resolve();
const withLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = lock.then(fn, fn);
  lock = run.catch(() => {});
  return run;
};

/** Everyone's items. Throws if storage can't be read (never mistake that for empty). */
const readAll = async (): Promise<QueuedAction[]> => {
  const data = await AsyncStorage.getItem(QUEUE_KEY);
  if (!data) return [];
  try {
    const parsed = JSON.parse(data);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // fall through
  }
  // Unreadable: keep the bytes rather than overwrite them.
  await AsyncStorage.setItem(`${QUEUE_KEY}_unreadable`, data).catch(() => {});
  return [];
};

const writeAll = (queue: QueuedAction[]) => AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue));

const changeQueue = async (change: (all: QueuedAction[]) => QueuedAction[]): Promise<void> => {
  await withLock(async () => {
    const all = await readAll();
    const next = change(all);
    if (next !== all) await writeAll(next);
  });
  notifyListeners();
};

// What each getQueue() caller was shown, so saveQueue can tell "they removed
// it" from "they never saw it". Keyed by the list and by each action in it.
const shown = new WeakMap<object, QueueSnapshot>();

/** The signed-in person's queue (plus items from versions that didn't record who). */
export const getQueue = async (): Promise<QueuedAction[]> => {
  try {
    const uid = await getOwnerId();
    const queue = (await withLock(readAll)).filter(a => isVisibleTo(a, uid));
    const snapshot = snapshotOf(queue);
    shown.set(queue, snapshot);
    // `saveQueue(queue.filter(...))` is how screens remove an action; tag the
    // result too, so it works even when nothing is left in it.
    Object.defineProperty(queue, 'filter', {
      value: (test: (a: QueuedAction, i: number, all: QueuedAction[]) => unknown) => {
        const rest = Array.prototype.filter.call(queue, test) as QueuedAction[];
        shown.set(rest, snapshot);
        return rest;
      },
    });
    for (const a of queue) shown.set(a, snapshot);
    return queue;
  } catch {
    return [];
  }
};

/**
 * Save a list got from getQueue(). Merged by id into what is stored now, so
 * other people's items, items queued since, and items a drain has sent since
 * are all respected. See mergeSavedQueue.
 */
export const saveQueue = async (queue: QueuedAction[]): Promise<void> => {
  const base = shown.get(queue) ?? queue.map(a => shown.get(a)).find(Boolean) ?? null;
  await changeQueue(all => mergeSavedQueue(base, queue, all));
};

export const addToQueue = async (action: Omit<QueuedAction, 'id' | 'createdAt' | 'retryCount' | 'status' | 'userId'>): Promise<void> => {
  const uid = await getOwnerId();
  const newAction: QueuedAction = {
    ...action,
    ...(uid ? { userId: uid } : {}),
    id: `offline_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    retryCount: 0,
    status: 'pending',
  };
  const offlineId = action.type === 'create-diary-entry' ? action.payload?._offlineId : undefined;
  await changeQueue(all => {
    // Someone else's diary entry, already waiting under their name.
    if (offlineId && all.some(a => a.payload?._offlineId === offlineId && !isVisibleTo(a, uid))) return all;
    return [...all, newAction];
  });
};

/** Items from versions that didn't record who made them belong to whoever signs in. */
export const adoptUntaggedActions = (userId: string): Promise<void> =>
  changeQueue(all => (all.some(a => !a.userId) ? all.map(a => (a.userId ? a : { ...a, userId })) : all));

/** Account deleted: their unsent changes can never be sent. */
export const removeActionsOf = (userId: string): Promise<void> =>
  changeQueue(all => all.filter(a => a.userId !== userId));

/** The person who queued this is no longer signed in: stop, and leave it waiting. */
class SignedOutError extends Error {}

/**
 * Save one action's current state mid-drain. A multi-step action (a receipt:
 * upload pages, create the bill, attach pages) records each finished step
 * here, so the app being killed half-way can't make the next drain repeat a
 * step that already reached the server. Skipped when the action was edited
 * meanwhile. Throws if its owner signed out, so the next step can't go out
 * under someone else's session.
 */
const checkpointAction = async (action: QueuedAction, sending: Sending): Promise<void> => {
  try {
    await withLock(async () => {
      const queue = await readAll();
      const i = queue.findIndex(a => a.id === action.id);
      if (i === -1 || JSON.stringify(queue[i].payload) !== sending.known) return;
      queue[i] = { ...queue[i], payload: action.payload };
      await writeAll(queue);
      sending.known = JSON.stringify(action.payload);
    });
  } catch {
    // Best effort: the outcome is saved after the action anyway.
  }
  if (getActiveUserId() !== sending.userId) throw new SignedOutError('Signed out');
};

export const isOnline = async (): Promise<boolean> => {
  const state = await NetInfo.fetch();
  return !!(state.isConnected && state.isInternetReachable !== false);
};

const isLocalUri = (val: unknown): val is string =>
  typeof val === 'string' && (val.startsWith('file://') || val.startsWith('content://'));

/**
 * Upload any device-local photo URIs in a diary payload, replacing them
 * with server object paths. THROWS on upload failure — a local URI must never
 * be persisted to the server (it can't render on any other device).
 */
const uploadDiaryAssets = async (entryData: any): Promise<any> => {
  const fieldValues = { ...(entryData.fieldValues || {}) };
  for (const [key, val] of Object.entries(fieldValues)) {
    if (key.startsWith('_')) continue; // internal keys are not photo arrays
    if (Array.isArray(val)) {
      fieldValues[key] = await Promise.all(
        val.map(async (uri: any) => {
          if (!isLocalUri(uri)) return uri;
          const { objectPath } = await uploadPhoto(uri);
          return objectPath;
        }),
      );
    }
  }

  let overallPhotos = entryData.overallPhotos;
  if (Array.isArray(overallPhotos)) {
    overallPhotos = await Promise.all(
      overallPhotos.map(async (uri: string) => {
        if (!isLocalUri(uri)) return uri;
        const { objectPath } = await uploadPhoto(uri);
        return objectPath;
      }),
    );
  }

  return { ...entryData, fieldValues, overallPhotos };
};

/**
 * Upload a queued diary entry's device-local photos ONE AT A TIME, writing
 * each object path straight back into `payload` and calling `onStep` (a
 * checkpoint) after each, so a retry — or a drain after the app was killed —
 * skips photos already on the server instead of sending them twice. Same
 * resume rule as sendReceipt / sendDefect. Throws on the first failure.
 * uploadDiaryAssets afterwards is then a no-op safety net.
 */
const uploadDiaryAssetsInPlace = async (
  payload: any,
  onStep?: () => Promise<void> | void,
): Promise<void> => {
  const lists: any[][] = [];
  if (payload?.fieldValues && typeof payload.fieldValues === 'object') {
    for (const [key, val] of Object.entries(payload.fieldValues)) {
      if (!key.startsWith('_') && Array.isArray(val)) lists.push(val);
    }
  }
  if (Array.isArray(payload?.overallPhotos)) lists.push(payload.overallPhotos);
  for (const list of lists) {
    for (let i = 0; i < list.length; i++) {
      if (!isLocalUri(list[i])) continue;
      const { objectPath } = await uploadPhoto(list[i]);
      list[i] = objectPath;
      await onStep?.();
    }
  }
};

/** Delete the permanent copies (persistPhoto) a queued action kept. */
const deletePersistedPhotos = async (uris: unknown): Promise<void> => {
  if (!Array.isArray(uris)) return;
  await Promise.all(uris.filter((u): u is string => typeof u === 'string').map(deletePersistedPhoto));
};

/** An entry queued by an older version holds a local time with no time zone. */
const zonedEntry = (entry: any): any =>
  typeof entry?.entryDateTime === 'string' ? { ...entry, entryDateTime: momentISO(entry.entryDateTime) } : entry;

/** Clock-ins sent since the app opened: stand-in id → the server's timesheet id. */
const sentClockIns = new Map<string, string>();

/** The server's id for a clock-in that was still waiting when you saw it. */
export const sentClockInId = (timesheetId: string): string | undefined => sentClockIns.get(timesheetId);

/** The timesheet a queued clock-out ends; undefined when there is none. */
const clockOutTarget = async (payload: any): Promise<string | undefined> => {
  if (!isQueuedClockId(payload.timesheetId)) return payload.timesheetId;
  const sent = sentClockIns.get(payload.timesheetId);
  if (sent) return sent;
  // Its clock-in went, but the app closed before noting the id: it is the one
  // that started at that moment.
  const res = await apiRequest('/api/timesheets/active');
  const active = await res.json().catch(() => null);
  const same = active?.id && payload.clockInTime
    && Math.abs(new Date(active.clockInTime).getTime() - new Date(payload.clockInTime).getTime()) < 1000;
  return same ? active.id : undefined;
};

/** The drain's view of the action it is sending. */
interface Sending {
  userId: string;
  /** The payload as last known stored (JSON): a difference means it was edited. */
  known: string;
}

interface Processed {
  result: SendResult;
  /** Id of what was created, for an edit made while it was being sent. */
  createdId?: string;
  /** Local photo copies to delete once the action is off the queue. */
  photos?: unknown[];
}

const processAction = async (action: QueuedAction, sending: Sending): Promise<Processed> => {
  const checkpoint = () => checkpointAction(action, sending);
  try {
    switch (action.type) {
      case 'clock-in': {
        const res = await apiRequest('/api/timesheets/clock-in', 'POST', {
          projectId: action.payload.projectId,
          costCodeId: action.payload.costCodeId,
          // When the button was pressed — not when signal came back.
          clientTime: action.payload.clientTime ?? action.createdAt,
          clientRequestId: action.payload.clientRequestId ?? action.id,
        });
        const created = await res.json().catch(() => null);
        if (created?.id && created.isActive !== false) await writeActiveTimesheet(action.userId, created);
        return { result: 'success', createdId: created?.id };
      }
      case 'clock-out': {
        const timesheetId = await clockOutTarget(action.payload);
        if (!timesheetId) {
          action.error = "The clock-in this belongs to wasn't found. Please enter these hours by hand.";
          return { result: 'permanent' };
        }
        await apiRequest('/api/timesheets/clock-out', 'POST', {
          timesheetId,
          clientTime: action.payload.clientTime ?? action.createdAt,
          ...(action.payload.breakDuration != null ? { breakDuration: action.payload.breakDuration } : {}),
        });
        await forgetActiveTimesheet(action.userId, timesheetId);
        return { result: 'success' };
      }
      case 'log-hours': {
        // `_timesheetId`: the entry is on the server already (this drain, an
        // earlier one, or the form) and only its cost code is still to go.
        let costCodeSent = false;
        if (action.payload._timesheetId) {
          // Was the cost code saved but the answer lost? Don't add it twice.
          if (action.payload.costCodeId) {
            const res = await apiRequest(`/api/timesheets/${action.payload._timesheetId}/cost-codes`);
            const rows = await res.json();
            costCodeSent = Array.isArray(rows) && rows.some((r: any) => r?.costCodeId === action.payload.costCodeId);
          }
        } else {
          const { _timesheetId, ...entry } = action.payload;
          const res = await apiRequest('/api/timesheets', 'POST', { clientRequestId: action.id, ...entry });
          const created = await res.json().catch(() => null);
          if (!created?.id) return { result: 'success' };
          action.payload._timesheetId = created.id;
          await checkpoint();
        }
        if (action.payload.costCodeId && !costCodeSent) {
          await apiRequest(`/api/timesheets/${action.payload._timesheetId}/cost-codes`, 'POST', {
            costCodeId: action.payload.costCodeId,
            duration: action.payload.duration || '0',
            hourlyRate: action.payload.hourlyRate || '0',
          });
        }
        return { result: 'success' };
      }
      case 'edit-timesheet': {
        const { id, ...data } = action.payload;
        await apiRequest(`/api/timesheets/${id}`, 'PATCH', data);
        return { result: 'success' };
      }
      case 'delete-timesheet': {
        await apiRequest(`/api/timesheets/${action.payload.id}`, 'DELETE');
        return { result: 'success' };
      }
      case 'create-diary-entry': {
        // Photos go up one by one, each saved the moment it's on the server,
        // so a retry after a dropped signal only sends the rest.
        await uploadDiaryAssetsInPlace(action.payload, checkpoint);
        const { localPhotos, _offlineId, _storageKey, _persistedPhotos, _request, ...entryData } = action.payload;
        const uploaded = withPhotoObjectsPreserved(await uploadDiaryAssets(zonedEntry(entryData)));
        const request: SaveRequest = _request ?? { clientRequestId: _offlineId ?? action.id };
        const created = await postDiaryEntry(uploaded, request, () => {
          action.payload._request = request;
          return checkpoint();
        });
        // Entry is on the server — drop the local offline copy it mirrored.
        if (_offlineId && _storageKey) {
          await removeOfflineDiaryEntry(_storageKey, _offlineId);
          await removeStashedDiaryEntry(action.userId, _storageKey, _offlineId).catch(() => {});
        }
        return { result: 'success', createdId: created?.id, photos: _persistedPhotos };
      }
      case 'edit-diary-entry': {
        await uploadDiaryAssetsInPlace(action.payload, checkpoint);
        const { id, _offlineId, _storageKey, _persistedPhotos, _request, ...data } = action.payload;
        const uploaded = withPhotoObjectsPreserved(await uploadDiaryAssets(zonedEntry(data)));
        await apiRequest(`/api/site-diary-entries/${id}`, 'PATCH', uploaded);
        if (_offlineId && _storageKey) {
          await removeOfflineDiaryEntry(_storageKey, _offlineId);
        }
        return { result: 'success', photos: _persistedPhotos };
      }
      case 'delete-diary-entry': {
        await apiRequest(`/api/site-diary-entries/${action.payload.id}`, 'DELETE');
        return { result: 'success' };
      }
      case 'update-checklist-item': {
        const { id, ...data } = action.payload;
        await apiRequest(`/api/checklist-instance-items/${id}`, 'PATCH', data);
        return { result: 'success' };
      }
      case 'complete-checklist': {
        const { id, ...data } = action.payload;
        await apiRequest(`/api/checklist-instances/${id}`, 'PATCH', data);
        return { result: 'success' };
      }
      case 'create-receipt': {
        const payload = action.payload as ReceiptPayload;
        payload.clientRequestId ??= action.id;
        await sendReceipt(payload, checkpoint);
        // Sent: the permanent copies made for the queue can go.
        return { result: 'success', photos: payload.photos.map(p => p.uri) };
      }
      case 'create-defect': {
        const payload = action.payload as DefectPayload;
        await sendDefect(payload, checkpoint);
        return { result: 'success', photos: payload.photos.map(p => p.uri) };
      }
      case 'create-delivery': {
        const payload = action.payload as DeliveryPayload;
        await sendDelivery(payload, checkpoint);
        return {
          result: 'success',
          photos: [
            ...payload.docketPhotos.map(p => p.uri),
            ...payload.items.flatMap(item => item.photos.map(p => p.uri)),
          ],
        };
      }
      case 'site-arrive':
      case 'site-leave': {
        // Arriving on site (#46). Idempotent on the server (clientRequestId),
        // so a replay after a lost response is harmless. A rejection (too old,
        // job gone, feature switched off) is dropped, not kept as a failure:
        // a missed sign-in row isn't worth bothering anyone about.
        const kind = action.type === 'site-arrive' ? 'arrive' : 'leave';
        try {
          await apiRequest(`/api/site-visits/${kind}`, 'POST', {
            projectId: action.payload.projectId,
            at: action.payload.at ?? action.createdAt,
            clientRequestId: action.payload.clientRequestId,
          });
        } catch (err) {
          if (isPermanentError(err)) return { result: 'success' };
          throw err;
        }
        return { result: 'success' };
      }
      default:
        return { result: 'permanent' };
    }
  } catch (err) {
    console.warn(`[OfflineQueue] Failed to process action ${action.type}:`, err);
    // Session gone: nothing wrong with the action. Stop here; it goes out
    // after the person signs in again.
    if (
      err instanceof SignedOutError ||
      (err instanceof ApiError && err.status === 401) ||
      !getSessionId() ||
      getActiveUserId() !== sending.userId
    ) {
      return { result: 'pause' };
    }
    if (isPermanentError(err)) {
      action.error = err instanceof Error ? err.message : 'Rejected by server';
      return { result: 'permanent' };
    }
    return { result: 'retry' };
  }
};

let syncInFlight: Promise<{ synced: number; failed: number }> | null = null;
/** Whose drain that is. */
let syncingFor: string | null = null;

// Separate from syncListeners: screens that reload on every queue change
// shouldn't also reload when a drain merely starts or stops.
let syncStateListeners: Array<() => void> = [];
const notifySyncState = () => syncStateListeners.forEach(l => l());

/** True while the queue is being sent. */
export const isSyncing = () => syncInFlight != null;

/**
 * Drain the queue. Concurrent calls share one drain (no double-processing —
 * a duplicate clock-in was previously possible when a NetInfo listener and a
 * screen-level sync fired together).
 */
export const syncQueue = (): Promise<{ synced: number; failed: number }> => {
  const uid = getActiveUserId();
  if (syncInFlight) {
    // The last person's is still finishing: run ours straight after it.
    if (uid && syncingFor !== uid) return syncInFlight.then(syncQueue, syncQueue);
    return syncInFlight;
  }
  if (!uid) return Promise.resolve({ synced: 0, failed: 0 });
  syncingFor = uid;
  syncInFlight = doSyncQueue(uid).catch(() => ({ synced: 0, failed: 0 })).finally(() => {
    syncInFlight = null;
    syncingFor = null;
    notifySyncState();
  });
  notifySyncState();
  return syncInFlight;
};

/** Queued diary entries sent since the app opened: local id → server id. */
const sentDiaryEntries = new Map<string, string>();

/** The server's id for an entry that was still waiting when its form was opened. */
export const serverIdOfSentEntry = (offlineId: string): string | undefined => sentDiaryEntries.get(offlineId);

const doSyncQueue = async (uid: string): Promise<{ synced: number; failed: number }> => {
  const online = await isOnline();
  if (!online) return { synced: 0, failed: 0 };

  let synced = 0;
  let failed = 0;
  let clockSynced = false;
  // One try per action per drain. The queue is read again for each one, so
  // things queued or changed meanwhile are seen as they are now.
  const tried = new Set<string>();

  while (getActiveUserId() === uid && getSessionId()) {
    const action = nextToSend(await withLock(readAll), uid, tried);
    if (!action) break;
    tried.add(action.id);
    const sending: Sending = { userId: uid, known: JSON.stringify(action.payload) };
    const { result, createdId, photos } = await processAction(action, sending);
    if (result === 'pause') break;

    // Before the queue lets go of it, so a clock-out made right now finds one or the other.
    if (result === 'success' && action.type === 'clock-in' && createdId) {
      sentClockIns.set(queuedClockId(action), createdId);
    }

    // Saved straight away: the app being killed later in the drain can't send
    // this one again.
    let edited = false;
    await withLock(async () => {
      const all = await readAll();
      const before = all.find(a => a.id === action.id);
      edited = !!before && JSON.stringify(before.payload) !== sending.known;
      const next = applyOutcome(all, action.id, {
        result, createdId, knownPayload: sending.known, error: action.error, maxRetries: MAX_RETRIES,
      });
      await writeAll(next);
      if (next.find(a => a.id === action.id)?.status === 'failed') failed++;
    });

    if (result === 'success') {
      synced++;
      if (action.type === 'create-diary-entry' && createdId && action.payload?._offlineId) {
        sentDiaryEntries.set(action.payload._offlineId, createdId);
      }
      if (action.type === 'clock-in' || action.type === 'clock-out') clockSynced = true;
      // An edit made meanwhile may still use them.
      if (photos?.length && !edited) await deletePersistedPhotos(photos);
    }
  }

  // Once, at the end: screens reload from the server on every change.
  if (tried.size > 0) notifyListeners();
  // A queued clock-in/out just reached the server: refresh the Home Screen
  // widgets and Live Activity from the server's view (fire-and-forget).
  if (clockSynced) refreshWidgetSnapshot();
  return { synced, failed };
};

/** Delete this person's failed actions of these types. Every other type stays. */
export const clearFailedActions = async (types: readonly QueuedAction['type'][]): Promise<void> => {
  const uid = await getOwnerId();
  await changeQueue(all => withoutFailed(all, types, uid));
};

export const getFailedActions = async (): Promise<QueuedAction[]> => {
  const queue = await getQueue();
  return queue.filter(a => a.status === 'failed');
};

const requeueFailed = async (wanted: (a: QueuedAction) => boolean): Promise<void> => {
  const uid = await getOwnerId();
  await changeQueue(all => all.map(a =>
    a.status === 'failed' && isVisibleTo(a, uid) && wanted(a)
      ? { ...a, status: 'pending' as const, retryCount: 0, error: undefined }
      : a,
  ));
};

/** Re-queue failed actions for another round of retries. */
export const retryFailedActions = (): Promise<void> => requeueFailed(() => true);

export const getQueueCount = async (): Promise<number> => {
  const queue = await getQueue();
  return queue.filter(a => a.status !== 'failed').length;
};

/** Put specific failed actions back in line and try to send them now. */
export const retryQueuedActions = async (ids: string[]): Promise<void> => {
  const wanted = new Set(ids);
  await requeueFailed(a => wanted.has(a.id));
  await syncQueue();
};

// ── Pending uploads ───────────────────────────────────────────────────────

/** A queued action that carries photos (or a receipt) not yet on the server. */
export interface PendingUpload {
  id: string;
  type: QueuedAction['type'];
  /** 'waiting' = queued, sends when online; 'sending' = a drain is running; 'failed' = gave up, needs Retry. */
  status: 'waiting' | 'sending' | 'failed';
  /** Photos in it still only on this device. */
  photoCount: number;
  /** Human label, e.g. "Receipt · $42.50" or "Site diary entry". */
  label: string;
  projectId?: string;
  error?: string;
  createdAt: string;
}

const countLocalPhotos = (action: QueuedAction): number => {
  const p = action.payload || {};
  if (action.type === 'create-receipt') {
    return ((p as ReceiptPayload).photos || []).filter(ph => !ph.objectPath).length;
  }
  if (action.type === 'create-defect') {
    return ((p as DefectPayload).photos || []).filter(ph => !ph.objectPath).length;
  }
  if (action.type === 'create-delivery') {
    const d = p as DeliveryPayload;
    return [...(d.docketPhotos || []), ...(d.items || []).flatMap(i => i.photos || [])].filter(ph => !ph.objectPath).length;
  }
  let n = action.photoUri && isLocalUri(action.photoUri) ? 1 : 0;
  if (Array.isArray(p.overallPhotos)) n += p.overallPhotos.filter(isLocalUri).length;
  if (p.fieldValues && typeof p.fieldValues === 'object') {
    for (const [key, val] of Object.entries(p.fieldValues)) {
      if (!key.startsWith('_') && Array.isArray(val)) n += val.filter(isLocalUri).length;
    }
  }
  return n;
};

const labelFor = (action: QueuedAction): string => {
  switch (action.type) {
    case 'create-receipt': return (action.payload as ReceiptPayload)?.label || 'Receipt';
    case 'create-defect': return (action.payload as DefectPayload)?.label || 'Defect';
    case 'create-delivery': return (action.payload as DeliveryPayload)?.label || 'Delivery';
    case 'create-diary-entry':
    case 'edit-diary-entry': return 'Site diary entry';
    case 'update-checklist-item':
    case 'complete-checklist': return 'Checklist';
    default: return 'Change';
  }
};

const toPendingUploads = (queue: QueuedAction[], syncing: boolean): PendingUpload[] =>
  queue
    .map(action => ({ action, photoCount: countLocalPhotos(action) }))
    .filter(({ action, photoCount }) => photoCount > 0 || action.type === 'create-receipt' || action.type === 'create-defect' || action.type === 'create-delivery')
    .map(({ action, photoCount }): PendingUpload => ({
      id: action.id,
      type: action.type,
      status: action.status === 'failed' ? 'failed' : syncing ? 'sending' : 'waiting',
      photoCount,
      label: labelFor(action),
      projectId: action.payload?.projectId ?? action.payload?.bill?.projectId,
      error: action.error,
      createdAt: action.createdAt,
    }));

/**
 * Live list of photo uploads sitting in the offline queue ("waiting to send"),
 * for any screen to show. Re-reads whenever the queue changes or a drain
 * starts/stops. Optional filters narrow it to one project and/or action types.
 *
 *   const { waiting, failed, items, retry } = usePendingUploads({ projectId, types: ['create-receipt'] });
 */
export function usePendingUploads(filter: { projectId?: string; types?: QueuedAction['type'][] } = {}) {
  const [all, setAll] = useState<PendingUpload[]>([]);
  const { projectId } = filter;
  const typesKey = (filter.types || []).join(',');

  useEffect(() => {
    let alive = true;
    const load = () => {
      getQueue().then(queue => {
        if (alive) setAll(toPendingUploads(queue, isSyncing()));
      });
    };
    load();
    const offQueue = addSyncListener(load);
    syncStateListeners.push(load);
    return () => {
      alive = false;
      offQueue();
      syncStateListeners = syncStateListeners.filter(l => l !== load);
    };
  }, []);

  const items = useMemo(() => {
    const types = typesKey ? typesKey.split(',') : null;
    return all.filter(u =>
      (!projectId || u.projectId === projectId) && (!types || types.includes(u.type)),
    );
  }, [all, projectId, typesKey]);

  /** Retry this list's failed items, then send everything waiting. */
  const retry = useCallback(async () => {
    const failedIds = items.filter(u => u.status === 'failed').map(u => u.id);
    if (failedIds.length) await retryQueuedActions(failedIds);
    else await syncQueue();
  }, [items]);

  return {
    items,
    /** Waiting or sending. */
    waiting: items.filter(u => u.status !== 'failed').length,
    failed: items.filter(u => u.status === 'failed').length,
    sending: items.some(u => u.status === 'sending'),
    retry,
  };
}
