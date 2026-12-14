/**
 * Hidden margin on allowances — the client-facing split of an estimate's price.
 *
 * THE PROBLEM. A proposal prints group subtotals with the builder's margin
 * spread through every line, and it prints an Allowances table at the bare
 * allowance (no markup, no margin). Put the two side by side and the margin can
 * be backed out: "Kitchen allowance $40,000" sitting in a group that adds
 * $50,000 tells the client the builder makes $10,000 on that allowance.
 *
 * THE FIX. With the estimate's `hideAllowanceMargin` switch on, a line that
 * hides its margin (by default every Prime Cost / Provisional Sum line; each
 * line can override) is shown to the client at its allowance value — cost + GST,
 * the same figure the Allowances table prints. The markup and margin it would
 * have carried are moved, pro rata by sell value, onto the other lines (only
 * those in groups that receive margin). Nothing else changes:
 *
 *  - THE ESTIMATE IS STILL THE MONEY TRUTH. The grand total, GST and the
 *    builder's margin $ are `computeEstimateSummary`'s, untouched. Only the
 *    client-facing split between lines moves, and the parts are made to sum to
 *    the estimate's own total EXACTLY, to the cent, in both ex- and inc-GST.
 *  - Internal figures (budget, cost, true sell per line) never read this.
 *
 * Allocation is done in integer cents with the largest-remainder method, so no
 * cent is created or lost. Ex- and inc-GST are allocated independently against
 * their own totals, the same way the estimate total itself is reported.
 *
 * Optional rounding (`roundRedistributedGroups`): every group that receives
 * margin is rounded to a whole dollar, and the cents left over go into the
 * largest receiving group, so the total still ties to the cent.
 */
import { computeEstimateSummary, type EstimateItemSummaryInput } from "./pricing";
import { allowanceLineAmounts, clientLineAmounts, collectHiddenGroupIds } from "./proposalTotals";
import { dollarsToCents, type Cents } from "./money";

export const HIDE_MARGIN_ALLOWANCE_TYPES = new Set(["Prime Cost", "Provisional Sum"]);

export interface HiddenMarginItemInput extends EstimateItemSummaryInput {
  id: string;
  groupId?: string | null;
  /** "None" | "Prime Cost" | "Provisional Sum". */
  allowance?: string | null;
  /** Per-line override. Null = default: hide on PC/PS lines, show elsewhere. */
  hideMargin?: boolean | null;
}

export interface HiddenMarginGroupInput {
  id: string;
  parentGroupId?: string | null;
  /** False = this group (and everything under it) takes no redistributed margin. */
  receivesMargin?: boolean | null;
  /** Hidden groups take no redistributed margin — the client can't see them. */
  proposalVisible?: boolean | null;
}

export interface HiddenMarginOptions {
  hideAllowanceMargin?: boolean | null;
  roundRedistributedGroups?: boolean | null;
  projectMarkupPercent: number | null | undefined;
  taxRate: number | null | undefined;
  estimateId?: string;
  /** Decides the GST rule — see gstRuleFor in shared/pricing.ts. */
  gstRule?: "once" | "frozen";
}

export interface ClientLineValue {
  /** What the client sees for this line. */
  exTaxCents: Cents;
  incTaxCents: Cents;
  /** The line's true sell (line markup + its share of the builder's margin). */
  trueExTaxCents: Cents;
  trueIncTaxCents: Cents;
  /** client − true. Negative on a hiding line, positive on a receiving one. */
  redistributedExTaxCents: Cents;
  redistributedIncTaxCents: Cents;
  hidesMargin: boolean;
  receivesMargin: boolean;
}

export type HiddenMarginInactiveReason = "off" | "nothing-to-hide" | "no-receiving-lines";

