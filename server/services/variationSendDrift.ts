/**
 * Has a variation changed, in a way that matters to an approval, since the
 * version the client was sent?
 *
 * The client signs the latest send's frozen snapshot, but approving writes the
 * LIVE record: its total is what gets invoiced and its daysChanged is what
 * moves the project end date. If the builder edited a pending variation after
 * sending it, a signature on the old document would approve figures the client
 * never saw. So an approval is refused until the edited version is sent again.
 *
 * Only what an approval acts on is compared — the total and the days. Wording
 * changes don't move money or dates, and refusing a signature over a typo fix
 * would only teach builders to work around this.
 *
 * Returns false when there is no snapshot to compare against (sent before
 * snapshots existed): nothing to hold it to, so don't block.
 */
export function sentVersionDiffers(
  snapshotVariation: { totalAmount?: unknown; daysChanged?: unknown } | null | undefined,
  live: { totalAmount?: unknown; daysChanged?: unknown },
): boolean {
  if (!snapshotVariation) return false;
  const asInt = (v: unknown) => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? Math.round(n) : 0;
  };
  return (
    asInt(snapshotVariation.totalAmount) !== asInt(live.totalAmount) ||
    asInt(snapshotVariation.daysChanged) !== asInt(live.daysChanged)
  );
}

export const VARIATION_CHANGED_SINCE_SENT_MESSAGE =
  "This variation has been changed since it was sent to you, so it can't be approved yet. Your builder will send you the updated version.";
