/**
 * The line side panel's sums and labels (revamp §4.3), kept apart from React
 * so they can be tested. Money comes from lineMoneyCents — the same split the
 * grid's Amount column and the summary bar use — so the panel can never show
 * a line differently from its row.
 */
import { lineMoneyCents } from "@shared/estimateMoney";
import type { EstimateItemSummaryInput } from "@shared/pricing";
import type { HistoryListEntry } from "@shared/estimateHistory";

export interface PanelLine extends EstimateItemSummaryInput {
  id: string;
  parentItemId?: string | null;
}

/**
 * The line's Amount and line markup, in cents, ex GST. A parent line with
 * sub-items (an assembly) shows Σ its sub-items, as its row does.
 */
export function panelMoney(line: PanelLine, lines: PanelLine[], taxRate: number | null | undefined) {
  const children = lines.filter((l) => l.parentItemId === line.id);
  if (children.length > 0) {
    let amountCents = 0;
    let markupCents = 0;
    for (const c of children) {
      const m = lineMoneyCents(c, taxRate);
      amountCents += m.amountCents;
      markupCents += m.markupCents;
    }
    return { amountCents, markupCents, rollup: true };
  }
  const m = lineMoneyCents(line, taxRate);
  return { amountCents: m.amountCents, markupCents: m.markupCents, rollup: false };
}

export type PriceSourceState = "none" | "in_sync" | "out_of_date" | "missing";

/**
 * Where the rate came from. `found` = the price-list item still exists for
 * this company; `drifted` = the drift check says its price has moved.
 */
export function priceSourceState(
  priceListItemId: string | null | undefined,
  found: boolean,
  drifted: boolean,
): PriceSourceState {
  if (!priceListItemId) return "none";
  if (!found) return "missing";
  return drifted ? "out_of_date" : "in_sync";
}

export const PRICE_SOURCE_LABEL: Record<PriceSourceState, string> = {
  none: "",
  in_sync: "In sync",
  out_of_date: "Out of date",
  missing: "Removed from price list",
};

/**
 * The newest change that touched this line and is still in effect (an undone
 * change doesn't count). Null when none is within the kept history.
 */
export function lastEditFor(
  lineId: string,
  history: Pick<HistoryListEntry, "actorName" | "createdAt" | "undone" | "lineIds">[] | undefined,
): { actorName: string | null; createdAt: string } | null {
  for (const h of history ?? []) {
    if (h.undone) continue;
    if (h.lineIds?.includes(lineId)) return { actorName: h.actorName, createdAt: h.createdAt };
  }
  return null;
}

/**
 * A typed number for a panel field. Blank is `null` only where blank means
 * something (markup: fall back to the estimate's); elsewhere blank is no edit.
 */
export function parsePanelNumber(
  raw: string,
  opts: { blankIsNull?: boolean; allowNegative?: boolean } = {},
): { ok: true; value: number | null } | { ok: false } {
  const text = raw.replace(/[$,%\s]/g, "");
  if (text === "") return opts.blankIsNull ? { ok: true, value: null } : { ok: false };
  const n = Number(text);
  if (!Number.isFinite(n)) return { ok: false };
  if (!opts.allowNegative && n < 0) return { ok: false };
  return { ok: true, value: n };
}