export interface ClientLineValues {
  /** True when the client split differs from the true split. */
  active: boolean;
  inactiveReason: HiddenMarginInactiveReason | null;
  lines: Map<string, ClientLineValue>;
  /** Margin moved off hiding lines (the sum of their negative redistribution). */
  movedExTaxCents: Cents;
  movedIncTaxCents: Cents;
  /** The estimate's own total — the client lines sum to exactly this when active. */
  totalExTaxCents: Cents;
  totalIncTaxCents: Cents;
}

/** Does this line hide its margin from the client (before the estimate switch)? */
export function lineHidesMargin(item: Pick<HiddenMarginItemInput, "allowance" | "hideMargin">): boolean {
  if (item.hideMargin === true) return true;
  if (item.hideMargin === false) return false;
  return HIDE_MARGIN_ALLOWANCE_TYPES.has(String(item.allowance ?? "None"));
}

/** Group ids that take no redistributed margin: opted out, or hidden, directly or via an ancestor. */
export function collectNonReceivingGroupIds(groups: HiddenMarginGroupInput[]): Set<string> {
  const out = collectHiddenGroupIds(groups);
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const group of groups) {
    let cursor: HiddenMarginGroupInput | undefined = group;
    let hops = 0;
    while (cursor && hops <= groups.length) {
      if (cursor.receivesMargin === false) {
        out.add(group.id);
        break;
      }
      cursor = cursor.parentGroupId ? byId.get(cursor.parentGroupId) : undefined;
      hops++;
    }
  }
  return out;
}

/**
 * Split `amount` cents across `weights` in proportion, exactly (largest
 * remainder). Weights must be positive. Returns integer cents summing to amount.
 */
export function allocateCents(amount: Cents, weights: number[]): Cents[] {
  const total = weights.reduce((s, w) => s + w, 0);
  if (weights.length === 0) return [];
  if (total <= 0) {
    const out = weights.map(() => 0);
    out[0] = amount;
    return out;
  }
  const raw = weights.map((w) => (amount * w) / total);
  const floors = raw.map((r) => Math.floor(r));
  let left = amount - floors.reduce((s, f) => s + f, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) floors[order[k].i] += 1;
  return floors;
}

const roundToDollar = (cents: Cents): Cents => Math.round(cents / 100) * 100;

