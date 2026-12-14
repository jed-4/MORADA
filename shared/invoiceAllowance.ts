/**
 * What an allowance line on a client invoice charges.
 *
 * The contract price already includes every allowance, plus the builder's
 * margin on it. So an invoice must never charge the allowance amount itself —
 * that bills it twice. It charges the ADJUSTMENT:
 *
 *   (actual − allowance) × (1 + margin% / 100)        when the margin applies
 *   (actual − allowance)                               when it doesn't (at cost)
 *
 * Positive = overrun charged to the client. Negative = underspend credited.
 * The margin applies both ways: the contract charged margin on the whole
 * allowance, so an underspend gives that margin back.
 *
 * All amounts are integer cents inc GST (allowance tables are cents).
 * `varianceCents` is getProjectAllowances' `variance` — the same figure the
 * variation import uses.
 */
export function allowanceAdjustmentCents(
  varianceCents: number,
  marginPercent: number,
  applyMargin: boolean,
): number {
  const diff = Math.round(Number(varianceCents) || 0);
  if (!applyMargin) return diff;
  const m = Number(marginPercent) || 0;
  // Half a cent rounds away from zero, so a credit and a charge of the same
  // size come out equal (Math.round alone would round −x.5 up, toward zero).
  const raw = diff * (1 + m / 100);
  return Math.sign(raw) * Math.round(Math.abs(raw));
}
