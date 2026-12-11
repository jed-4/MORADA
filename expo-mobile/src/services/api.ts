import * as SecureStore from 'expo-secure-store';
import {
  uploadAsync,
  createUploadTask,
  FileSystemUploadType,
  downloadAsync,
  cacheDirectory,
  makeDirectoryAsync,
  type FileSystemUploadOptions,
  type FileSystemUploadResult,
} from 'expo-file-system/legacy';
import { isPermanentStatus } from './queueMerge';

export const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://buildpro4.replit.app';

const REQUEST_TIMEOUT_MS = 30_000;

let sessionId: string | null = null;

// Registered by AuthContext. Invoked when a request with a session gets a 401
// back — the session is dead, so the app should return to the login screen.
let onUnauthorized: (() => void) | null = null;

export const setUnauthorizedHandler = (handler: (() => void) | null) => {
  onUnauthorized = handler;
};

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * True when the error is a server rejection (4xx) that retrying won't fix.
 * An expired session (401, or 403 with no session) is not one: the same
 * request works once the person signs in again.
 */
export const isPermanentError = (err: unknown): boolean =>
  err instanceof ApiError && isPermanentStatus(err.status, sessionId != null);

/** The request didn't reach the server, or no answer came back. */
export const isNetworkFailure = (err: unknown): boolean => !(err instanceof ApiError);

/** Worth keeping to send later: no signal, or the session ran out. */
export const canSendLater = (err: unknown): boolean =>
  isNetworkFailure(err) || (err instanceof ApiError && err.status === 401);

export const loadSession = async () => {
  try {
    sessionId = await SecureStore.getItemAsync('session_id');
  } catch {
    sessionId = null;
  }
};

export const saveSession = async (sid: string) => {
  sessionId = sid;
  try {
    await SecureStore.setItemAsync('session_id', sid);
  } catch (e) {
    console.warn('Failed to save session:', e);
  }
};

export const clearSession = async () => {
  sessionId = null;
  try {
    await SecureStore.deleteItemAsync('session_id');
  } catch (e) {
    console.warn('Failed to clear session:', e);
  }
};

export const getSessionId = () => sessionId;

/**
 * Make an API request. Throws ApiError (with the server's message and HTTP
 * status) on any non-2xx response, and a plain Error on network failure or
 * timeout — callers can assume the request succeeded if it returns.
 *
 * A 401 on an authenticated non-auth request means the session has expired:
 * the registered unauthorized handler is invoked so the app returns to login.
 */
export const apiRequest = async (
  path: string,
  method: string = 'GET',
  body?: any,
): Promise<Response> => {
  const url = `${API_BASE_URL}${path}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client': 'mobile',
  };

  // The session this request goes out with: if someone else has signed in by
  // the time it answers, its 401 is not about them.
  const sentSession = sessionId;
  if (sentSession) {
    headers['X-Session-ID'] = sentSession;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const config: RequestInit = {
    method,
    headers,
    signal: controller.signal,
  };

  if (body && method !== 'GET') {
    config.body = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(url, config);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Request timed out. Check your connection.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({} as any));
    const message =
      errBody.message || errBody.error || `Request failed (${response.status})`;

    if (
      response.status === 401 &&
      sentSession &&
      sentSession === sessionId &&
      !path.startsWith('/api/auth/')
    ) {
      onUnauthorized?.();
    }

    throw new ApiError(response.status, message);
  }

  return response;
};

export const apiFetch = async <T>(path: string): Promise<T> => {
  const response = await apiRequest(path);
  return response.json();
};

/**
 * Source object for RN <Image> pointing at an API-served asset. Attaches the
 * session header ONLY for URLs on our own API host — never leak the session
 * to third-party hosts (e.g. external images embedded in notes).
 */
export const getAuthedImageSource = (uri: string): { uri: string; headers?: Record<string, string> } => {
  const absolute = uri.startsWith('http') ? uri : `${API_BASE_URL}${uri}`;
  if (absolute.startsWith(API_BASE_URL) && sessionId) {
    // X-Client is required: the server only honours X-Session-ID when the
    // request says it's the mobile app (server/auth.ts mobileSessionMiddleware).
    // Without it every protected photo 401'd and rendered as an empty box.
    return { uri: absolute, headers: { 'X-Session-ID': sessionId, 'X-Client': 'mobile' } };
  }
  return { uri: absolute };
};

/**
 * Upload progress callback: `fraction` runs 0 → 1. It is called with 0 when
 * the upload starts and 1 once the server has accepted the file, so a caller
 * can drive a progress ring straight from it.
 */
export type UploadProgressHandler = (fraction: number) => void;

/**
 * Send a local file. Without `onProgress` this is plain `uploadAsync`, exactly
 * as before. With it, the same request runs as an upload task so the bytes
 * sent can be reported. A task that ends with no result was cancelled.
 */
const sendFile = async (
  url: string,
  localUri: string,
  options: FileSystemUploadOptions,
  onProgress?: UploadProgressHandler,
): Promise<FileSystemUploadResult> => {
  if (!onProgress) return uploadAsync(url, localUri, options);

  let last = -1;
  const report = (fraction: number) => {
    const clamped = Math.max(0, Math.min(1, fraction));
    // The native callback fires many times a second; re-render only on a
    // visible change.
    if (clamped !== 1 && clamped - last < 0.02) return;
    last = clamped;
    onProgress(clamped);
  };

  // The last few percent is held back until the server answers, so the ring
  // never sits on "100%" while the response is still on its way.
  const task = createUploadTask(url, localUri, options, ({ totalBytesSent, totalBytesExpectedToSend }) => {
    if (totalBytesExpectedToSend > 0) report((totalBytesSent / totalBytesExpectedToSend) * 0.95);
  });
  const result = await task.uploadAsync();
  if (!result) throw new Error('Upload was cancelled.');
  return result;
};

const uploadViaPresignedUrl = async (
  localUri: string,
  name: string,
  contentType: string,
  onProgress?: UploadProgressHandler,
): Promise<{ uploadURL: string; objectPath: string }> => {
  onProgress?.(0);
  const presignRes = await apiRequest('/api/uploads/request-url', 'POST', {
    name,
    contentType,
  });
  const { uploadURL, objectPath } = await presignRes.json();

  const uploadResult = await sendFile(
    uploadURL,
    localUri,
    {
      httpMethod: 'PUT',
      uploadType: FileSystemUploadType.BINARY_CONTENT,
      headers: { 'Content-Type': contentType },
    },
    onProgress,
  );
  if (uploadResult.status < 200 || uploadResult.status >= 300) {
    throw new Error(`Failed to upload file: ${uploadResult.status}`);
  }

  onProgress?.(1);
  return { uploadURL, objectPath };
};

/**
 * Upload through the server (multipart POST /api/uploads/file) instead of a
 * presigned URL. This is the only upload route a CLIENT session may use — the
 * presigned /api/uploads/request-url is team-only — so client mode sends
 * message photos this way. Same { objectPath } result as the presigned flow.
 */
export const uploadPhotoViaServer = async (
  localUri: string,
  onProgress?: UploadProgressHandler,
): Promise<{ objectPath: string }> => {
  const headers: Record<string, string> = { 'X-Client': 'mobile' };
  if (sessionId) headers['X-Session-ID'] = sessionId;
  onProgress?.(0);
  const result = await sendFile(
    `${API_BASE_URL}/api/uploads/file`,
    localUri,
    {
      httpMethod: 'POST',
      uploadType: FileSystemUploadType.MULTIPART,
      fieldName: 'file',
      mimeType: 'image/jpeg',
      headers,
    },
    onProgress,
  );
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Failed to upload photo: ${result.status}`);
  }
  const body = JSON.parse(result.body);
  onProgress?.(1);
  return { objectPath: body.objectPath };
};

