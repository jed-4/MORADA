/**
 * Revision compare (revamp §4.4, frame 6): what changed between two revisions
 * of one estimate.
 *
 * A revision is a COPY: its lines and groups get new ids and nothing records
 * which old row each came from. So rows are matched by where they sit and
 * what they're called: a group by its name under the same top-level group,
 * a line by (top-level group, sub-group path, parent line, name). Two lines
 * with the same key pair off in tree order. A renamed line therefore shows
 * as one removed and one added — the honest reading without a stored link.
 *
 * Money is the grid's: a line's Amount is lineMoneyCents (cost + line markup,
 * ex GST, before builder margin), an assembly line is the sum of its
 * sub-items, a group is the sum of every line under it at any depth, and the
 * KPIs are estimateMoneyCents — the summary bar's own figures. So group rows
 * + the builder-margin row add up to Ex GST on both sides.
 */
import { estimateMoneyCents, lineMoneyCents, type EstimateMoneyCents } from "./estimateMoney";
import type { EstimateItemSummaryInput } from "./pricing";
import { compareTreeRows, containerSiblings, type TreeGroup } from "./estimateTree";
import { formatCents } from "./money";

export interface CompareGroup extends TreeGroup { name: string }
export interface CompareLine extends EstimateItemSummaryInput {
  id: string;
  name: string;
  groupId?: string | null;
  parentItemId?: string | null;
  position?: string | null;
  order?: number | null;
  unitType?: string | null;
  allowance?: string | null;
}
export interface CompareSide {
  groups: CompareGroup[];
  lines: CompareLine[];
  projectMarkupPercent: number | null | undefined;
  taxRate: number | null | undefined;
  estimateId?: string;
  gstRule?: "once" | "frozen";
}

export type LineChange = "added" | "removed" | "changed" | "same";

export interface CompareLineRow {
  key: string;
  name: string;
  /** Sub-group path inside the top-level group, e.g. "Rough-in". Null at the top. */
  path: string | null;
  status: LineChange;
  oldCents: number | null;
  newCents: number | null;
  changeCents: number;
  /** What changed, e.g. "qty 1 · rate $5,550.00 → $6,200.00"; "new · PC" when added. */
  detail: string;
}

export interface CompareGroupRow {
  key: string;
  name: string;
  /** Outline number on the NEW side ("—" for Other items / removed groups). */
  number: string;
  status: "added" | "removed" | "changed" | "same";
  oldCents: number | null;
  newCents: number | null;
  changeCents: number;
  lines: CompareLineRow[];
}

export interface EstimateComparison {
  oldMoney: EstimateMoneyCents;
  newMoney: EstimateMoneyCents;
  groups: CompareGroupRow[];
  /** The builder-margin row (its own line, as in the summary bar). */
  margin: { oldPercent: number; newPercent: number; oldCents: number; newCents: number; changeCents: number };
  /** Counts: every line incl. sub-items; added / removed / changed are rows (an assembly is one row). */
  lines: { oldCount: number; newCount: number; added: number; removed: number; changed: number };
}

const norm = (s: string | null | undefined) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const OTHER = "\u0000other";

interface FlatLine { key: string; name: string; path: string | null; top: string; topName: string; line: CompareLine; cents: number }