export function computeClientLineValues(
  items: HiddenMarginItemInput[],
  groups: HiddenMarginGroupInput[],
  options: HiddenMarginOptions,
): ClientLineValues {
  const summary = computeEstimateSummary(items, {
    projectMarkupPercent: options.projectMarkupPercent,
    taxRate: options.taxRate,
    estimateId: options.estimateId,
    gstRule: options.gstRule,
  });
  const totalExTaxCents = dollarsToCents(summary.totalExTax);
  const totalIncTaxCents = dollarsToCents(summary.total);
  const amountOpts = { projectMarkupPercent: options.projectMarkupPercent, taxRate: options.taxRate };
  const nonReceiving = collectNonReceivingGroupIds(groups);

  type Row = {
    id: string;
    groupKey: string;
    trueEx: Cents;
    trueInc: Cents;
    hides: boolean;
    allowEx: Cents;
    allowInc: Cents;
    receives: boolean;
  };
  const rows: Row[] = items.map((item) => {
    const t = clientLineAmounts(item, amountOpts);
    const trueEx = dollarsToCents(t.exTax);
    const trueInc = dollarsToCents(t.incTax);
    const hides = lineHidesMargin(item);
    const a = hides ? allowanceLineAmounts(item, { taxRate: options.taxRate }) : null;
    const allowEx = a ? dollarsToCents(a.exTax) : trueEx;
    const allowInc = a ? dollarsToCents(a.incTax) : trueInc;
    const inBlockedGroup = !!item.groupId && nonReceiving.has(item.groupId);
    return {
      id: item.id,
      groupKey: item.groupId ?? "",
      trueEx,
      trueInc,
      hides,
      allowEx,
      allowInc,
      receives: !hides && !inBlockedGroup && trueInc > 0 && trueEx > 0,
    };
  });

  const identity = (reason: HiddenMarginInactiveReason): ClientLineValues => ({
    active: false,
    inactiveReason: reason,
    lines: new Map(
      rows.map((r) => [
        r.id,
        {
          exTaxCents: r.trueEx,
          incTaxCents: r.trueInc,
          trueExTaxCents: r.trueEx,
          trueIncTaxCents: r.trueInc,
          redistributedExTaxCents: 0,
          redistributedIncTaxCents: 0,
          hidesMargin: r.hides,
          receivesMargin: false,
        },
      ]),
    ),
    movedExTaxCents: 0,
    movedIncTaxCents: 0,
    totalExTaxCents,
    totalIncTaxCents,
  });

  if (!options.hideAllowanceMargin) return identity("off");
  const hiding = rows.filter((r) => r.hides && r.trueInc !== r.allowInc);
  if (hiding.length === 0) return identity("nothing-to-hide");
  const receivers = rows.filter((r) => r.receives);
  if (receivers.length === 0) return identity("no-receiving-lines");

  // One basis at a time: the client lines must sum to that basis's total.
  const allocate = (basis: "ex" | "inc"): Map<string, Cents> => {
    const tru = (r: Row) => (basis === "ex" ? r.trueEx : r.trueInc);
    const allow = (r: Row) => (basis === "ex" ? r.allowEx : r.allowInc);
    const total = basis === "ex" ? totalExTaxCents : totalIncTaxCents;
    const out = new Map<string, Cents>();
    let fixed = 0;
    for (const r of rows) {
      if (r.receives) continue;
      const v = r.hides ? allow(r) : tru(r);
      out.set(r.id, v);
      fixed += v;
    }
    const shares = allocateCents(total - fixed, receivers.map(tru));
    receivers.forEach((r, i) => out.set(r.id, shares[i]));

    if (options.roundRedistributedGroups) {
      // Round each receiving group to a whole dollar via its largest receiving line.
      const groupSum = new Map<string, Cents>();
      for (const r of rows) groupSum.set(r.groupKey, (groupSum.get(r.groupKey) ?? 0) + out.get(r.id)!);
      const largestLine = new Map<string, Row>();
      for (const r of receivers) {
        const cur = largestLine.get(r.groupKey);
        if (!cur || out.get(r.id)! > out.get(cur.id)!) largestLine.set(r.groupKey, r);
      }
      let drift = 0;
      for (const [key, line] of Array.from(largestLine.entries())) {
        const sum = groupSum.get(key)!;
        const delta = roundToDollar(sum) - sum;
        out.set(line.id, out.get(line.id)! + delta);
        groupSum.set(key, sum + delta);
        drift += delta;
      }
      // The cents rounding created go back into the largest receiving group.
      if (drift !== 0) {
        let biggest: string | null = null;
        for (const key of Array.from(largestLine.keys())) {
          if (biggest === null || groupSum.get(key)! > groupSum.get(biggest)!) biggest = key;
        }
        const line = largestLine.get(biggest!)!;
        out.set(line.id, out.get(line.id)! - drift);
      }
    }
    return out;
  };

  const ex = allocate("ex");
  const inc = allocate("inc");
  const lines = new Map<string, ClientLineValue>();
  let movedEx = 0;
  let movedInc = 0;
  for (const r of rows) {
    const e = ex.get(r.id)!;
    const i = inc.get(r.id)!;
    if (r.hides) {
      movedEx += r.trueEx - e;
      movedInc += r.trueInc - i;
    }
    lines.set(r.id, {
      exTaxCents: e,
      incTaxCents: i,
      trueExTaxCents: r.trueEx,
      trueIncTaxCents: r.trueInc,
      redistributedExTaxCents: e - r.trueEx,
      redistributedIncTaxCents: i - r.trueInc,
      hidesMargin: r.hides,
      receivesMargin: r.receives,
    });
  }
  return {
    active: true,
    inactiveReason: null,
    lines,
    movedExTaxCents: movedEx,
    movedIncTaxCents: movedInc,
    totalExTaxCents,
    totalIncTaxCents,
  };
}
