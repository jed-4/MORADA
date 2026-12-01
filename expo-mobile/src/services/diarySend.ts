import { apiRequest } from './api';
import { markSent, needsUpdate, type SaveRequest } from './saveRequest';

/**
 * Create a diary entry, once however many times it is tried. If an earlier
 * attempt had landed and the entry was changed since, the change follows as an
 * edit. `beforeSend` saves `request` so a later retry knows what went out.
 */
export async function postDiaryEntry(
  body: any,
  request: SaveRequest,
  beforeSend?: () => Promise<void> | void,
): Promise<{ id?: string } | null> {
  const sentBefore = request.sentAs;
  markSent(request, body);
  await beforeSend?.();
  const res = await apiRequest('/api/site-diary-entries', 'POST', { ...body, clientRequestId: request.clientRequestId });
  const created = await res.json().catch(() => null);
  if (created?.id && needsUpdate(created.replayed, sentBefore, body)) {
    // Until this lands the server holds an older version, whatever was noted.
    request.sentAs = 'mixed';
    await beforeSend?.();
    await apiRequest(`/api/site-diary-entries/${created.id}`, 'PATCH', body);
  }
  return created;
}
