// A draft progress claim and the contract price it was saved against.
// Pure — the invoice editor and the server share it.
//
// A draft re-prices its contract claim rows from the LIVE contract price (the
// estimate marked "contract"). When no estimate is marked Contract — e.g. a
// revision was made and the new one is only "approved" — that price is
// missing, and the draft used to re-price every claim to $0 while the invoices
// list still showed the saved total (54 Francis, 2026-12-12: INV-1005 saved at
// $33,895.09, opened at $0). Pressing Update Invoice then wrote $0 over it.
//
// Now: with no live contract price the draft shows the contract amounts it was
// SAVED with, and the server refuses a save that would zero a saved claim.

export type SavedBreakdownLine = {
  source?: string | null;
  claimPct?: number | null;
  amountIncCents?: number | null;
};

/** The saved contract-claim lines with money on them, in saved order. */
export function savedContractLines(lineBreakdown: unknown): SavedBreakdownLine[] {
  if (!Array.isArray(lineBreakdown)) return [];
  return (lineBreakdown as SavedBreakdownLine[]).filter(
    (l) => l && l.source === "contract" && (Number(l.amountIncCents) || 0) !== 0,
  );
}

/** Total inc-GST cents of the saved contract claim lines. */
export function savedContractCents(lineBreakdown: unknown): number {
  return savedContractLines(lineBreakdown).reduce((s, l) => s + (Number(l.amountIncCents) || 0), 0);
}

/**
 * Per-row contract cents taken from the saved snapshot, for a draft with no
 * live contract price. Lines were saved one per claim row with a non-zero
 * claim %, in row order, so they pair up in that order. Null when the rows and
 * the saved lines don't line up (rows added/removed since) — the caller then
 * has nothing safe to show.
 */
export function savedContractRowCents(
  rows: ReadonlyArray<{ id: string; claimPercent?: number | null }>,
  lineBreakdown: unknown,
): Record<string, number> | null {
  const lines = savedContractLines(lineBreakdown);
  const claimed = rows.filter((r) => (Number(r.claimPercent) || 0) !== 0);
  if (lines.length === 0 || lines.length !== claimed.length) return null;
  const out: Record<string, number> = {};
  for (const r of rows) out[r.id] = 0;
  claimed.forEach((r, i) => {
    out[r.id] = Number(lines[i].amountIncCents) || 0;
  });
  return out;
}

/**
 * Server guard: a save that claims a contract % but carries $0 of contract
 * money, over a saved invoice that had contract money, is the "no contract
 * price" re-price — refuse it rather than wipe the claim. Returns the error
 * message, or null when the save is fine.
 */
export function contractClaimWipedMessage(
  before: { lineBreakdown?: unknown },
  incoming: { lineBreakdown?: unknown; contractClaimRows?: unknown },
): string | null {
  if (incoming.lineBreakdown === undefined) return null;
  if (savedContractCents(before.lineBreakdown) <= 0) return null;
  const rows = Array.isArray(incoming.contractClaimRows) ? (incoming.contractClaimRows as Array<{ claimPercent?: number | null }>) : null;
  const claimsPct = rows ? rows.some((r) => (Number(r?.claimPercent) || 0) > 0) : false;
  if (!claimsPct) return null;
  if (savedContractCents(incoming.lineBreakdown) > 0) return null;
  return "This invoice claims a % of the contract, but no estimate is marked Contract, so the claim would save as $0. Mark the estimate as Contract in the Estimates tab, then save again.";
}
