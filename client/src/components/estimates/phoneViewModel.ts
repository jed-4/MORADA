/**
 * The phone viewer's rows (revamp §4.5, frame 7): top-level groups with their
 * totals, each opening to line cards. Money is the grid's — lineMoneyCents per
 * line (an assembly = Σ its sub-items), a group = every line under it at any
 * depth — so the phone and the desktop grid can't disagree.
 */
import { lineMoneyCents } from "@shared/estimateMoney";
import type { EstimateItemSummaryInput } from "@shared/pricing";
import { compareTreeRows, containerSiblings, type TreeGroup } from "@shared/estimateTree";
import { formatQty } from "@shared/estimateViews";
import { formatCents } from "@shared/money";
import { plainName } from "@shared/notePreview";
import { groupCountLabel } from "./panelModel";

export interface PhoneGroupIn extends TreeGroup { name: string }
export interface PhoneLineIn extends EstimateItemSummaryInput {
  id: string;
  name: string;
  groupId?: string | null;
  parentItemId?: string | null;
  position?: string | null;
  order?: number | null;
  unitType?: string | null;
  type?: string | null;
  allowance?: string | null;
}

export interface PhoneLine {
  id: string;
  name: string;
  /** Sub-group the line sits in, under the top-level group. Null at the top. */
  path: string | null;
  cents: number;
  /** "19 m² × $90.91 · 20% markup"; "Sum of 3 sub-items" for an assembly; "Fixed amount" for a flat line. */
  detail: string;
  tag: "PC" | "PS" | null;
}

export interface PhoneGroup {
  id: string;
  number: string;
  name: string;
  itemCount: number;
  /** Desktop's wording (round 3 §21): "4 items · 1 subgroup" — the group's own lines and sub-groups. */
  countLabel: string;
  cents: number;
  lines: PhoneLine[];
}

export function buildPhoneGroups(groups: PhoneGroupIn[], lines: PhoneLineIn[], taxRate: number | null | undefined): PhoneGroup[] {
  const kids = new Map<string, PhoneLineIn[]>();
  for (const l of lines) if (l.parentItemId) {
    const list = kids.get(l.parentItemId) ?? [];
    list.push(l);
    kids.set(l.parentItemId, list);
  }
  const amount = (l: PhoneLineIn): number => {
    const k = kids.get(l.id);
    return k?.length ? k.reduce((s, c) => s + amount(c), 0) : lineMoneyCents(l, taxRate).amountCents;
  };
  const card = (l: PhoneLineIn, path: string | null): PhoneLine => {
    const k = kids.get(l.id);
    const m = lineMoneyCents(l, taxRate);
    let detail: string;
    if (k?.length) detail = `Sum of ${k.length} sub-item${k.length === 1 ? "" : "s"}`;
    else if (!m.priced) detail = "Fixed amount";
    else {
      const rate = formatCents(Math.round(Number(l.unitCostExTax ?? 0) * 100), { alwaysShowDecimals: true });
      const parts = [`${formatQty(l.quantity, l.unitType, l.type)} × ${rate}`];
      if (Number(l.wastagePercent ?? 0)) parts.push(`${Number(l.wastagePercent)}% waste`);
      if (Number(l.markupPercent ?? 0)) parts.push(`${Number(l.markupPercent)}% markup`);
      detail = parts.join(" · ");
    }
    const tag = l.allowance === "Prime Cost" ? "PC" : l.allowance === "Provisional Sum" ? "PS" : null;
    return { id: l.id, name: plainName(l.name), path, cents: amount(l), detail, tag };
  };

  const out: PhoneGroup[] = [];
  const placed = new Set<string>();
  const tops = containerSiblings(groups, "group", null).sort(compareTreeRows);
  tops.forEach((g, i) => {
    const rows: PhoneLine[] = [];
    const seen = new Set<string>();
    const walk = (groupId: string, path: string[]) => {
      if (seen.has(groupId)) return;
      seen.add(groupId);
      for (const l of containerSiblings(lines, "line", groupId).sort(compareTreeRows)) {
        rows.push(card(l, path.length ? path.join(" › ") : null));
        placed.add(l.id);
      }
      for (const sub of containerSiblings(groups, "group", groupId).sort(compareTreeRows)) walk(sub.id, [...path, plainName((sub as PhoneGroupIn).name)]);
    };
    walk(g.id, []);
    const countLabel = groupCountLabel(
      containerSiblings(lines, "line", g.id).length,
      containerSiblings(groups, "group", g.id).length,
    );
    out.push({ id: g.id, number: String(i + 1), name: plainName(g.name), itemCount: rows.length, countLabel, cents: rows.reduce((s, r) => s + r.cents, 0), lines: rows });
  });
  // Ungrouped lines (and any in a group the walk never reached) are in the
  // total, so they get a section too.
  const rest = lines.filter((l) => !l.parentItemId && !placed.has(l.id)).sort(compareTreeRows).map((l) => card(l, null));
  if (rest.length) out.push({ id: "__other", number: "—", name: "Other items", itemCount: rest.length, countLabel: groupCountLabel(rest.length, 0), cents: rest.reduce((s, r) => s + r.cents, 0), lines: rest });
  return out;
}
