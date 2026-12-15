/**
 * The estimate's two read-only views (revamp §4.2, Figma frames 3a / 3b):
 *
 *  - SCOPE: what is and isn't included, no prices. Safe to hand to a trade.
 *  - CLIENT: the client-facing document. Section totals have the builder's
 *    margin folded in and sum EXACTLY to the estimate's Ex GST, then Subtotal,
 *    GST, Total and an allowances note.
 *
 * Pure — no React — so both are tested with tsx.
 *
 * Money rules (see morada-money-rules / feedback-estimate-is-money-truth):
 *  - Per-line client values come from computeClientLineValues, the same split
 *    the proposal prints (hidden margin included). Nothing is re-derived here.
 *  - The eye hides ROWS, never money. A hidden line's money stays in its
 *    section; a hidden or ungrouped section's money goes to "Other items", so
 *    the sections still add up to the subtotal.
 *  - Integer cents only. When per-line rounding leaves the sections a cent or
 *    two off Ex GST, the difference is shared out by largest remainder.
 */
import { htmlToLinesText, plainName } from "./notePreview";
import { allowanceLineAmounts, collectHiddenGroupIds, lineAppearsOnProposal } from "./proposalTotals";
import { allocateCents, computeClientLineValues, type HiddenMarginItemInput } from "./hiddenMargin";
import { dollarsToCents, type Cents } from "./money";
import { compareTreeRows, containerSiblings, outlineNumbers, type TreeGroup } from "./estimateTree";

// ───────────────────────────── shared inputs ─────────────────────────────

export interface ViewGroup extends TreeGroup {
  name: string;
  description?: string | null;
  proposalVisible?: boolean | null;
  receivesMargin?: boolean | null;
}

export interface ViewLine extends HiddenMarginItemInput {
  name: string;
  description?: string | null;
  unitType?: string | null;
  /** "Labour", "Material"… — labour keeps its own unit (round 3 §19). */
  type?: string | null;
  parentItemId?: string | null;
  position?: string | null;
  order?: number | null;
  /** Proposal display mode: 'empty' | 'price' | 'included' | 'excluded' (null = price). */
  shownAs?: string | null;
  proposalVisible?: boolean | null;
}

export type EstimateViewMode = "pricing" | "scope" | "client";

export const ESTIMATE_VIEW_TABS: { id: EstimateViewMode; label: string; hint: string }[] = [
  { id: "pricing", label: "Pricing", hint: "" },
  { id: "scope", label: "Scope", hint: "What is and isn't included — no prices, safe to share with trades" },
  { id: "client", label: "Client", hint: "Client-facing preview — the figures the proposal prints" },
];

const UNIT_LABELS: Record<string, [string, string]> = {
  each: ["item", "items"],
  ea: ["item", "items"],
  item: ["item", "items"],
  m2: ["m²", "m²"],
  "m²": ["m²", "m²"],
  m3: ["m³", "m³"],
  "m³": ["m³", "m³"],
  lm: ["lm", "lm"],
  m: ["m", "m"],
  hr: ["hr", "hrs"],
  hrs: ["hr", "hrs"],
  hour: ["hr", "hrs"],
  day: ["day", "days"],
  set: ["set", "sets"],
  lot: ["lot", "lots"],
  week: ["week", "weeks"],
  weeks: ["week", "weeks"],
  month: ["month", "months"],
  months: ["month", "months"],
};

/**
 * "3 each", "19 m²", "2.5 hrs". Round 3 §19: no quantity reads "—".
 * Round 5 §23: the line's OWN unit, everywhere — "each" / "ea" stay what
 * was typed, never rewritten to "items" (that made one labour line read
 * "24 items" beside others reading "each"). Measurement and time units are
 * tidied (m2 → m², 1 hr / 2 hrs). No unit → the number alone.
 * `lineType` is kept for callers; it no longer changes the answer.
 */
export function formatQty(quantity: number | null | undefined, unitType: string | null | undefined, _lineType?: string | null): string {
  const q = Number(quantity ?? 0);
  if (!Number.isFinite(q) || q === 0) return "—";
  const n = Number.isInteger(q) ? String(q) : String(Math.round(q * 100) / 100);
  const key = String(unitType ?? "").trim();
  if (!key) return n;
  const labels = UNIT_LABELS[key.toLowerCase()];
  if (!labels || labels[1] === "items") return `${n} ${key}`;
  return `${n} ${q === 1 ? labels[0] : labels[1]}`;
}

// ───────────────────────────── scope view ─────────────────────────────

export type ScopeTag = "included" | "excluded" | "pc" | "ps";

export const SCOPE_TAG_LABEL: Record<ScopeTag, string> = {
  included: "Included",
  excluded: "Excluded",
  pc: "PC",
  ps: "PS",
};

/**
 * Tags for one line (frame 3a). Excluded wins outright. A Provisional Sum is
 * an estimate of work not yet defined, so it reads "PS" alone; a Prime Cost
 * item is included at an allowance, so it reads "Included · PC".
 */
