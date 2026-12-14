/**
 * What the estimate summary bar (revamp round 2 §8, design 2b) shows, in
 * order. Pure, so the order, separators and hide rules are tested without a
 * DOM. The figures themselves come from shared/estimateMoney.ts unchanged.
 */
import { SUMMARY_STEP_HELP, type EstimateMoneyCents } from "@shared/estimateMoney";

export type SummaryTermKind = "primary" | "adjust" | "total";

export interface SummaryTerm {
  key: "cost" | "line-markup" | "builder-margin" | "ex-gst" | "gst" | "total";
  label: string;
  help: string;
  cents: number;
  /** primary = white 18px; adjust = quiet 13px with a leading "+"; total = the 24px panel. */
  kind: SummaryTermKind;
  /** The glyph printed BEFORE this term: "+" or "=". Null for the first. */
  glyph: "+" | "=" | null;
}

/** Cost → Line markup → Builder margin → Ex GST → GST → Total. Builder margin hides at 0. */
export function summaryTerms(money: EstimateMoneyCents, opts: { hiddenMargin?: boolean } = {}): SummaryTerm[] {
  const terms: SummaryTerm[] = [
    { key: "cost", label: "Cost", help: SUMMARY_STEP_HELP.cost, cents: money.costCents, kind: "primary", glyph: null },
    { key: "line-markup", label: "Line markup", help: SUMMARY_STEP_HELP.lineMarkup, cents: money.lineMarkupCents, kind: "adjust", glyph: "+" },
  ];
  if (money.showBuilderMargin && money.builderMarginCents !== 0) {
    terms.push({
      key: "builder-margin",
      label: `Builder margin ${money.builderMarginPercent}%`,
      help: opts.hiddenMargin ? `${SUMMARY_STEP_HELP.builderMargin} ${SUMMARY_STEP_HELP.hiddenMargin}.` : SUMMARY_STEP_HELP.builderMargin,
      cents: money.builderMarginCents,
      kind: "adjust",
      glyph: "+",
    });
  }
  terms.push(
    { key: "ex-gst", label: "Subtotal ex GST", help: SUMMARY_STEP_HELP.exGst, cents: money.exGstCents, kind: "primary", glyph: "=" },
    { key: "gst", label: "GST", help: SUMMARY_STEP_HELP.gst, cents: money.gstCents, kind: "adjust", glyph: "+" },
    { key: "total", label: "Total inc GST", help: SUMMARY_STEP_HELP.total, cents: money.totalCents, kind: "total", glyph: "=" },
  );
  return terms;
}

/**
 * The "Markup 0% · typical 10–15%" hint. It lives ONLY in the summary bar now,
 * and only when there is no line markup AND no builder margin at all.
 */
export function showZeroMarkupChip(money: EstimateMoneyCents): boolean {
  return money.costCents !== 0 && money.lineMarkupCents === 0 && money.builderMarginCents === 0;
}