/** Thrown by downloadToCache when the server has no such file (404). */
export class FileNotFoundError extends Error {}

/**
 * Download a session-protected file (an /objects/... path or an /api/...
 * route) into the app's cache and return its local URI. The session header
 * goes only to our own API host, same rule as getAuthedImageSource.
 *
 * Documents are fetched fresh on every open rather than served from a cache:
 * a variation's archived PDF changes when it is signed, and a stale copy of
 * a document someone is about to rely on is worse than a short wait.
 */
export const downloadToCache = async (pathOrUrl: string, fileName: string): Promise<string> => {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${API_BASE_URL}${pathOrUrl}`;
  const headers: Record<string, string> = { 'X-Client': 'mobile' };
  const sentSession = sessionId;
  if (sentSession && url.startsWith(API_BASE_URL)) headers['X-Session-ID'] = sentSession;

  const dir = `${cacheDirectory}documents/`;
  await makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  // A unique folder per download keeps the real file name (the share sheet and
  // "Save to Files" use it) without two documents overwriting each other.
  const folder = `${dir}${Date.now()}-${Math.random().toString(36).slice(2, 8)}/`;
  await makeDirectoryAsync(folder, { intermediates: true });
  const safeName = fileName.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document';

  const result = await downloadAsync(url, `${folder}${safeName}`, { headers });
  if (result.status === 404) throw new FileNotFoundError('This document is no longer available.');
  if (result.status === 401) {
    if (sentSession && sentSession === sessionId) onUnauthorized?.();
    throw new Error('Your session has expired. Please sign in again.');
  }
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Couldn't download the document (${result.status}).`);
  }
  return result.uri;
};

export const uploadPhoto = (localUri: string, onProgress?: UploadProgressHandler) =>
  uploadViaPresignedUrl(localUri, `photo-${Date.now()}.jpg`, 'image/jpeg', onProgress);

export const uploadFileFromUri = (
  localUri: string,
  fileName: string,
  contentType: string,
  onProgress?: UploadProgressHandler,
) => uploadViaPresignedUrl(localUri, fileName, contentType, onProgress);

/**
 * Add an already-uploaded file to a bill's attachments (POST
 * /api/bills/:id/attachments). Used for pages 2+ of a scanned receipt: the
 * bill create call only takes one inline `objectPath`.
 */
export const attachFileToBill = async (
  billId: string,
  objectPath: string,
  filename: string,
  mimeType: string = 'image/jpeg',
): Promise<void> => {
  await apiRequest(`/api/bills/${billId}/attachments`, 'POST', {
    objectPath,
    filename,
    mimeType,
    source: 'manual',
  });
};
