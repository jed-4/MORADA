// Saving the same thing twice must not make two of it. Each save carries a
// `clientRequestId`, repeated on every retry; the server answers a repeat with
// the record it already made, marked `replayed` (server/requestIds.ts).
// Pure, so it runs under node: npx tsx src/services/saveRequest.test.ts

export interface SaveRequest {
  clientRequestId: string;
  /**
   * What has been sent under this id: one version's fingerprint; 'mixed' =
   * could be more than one; 'keep' = whatever the server has is right (a copy
   * found on the phone that may be out of date).
   */
  sentAs?: string;
}

/** Same content → same text. The upload stamp on a photo isn't content. */
export const fingerprint = (body: unknown): string => {
  const text = JSON.stringify(body, (key, value) => (key === 'uploadedAt' ? undefined : value)) ?? '';
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}:${h}`;
};

/** Note that `body` is about to go out under this id. */
export const markSent = (request: SaveRequest, body: unknown): void => {
  if (request.sentAs === 'keep') return;
  const now = fingerprint(body);
  request.sentAs = request.sentAs === undefined || request.sentAs === now ? now : 'mixed';
};

/**
 * The server had already saved an earlier attempt. Could it hold something
 * other than `body`? `sentBefore` = request.sentAs before this attempt.
 */
export const needsUpdate = (replayed: unknown, sentBefore: string | undefined, body: unknown): boolean =>
  !!replayed && sentBefore !== 'keep' && sentBefore !== fingerprint(body);

/** The id for this save: kept while the content stays the same, new when it changes. */
export const requestIdFor = (
  ref: { current: { key: string; id: string } | null },
  body: unknown,
  makeId: () => string,
): string => {
  const key = fingerprint(body);
  if (ref.current?.key !== key) ref.current = { key, id: makeId() };
  return ref.current!.id;
};