export function scopeTags(item: { shownAs?: string | null; allowance?: string | null }): ScopeTag[] {
  if (item.shownAs === "excluded") return ["excluded"];
  if (item.allowance === "Provisional Sum") return ["ps"];
  if (item.allowance === "Prime Cost") return ["included", "pc"];
  return ["included"];
}

export type ScopeRow =
  | { kind: "section"; id: string; number: string; name: string; itemCount: number }
  | { kind: "subgroup"; id: string; number: string; name: string; depth: number }
  | {
      kind: "line";
      id: string;
      number: string;
      name: string;
      description: string | null;
      qty: string;
      tags: ScopeTag[];
      depth: number;
    };

export interface ScopeSummary {
  lineCount: number;
  exclusionCount: number;
  allowanceCount: number;
}

/**
 * Every row of the scope view in tree order: a section header per top-level
 * group, then its lines, then its sub-groups (each with their own lines), with
 * outline numbers like 5.2.1. Top-level numbers match the grid's # column;
 * below that one counter runs through lines and sub-groups together. Lines
 * with no group come last under "Other items".
 */
export function buildScopeRows(groups: ViewGroup[], lines: ViewLine[]): { rows: ScopeRow[]; summary: ScopeSummary } {
  const numbers = outlineNumbers(groups);
  const rows: ScopeRow[] = [];
  const childrenOf = (parentItemId: string) =>
    lines.filter((l) => l.parentItemId === parentItemId).sort(compareTreeRows);

  const countUnder = (groupId: string, seen = new Set<string>()): number => {
    if (seen.has(groupId)) return 0;
    seen.add(groupId);
    let n = lines.filter((l) => l.groupId === groupId).length;
    for (const g of containerSiblings(groups, "group", groupId)) n += countUnder(g.id, seen);
    return n;
  };

  const pushLine = (l: ViewLine, number: string, depth: number) => {
    const tags = scopeTags(l);
    rows.push({
      kind: "line",
      id: l.id,
      number,
      name: plainName(l.name),
      description: htmlToLinesText(l.description) || null,
      qty: tags[0] === "excluded" ? "—" : formatQty(l.quantity, l.unitType, l.type),
      tags,
      depth,
    });
    childrenOf(l.id).forEach((c, i) => pushLine(c, `${number}.${i + 1}`, depth + 1));
  };

  // One counter per container, in display order (lines, then sub-groups), so
  // a group holding both never gives a line and a sub-group the same number.
  const walk = (groupId: string, prefix: string, depth: number, seen: Set<string>) => {
    if (seen.has(groupId)) return;
    seen.add(groupId);
    let k = 0;
    for (const l of containerSiblings(lines, "line", groupId)) pushLine(l, `${prefix}.${++k}`, depth);
    for (const sub of containerSiblings(groups, "group", groupId)) {
      const n = `${prefix}.${++k}`;
      rows.push({ kind: "subgroup", id: sub.id, number: n, name: plainName((sub as ViewGroup).name), depth });
      walk(sub.id, n, depth + 1, seen);
    }
  };

  const seen = new Set<string>();
  for (const top of containerSiblings(groups, "group", null)) {
    const n = numbers.get(top.id) ?? "";
    rows.push({ kind: "section", id: top.id, number: n, name: plainName((top as ViewGroup).name), itemCount: countUnder(top.id) });
    walk(top.id, n, 0, seen);
  }

  const ungrouped = containerSiblings(lines, "line", null);
  if (ungrouped.length) {
    rows.push({ kind: "section", id: "__ungrouped", number: "—", name: "Other items", itemCount: ungrouped.length });
    ungrouped.forEach((l, i) => pushLine(l, String(i + 1), 0));
  }

  let lineCount = 0;
  let exclusionCount = 0;
  let allowanceCount = 0;
  for (const l of lines) {
    lineCount++;
    if (l.shownAs === "excluded") exclusionCount++;
    else if (l.allowance === "Prime Cost" || l.allowance === "Provisional Sum") allowanceCount++;
  }
  return { rows, summary: { lineCount, exclusionCount, allowanceCount } };
}

// ───────────────────────────── client view ─────────────────────────────

export interface ClientDocLine {
  id: string;
  name: string;
  qty: string;
  exTaxCents: Cents;
  /** "Included" / "Excluded" in place of a price (the line's Shown As). */
  priceLabel: string | null;
}

export interface ClientDocSection {
  id: string;
  number: string;
  name: string;
  description: string | null;
  /** Builder margin folded in. Σ sections = subtotalExTaxCents exactly. */
  exTaxCents: Cents;
  /** Lines the client may see (eye on, group visible). */
  lines: ClientDocLine[];
}

export interface ClientDocument {
  sections: ClientDocSection[];
  subtotalExTaxCents: Cents;
  gstCents: Cents;
  totalCents: Cents;
  allowances: { count: number; pcIncTaxCents: Cents; psIncTaxCents: Cents };
}