/** Top-level lines (not sub-items) in tree order, each with its match key and Amount. */
function flatten(side: CompareSide): { lines: FlatLine[]; tops: Array<{ key: string; name: string; id: string }> } {
  const byParent = new Map<string, CompareLine[]>();
  for (const l of side.lines) if (l.parentItemId) {
    const list = byParent.get(l.parentItemId) ?? [];
    list.push(l);
    byParent.set(l.parentItemId, list);
  }
  const amount = (l: CompareLine): number => {
    const kids = byParent.get(l.id);
    if (kids?.length) return kids.reduce((s, k) => s + amount(k), 0);
    return lineMoneyCents(l, side.taxRate).amountCents;
  };

  const out: FlatLine[] = [];
  const tops: Array<{ key: string; name: string; id: string }> = [];
  const seen = new Map<string, number>();
  const pushLine = (l: CompareLine, top: string, topName: string, path: string[]) => {
    const base = [top, ...path.map(norm), norm(l.name)].join("\u0001");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    out.push({ key: `${base}\u0001${n}`, name: l.name, path: path.length ? path.join(" › ") : null, top, topName, line: l, cents: amount(l) });
  };
  const visited = new Set<string>();
  const walk = (groupId: string, top: string, topName: string, path: string[]) => {
    if (visited.has(groupId)) return;
    visited.add(groupId);
    for (const l of containerSiblings(side.lines, "line", groupId).sort(compareTreeRows)) pushLine(l, top, topName, path);
    for (const g of containerSiblings(side.groups, "group", groupId).sort(compareTreeRows)) walk(g.id, top, topName, [...path, g.name]);
  };
  const topSeen = new Map<string, number>();
  for (const g of containerSiblings(side.groups, "group", null).sort(compareTreeRows)) {
    const k = norm(g.name);
    const n = (topSeen.get(k) ?? 0) + 1;
    topSeen.set(k, n);
    const key = n === 1 ? k : `${k}#${n}`;
    tops.push({ key, name: g.name, id: g.id });
    walk(g.id, key, g.name, []);
  }
  // Ungrouped lines, and lines in a group the walk never reached (a broken
  // parent chain), still count — they're in the total.
  for (const l of side.lines.filter((x) => !x.parentItemId).sort(compareTreeRows)) {
    if (out.some((f) => f.line.id === l.id)) continue;
    pushLine(l, OTHER, "Other items", []);
  }
  return { lines: out, tops };
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const pct = (v: unknown) => `${Number(num(v).toFixed(2))}%`;
const money = (dollars: unknown) => formatCents(Math.round(num(dollars) * 100), { alwaysShowDecimals: true });
const qtyText = (v: unknown) => String(Number(num(v).toFixed(4)));
const allowanceShort = (a: string | null | undefined) => a === "Prime Cost" ? "PC" : a === "Provisional Sum" ? "PS" : "none";

/** The fields that changed on a matched line, in words. Empty when only sub-items moved its money. */
export function describeLineChange(a: CompareLine, b: CompareLine): string[] {
  const out: string[] = [];
  if (num(a.quantity) !== num(b.quantity)) out.push(`qty ${qtyText(a.quantity)} → ${qtyText(b.quantity)}`);
  if (norm(a.unitType) !== norm(b.unitType)) out.push(`unit ${a.unitType || "—"} → ${b.unitType || "—"}`);
  const aRate = a.unitCostIncTax ?? null;
  const bRate = b.unitCostIncTax ?? null;
  if (Math.abs(num(a.unitCostExTax) - num(b.unitCostExTax)) >= 0.005) out.push(`rate ${money(a.unitCostExTax)} → ${money(b.unitCostExTax)}`);
  else if ((aRate ?? 0) !== (bRate ?? 0) && Math.abs(num(aRate) - num(bRate)) >= 0.005) out.push(`rate inc GST ${money(aRate)} → ${money(bRate)}`);
  if (num(a.wastagePercent) !== num(b.wastagePercent)) out.push(`waste ${pct(a.wastagePercent)} → ${pct(b.wastagePercent)}`);
  if ((a.markupPercent ?? null) !== (b.markupPercent ?? null)) {
    out.push(`markup ${a.markupPercent == null ? "default" : pct(a.markupPercent)} → ${b.markupPercent == null ? "default" : pct(b.markupPercent)}`);
  }
  if (allowanceShort(a.allowance) !== allowanceShort(b.allowance)) out.push(`allowance ${allowanceShort(a.allowance)} → ${allowanceShort(b.allowance)}`);
  // A flat allowance carries its amount in priceIncTax — compare that too.
  if (!num(a.unitCostExTax) && !num(b.unitCostExTax) && Math.abs(num(a.priceIncTax) - num(b.priceIncTax)) >= 0.005) {
    out.push(`amount ${money(a.priceIncTax)} → ${money(b.priceIncTax)} inc GST`);
  }
  return out;
}

export function compareEstimates(oldSide: CompareSide, newSide: CompareSide): EstimateComparison {
  const A = flatten(oldSide);
  const B = flatten(newSide);
  const aByKey = new Map(A.lines.map((l) => [l.key, l]));
  const bByKey = new Map(B.lines.map((l) => [l.key, l]));

  const rowFor = (a: FlatLine | undefined, b: FlatLine | undefined): CompareLineRow => {
    const ref = (b ?? a)!;
    if (!a) {
      const tag = allowanceShort(b!.line.allowance);
      return { key: ref.key, name: ref.name, path: ref.path, status: "added", oldCents: null, newCents: b!.cents, changeCents: b!.cents, detail: tag === "none" ? "new" : `new · ${tag}` };
    }
    if (!b) return { key: ref.key, name: ref.name, path: ref.path, status: "removed", oldCents: a.cents, newCents: null, changeCents: -a.cents, detail: "" };
    const fields = describeLineChange(a.line, b.line);
    const moved = a.cents !== b.cents;
    const status: LineChange = fields.length || moved ? "changed" : "same";
    return {
      key: ref.key, name: ref.name, path: ref.path, status, oldCents: a.cents, newCents: b.cents, changeCents: b.cents - a.cents,
      detail: fields.length ? fields.join(" · ") : moved ? "sub-items changed" : "",
    };
  };

  // Group order: the new revision's, then groups only the old one had, then Other items.
  const topOrder: Array<{ key: string; name: string }> = [];
  const pushTop = (key: string, name: string) => { if (!topOrder.some((t) => t.key === key)) topOrder.push({ key, name }); };
  B.tops.forEach((t) => pushTop(t.key, t.name));
  A.tops.forEach((t) => pushTop(t.key, t.name));
  if ([...A.lines, ...B.lines].some((l) => l.top === OTHER)) pushTop(OTHER, "Other items");

  const newNumbers = new Map(B.tops.map((t, i) => [t.key, String(i + 1)]));
  const aTops = new Set(A.tops.map((t) => t.key));
  const bTops = new Set(B.tops.map((t) => t.key));

  const groups: CompareGroupRow[] = topOrder.map(({ key, name }) => {
    // Lines in the new side's order, each removed line placed after the line
    // that preceded it in the old revision.
    const rows: CompareLineRow[] = [];
    const bLines = B.lines.filter((l) => l.top === key);
    const aLines = A.lines.filter((l) => l.top === key);
    const placed = new Set<string>();
    const removedAfter = new Map<string | null, FlatLine[]>();
    let prevMatched: string | null = null;
    for (const a of aLines) {
      if (bByKey.has(a.key)) { prevMatched = a.key; continue; }
      const list = removedAfter.get(prevMatched) ?? [];
      list.push(a);
      removedAfter.set(prevMatched, list);
    }
    for (const a of removedAfter.get(null) ?? []) { rows.push(rowFor(a, undefined)); placed.add(a.key); }
    for (const b of bLines) {
      rows.push(rowFor(aByKey.get(b.key), b));
      for (const a of removedAfter.get(b.key) ?? []) { rows.push(rowFor(a, undefined)); placed.add(a.key); }
    }
    for (const a of aLines) if (!placed.has(a.key) && !bByKey.has(a.key)) rows.push(rowFor(a, undefined));

    const oldCents = aTops.has(key) || (key === OTHER && aLines.length) ? aLines.reduce((s, l) => s + l.cents, 0) : null;
    const newCents = bTops.has(key) || (key === OTHER && bLines.length) ? bLines.reduce((s, l) => s + l.cents, 0) : null;
    const status: CompareGroupRow["status"] =
      oldCents === null ? "added" : newCents === null ? "removed"
      : rows.some((r) => r.status !== "same") || oldCents !== newCents ? "changed" : "same";
    return {
      key, name, number: newNumbers.get(key) ?? "—", status,
      oldCents, newCents, changeCents: (newCents ?? 0) - (oldCents ?? 0), lines: rows,
    };
  });

  const oldMoney = estimateMoneyCents(oldSide.lines, { projectMarkupPercent: oldSide.projectMarkupPercent, taxRate: oldSide.taxRate, estimateId: oldSide.estimateId, gstRule: oldSide.gstRule });
  const newMoney = estimateMoneyCents(newSide.lines, { projectMarkupPercent: newSide.projectMarkupPercent, taxRate: newSide.taxRate, estimateId: newSide.estimateId, gstRule: newSide.gstRule });
  const allRows = groups.flatMap((g) => g.lines);
  return {
    oldMoney,
    newMoney,
    groups,
    margin: {
      oldPercent: oldMoney.builderMarginPercent,
      newPercent: newMoney.builderMarginPercent,
      oldCents: oldMoney.builderMarginCents,
      newCents: newMoney.builderMarginCents,
      changeCents: newMoney.builderMarginCents - oldMoney.builderMarginCents,
    },
    lines: {
      // Every line, sub-items included — the figure the estimate header shows.
      oldCount: oldSide.lines.length,
      newCount: newSide.lines.length,
      added: allRows.filter((r) => r.status === "added").length,
      removed: allRows.filter((r) => r.status === "removed").length,
      changed: allRows.filter((r) => r.status === "changed").length,
    },
  };
}

/** "+$18,442.70 (+3.8%)" style: the signed change, and its % of the old figure. */
export function signedCents(c: number): string {
  if (c === 0) return "±$0.00";
  return `${c > 0 ? "+" : "−"}${formatCents(Math.abs(c), { alwaysShowDecimals: true })}`;
}
export function signedPercentOf(change: number, base: number): string | null {
  if (!base) return null;
  const p = Math.round((change / base) * 1000) / 10;
  return `${p > 0 ? "+" : p < 0 ? "−" : "±"}${Math.abs(p)}%`;
}

/** The comparison as CSV rows, for "Export change summary". */
export function comparisonCsv(c: EstimateComparison, oldLabel: string, newLabel: string): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const d = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
  const rows: string[][] = [["Group", "Line", "Change type", oldLabel, newLabel, "Change", "What changed"]];
  for (const g of c.groups) {
    rows.push([g.name, "", g.status, d(g.oldCents), d(g.newCents), d(g.changeCents), ""]);
    for (const l of g.lines) {
      if (l.status === "same") continue;
      rows.push([g.name, l.path ? `${l.path} › ${l.name}` : l.name, l.status, d(l.oldCents), d(l.newCents), d(l.changeCents), l.detail]);
    }
  }
  rows.push(["Builder margin", "", "", d(c.margin.oldCents), d(c.margin.newCents), d(c.margin.changeCents), ""]);
  rows.push(["Ex GST", "", "", d(c.oldMoney.exGstCents), d(c.newMoney.exGstCents), d(c.newMoney.exGstCents - c.oldMoney.exGstCents), ""]);
  rows.push(["Total inc GST", "", "", d(c.oldMoney.totalCents), d(c.newMoney.totalCents), d(c.newMoney.totalCents - c.oldMoney.totalCents), ""]);
  return rows.map((r) => r.map(esc).join(",")).join("\n");
}
