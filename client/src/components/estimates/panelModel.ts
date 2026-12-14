/**
 * Pure helpers for the estimate side panel and group rows (revamp round 2).
 * No React, so `npx tsx` can test them.
 */

/** The Select value meaning "no group" / "top level" (Radix refuses ""). */
export const TOP_LEVEL = "__top__";

export const LINE_TYPE_OPTIONS = [
  { value: "material", label: "Material" },
  { value: "labour", label: "Labour" },
  { value: "equipment", label: "Equipment" },
];

export const SHOWN_AS_OPTIONS = [
  { value: "price", label: "Show price" },
  { value: "included", label: "Included" },
  { value: "excluded", label: "Excluded" },
  { value: "empty", label: "Empty (no price)" },
];

export type PanelSaveState = "idle" | "saving" | "saved" | "error";

export function panelSaveLabel(state: PanelSaveState): string | null {
  if (state === "saving") return "Saving…";
  if (state === "saved") return "Saved";
  if (state === "error") return "Couldn't save — your change is kept";
  return null;
}

/**
 * "4 items · 1 subgroup": the group's OWN lines and OWN subgroups — never the
 * lines inside a subgroup (they're that subgroup's count) and never an
 * assembly's sub-items (they're part of their line). The subgroup part is
 * left off when there are none.
 */
export function groupCountLabel(directLines: number, directSubgroups: number): string {
  const parts: string[] = [];
  if (directLines > 0 || directSubgroups === 0) parts.push(`${directLines} ${directLines === 1 ? "item" : "items"}`);
  if (directSubgroups > 0) parts.push(`${directSubgroups} ${directSubgroups === 1 ? "subgroup" : "subgroups"}`);
  return parts.join(" · ");
}

export interface TreeGroup { id: string; name: string; parentGroupId?: string | null; position?: string | null; order?: number | null }

/**
 * Every group as a flat, indented option list in tree order. `exclude` drops
 * a group and everything under it — a group can't become its own child.
 */
export function groupOptionTree(groups: TreeGroup[], exclude?: string | null) {
  const kids = new Map<string | null, TreeGroup[]>();
  for (const g of groups) {
    const k = g.parentGroupId ?? null;
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k)!.push(g);
  }
  const cmp = (a: TreeGroup, b: TreeGroup) => {
    const pa = a.position ?? "", pb = b.position ?? "";
    if (pa !== pb) return pa < pb ? -1 : 1;
    return (a.order ?? 0) - (b.order ?? 0);
  };
  const out: Array<{ id: string; label: string; depth: number }> = [];
  const walk = (parent: string | null, depth: number) => {
    for (const g of (kids.get(parent) ?? []).slice().sort(cmp)) {
      if (g.id === exclude) continue;
      out.push({ id: g.id, label: g.name, depth });
      walk(g.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
