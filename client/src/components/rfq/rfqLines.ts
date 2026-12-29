/** The scope table while it's being edited, and where its lines can come from. */
import type { EstimateGroup, EstimateItem, RfqItem } from "@shared/schema";
import { estimateLineToPOLine } from "@shared/estimateToPO";
import type { Cents } from "@shared/money";
import { rfqItemTotalCents } from "@shared/rfqSummary";
import { groupBySection } from "./RfqScopeTable";

export interface DraftLine {
  uid: string;
  /** Set once saved, so editing keeps the same line. */
  id?: string;
  description: string;
  quantity: number | null;
  unit: string;
  unitPrice: Cents | null;
  /** The estimate's exact total. Cleared as soon as quantity or price changes. */
  lineTotal: Cents | null;
  notes: string | null;
  estimateItemId: string | null;
  costCodeId: string | null;
}
export interface DraftSection { uid: string; name: string; lines: DraftLine[] }

export const newLine = (patch: Partial<DraftLine> = {}): DraftLine => ({
  uid: crypto.randomUUID(), description: "", quantity: null, unit: "", unitPrice: null, lineTotal: null, notes: null, estimateItemId: null, costCodeId: null, ...patch,
});
export const newSection = (name = "", lines: DraftLine[] = []): DraftSection => ({ uid: crypto.randomUUID(), name, lines });

export const isBlank = (l: DraftLine) => !l.description.trim() && l.unitPrice === null && !l.id;
export const lineTotal = (l: DraftLine): Cents | null =>
  rfqItemTotalCents({ quantity: l.quantity === null ? null : String(l.quantity), unitPrice: l.unitPrice, lineTotal: l.lineTotal });
export const sumLines = (lines: DraftLine[]): Cents => lines.reduce((n, l) => n + (lineTotal(l) ?? 0), 0);

export function sectionsFromItems(items: RfqItem[]): DraftSection[] {
  const out = groupBySection(items).map((g) => newSection(g.name, g.items.map((i) => newLine({
    id: i.id, description: i.description, quantity: i.quantity === null ? null : Number(i.quantity), unit: i.unit ?? "", unitPrice: i.unitPrice,
    lineTotal: i.lineTotal, notes: i.notes, estimateItemId: i.estimateItemId, costCodeId: i.costCodeId,
  }))));
  return out.length ? out : [newSection("", [newLine()])];
}

export function itemsFromSections(sections: DraftSection[]) {
  return sections.flatMap((s) => s.lines.filter((l) => !isBlank(l)).map((l) => ({
    ...(l.id ? { id: l.id } : {}), section: s.name.trim() || null, description: l.description.trim(), quantity: l.quantity, unit: l.unit.trim() || null,
    unitPrice: l.unitPrice, lineTotal: l.lineTotal, notes: l.notes, estimateItemId: l.estimateItemId, costCodeId: l.costCodeId,
  }))).map((item, displayOrder) => ({ ...item, displayOrder }));
}

/** Add lines to the sections with the same names, making the ones that aren't there. */
export function mergeSections(current: DraftSection[], added: DraftSection[]): DraftSection[] {
  const next = current.map((s) => ({ ...s, lines: s.lines.filter((l) => !isBlank(l)) }));
  for (const a of added) {
    const at = next.findIndex((s) => s.name.trim().toLowerCase() === a.name.trim().toLowerCase());
    if (at >= 0) next[at] = { ...next[at], lines: [...next[at].lines, ...a.lines] };
    else next.push(a);
  }
  // Keep a heading someone has typed; drop only the untouched starting one.
  return next.filter((s) => s.lines.length || s.name.trim());
}

/** The estimate's priceable lines, under their group names, in the estimate's order. */
export function estimateSections(items: EstimateItem[], groups: EstimateGroup[]): { name: string; items: EstimateItem[] }[] {
  // An assembly holds no cost itself; its parts do.
  const parents = new Set(items.map((i) => i.parentItemId).filter(Boolean));
  const byId = new Map(items.map((i) => [i.id, i]));
  const top = (i: EstimateItem): EstimateItem => (i.parentItemId && byId.has(i.parentItemId) ? top(byId.get(i.parentItemId)!) : i);
  const lines = items.filter((i) => !parents.has(i.id))
    .sort((a, b) => (top(a).order ?? 0) - (top(b).order ?? 0) || (a.order ?? 0) - (b.order ?? 0));
  const out: { name: string; items: EstimateItem[] }[] = [];
  const inGroup = (id: string | null) => lines.filter((l) => (top(l).groupId ?? null) === id);
  const walk = (parent: string | null) => {
    for (const g of groups.filter((x) => (x.parentGroupId ?? null) === parent).sort((a, b) => a.order - b.order)) {
      const own = inGroup(g.id);
      if (own.length) out.push({ name: g.name, items: own });
      walk(g.id);
    }
  };
  walk(null);
  const loose = inGroup(null);
  if (loose.length) out.push({ name: "", items: loose });
  return out;
}

/** Our cost for the line, ex GST: what a supplier's price is measured against. No markup. */
export function lineFromEstimate(item: EstimateItem): DraftLine {
  const line = estimateLineToPOLine(item, "exclusive");
  return newLine({
    description: line.description, quantity: Number(line.quantity), unit: line.unit, unitPrice: line.unitPrice, lineTotal: line.total, estimateItemId: item.id,
  });
}

// ── arriving from the estimate page with lines already ticked ──
const PREFILL = "rfq_prefill";
export function setRfqPrefill(items: EstimateItem[], groups: EstimateGroup[], selected: Set<string>) {
  // Ticking an assembly means its parts.
  const wanted = (i: EstimateItem) => selected.has(i.id) || (!!i.parentItemId && selected.has(i.parentItemId));
  const sections = estimateSections(items, groups)
    .map((s) => newSection(s.name, s.items.filter(wanted).map(lineFromEstimate))).filter((s) => s.lines.length);
  sessionStorage.setItem(PREFILL, JSON.stringify(sections));
}
/** Read when the page opens with ?from=estimate; left in place so a refresh keeps the lines. */
export function readRfqPrefill(): DraftSection[] {
  try { return JSON.parse(sessionStorage.getItem(PREFILL) ?? "[]"); } catch { return []; }
}