export interface ClientDocOptions {
  projectMarkupPercent: number | null | undefined;
  taxRate: number | null | undefined;
  hideAllowanceMargin?: boolean | null;
  roundRedistributedGroups?: boolean | null;
  estimateId?: string;
  gstRule?: "once" | "frozen";
}

/**
 * The client document. Each top-level group is one section; its total is the
 * sum of the client value of every line under it, at any depth.
 */
export function buildClientDocument(groups: ViewGroup[], lines: ViewLine[], opts: ClientDocOptions): ClientDocument {
  const values = computeClientLineValues(lines, groups, opts);
  const subtotal = values.totalExTaxCents;
  const total = values.totalIncTaxCents;
  const hiddenGroups = collectHiddenGroupIds(groups);
  const numbers = outlineNumbers(groups);
  const byId = new Map(groups.map((g) => [g.id, g]));

  /** The top-level ancestor of a group (cycle-safe). */
  const topOf = (groupId: string): string | null => {
    let cur = byId.get(groupId);
    let hops = 0;
    while (cur?.parentGroupId && hops <= groups.length) {
      const next = byId.get(cur.parentGroupId);
      if (!next) break;
      cur = next;
      hops++;
    }
    return cur?.id ?? null;
  };

  const OTHER = "__other";
  const sums = new Map<string, Cents>();
  const shown = new Map<string, ClientDocLine[]>();
  const parentIds = new Set(lines.filter((l) => l.parentItemId).map((l) => l.parentItemId as string));

  for (const l of lines) {
    const top = l.groupId ? topOf(l.groupId) : null;
    const key = top && !hiddenGroups.has(top) ? top : OTHER;
    const cents = values.lines.get(l.id)?.exTaxCents ?? 0;
    sums.set(key, (sums.get(key) ?? 0) + cents);
    // A line row is printed when the client may see it. Assembly components
    // roll up into their parent line rather than printing on their own.
    if (!l.parentItemId && lineAppearsOnProposal(l, hiddenGroups)) {
      const arr = shown.get(key) ?? [];
      const own = cents + lines
        .filter((c) => c.parentItemId === l.id)
        .reduce((s, c) => s + (values.lines.get(c.id)?.exTaxCents ?? 0), 0);
      arr.push({
        id: l.id,
        name: plainName(l.name),
        qty: formatQty(l.quantity, l.unitType, l.type),
        exTaxCents: parentIds.has(l.id) ? own : cents,
        priceLabel: l.shownAs === "included" ? "Included" : l.shownAs === "excluded" ? "Excluded" : null,
      });
      shown.set(key, arr);
    }
  }

  const tops = containerSiblings(groups, "group", null).filter((g) => !hiddenGroups.has(g.id)) as ViewGroup[];
  const sections: ClientDocSection[] = tops
    .filter((g) => sums.has(g.id))
    .map((g) => ({
      id: g.id,
      number: numbers.get(g.id) ?? "",
      name: plainName(g.name),
      description: htmlToLinesText(g.description) || null,
      exTaxCents: sums.get(g.id) ?? 0,
      lines: orderLines(shown.get(g.id) ?? [], lines),
    }));
  if (sums.has(OTHER)) {
    sections.push({
      id: OTHER,
      number: "",
      name: "Other items",
      description: null,
      exTaxCents: sums.get(OTHER) ?? 0,
      lines: orderLines(shown.get(OTHER) ?? [], lines),
    });
  }

  // Tie the sections to the subtotal to the cent.
  const drift = subtotal - sections.reduce((s, x) => s + x.exTaxCents, 0);
  if (drift !== 0 && sections.length) {
    const weights = sections.map((s) => Math.max(s.exTaxCents, 0));
    const shares = allocateCents(drift, weights.some((w) => w > 0) ? weights : sections.map(() => 1));
    sections.forEach((s, i) => { s.exTaxCents += shares[i]; });
  }

  let count = 0;
  let pc = 0;
  let ps = 0;
  for (const l of lines) {
    if (l.shownAs === "excluded") continue;
    if (l.allowance !== "Prime Cost" && l.allowance !== "Provisional Sum") continue;
    count++;
    const inc = dollarsToCents(allowanceLineAmounts(l, { taxRate: opts.taxRate }).incTax);
    if (l.allowance === "Prime Cost") pc += inc;
    else ps += inc;
  }

  return {
    sections,
    subtotalExTaxCents: subtotal,
    gstCents: total - subtotal,
    totalCents: total,
    allowances: { count, pcIncTaxCents: pc, psIncTaxCents: ps },
  };
}

/** Lines in tree order (group by group, position within), for printing. */
function orderLines(printed: ClientDocLine[], all: ViewLine[]): ClientDocLine[] {
  const rank = new Map<string, number>();
  [...all].sort(compareTreeRows).forEach((l, i) => rank.set(l.id, i));
  return [...printed].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
}
