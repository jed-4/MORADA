/**
 * Estimate history (revamp PR 4): what a recorded change looks like, how two
 * rows differ, and the words the History popover shows.
 *
 * Pure: no DB. The server records and replays entries
 * (server/services/estimateHistory.ts); this module decides what goes in one.
 *
 * Every payload carries what it takes to run the change BOTH ways: undo
 * applies the "before" side, redo the "after" side. Rows are stored whole on
 * add / delete so a deleted line comes back with its own id, its components
 * and every column as it was.
 */

export type Row = Record<string, unknown>;

/** One row's changed columns, both ways. Keys are the same on both sides. */
export interface RowChange {
  id: string;
  /** Display name at the time, for labels. */
  name?: string;
  /**
   * The line it belongs to, for an assembly component that changed because
   * its assembly line did: left out of the label ("Qty 2 → 3 on Slab").
   */
  parentId?: string | null;
  before: Row;
  after: Row;
}

export type HistoryPayload =
  /** Cell edits, bulk edits, markup / allowance / cost code changes. */
  | { kind: "line_edit"; changes: RowChange[] }
  | { kind: "group_edit"; changes: RowChange[] }
  /**
   * Lines and/or groups created. `groupName` is where the lines went, for the
   * label. Undo deletes them; redo puts the same rows back.
   */
  | { kind: "add"; groups: Row[]; lines: Row[]; groupName?: string | null }
  /**
   * Lines and/or groups deleted. `ungrouped` lists lines that were inside a
   * deleted group and were kept (a group delete moves its lines to
   * Ungrouped): undo puts them back in their group.
   */
  | {
    kind: "delete";
    groups: Row[];
    lines: Row[];
    ungrouped: Array<{ id: string; groupId: string }>;
    groupName?: string | null;
  }
  | {
    kind: "move";
    itemType: "group" | "line";
    itemId: string;
    name: string;
    toName: string | null;
    before: { parentId: string | null; position: string | null };
    after: { parentId: string | null; position: string | null };
  }
  /** The estimate's own fields: builder margin, GST rate, name. */
  | { kind: "estimate_edit"; before: Row; after: Row };

export type HistoryKind = HistoryPayload["kind"];

export const HISTORY_LIMIT = 50;

/** Header a client sends so several requests record as one change. */
export const HISTORY_BATCH_HEADER = "x-estimate-history-batch";

/**
 * Columns that change on their own when something else does: never a
 * change worth recording by themselves, but restored with the rest.
 */
const DERIVED = new Set(["updatedAt", "createdAt", "taxAmount", "priceIncTax", "order"]);
/** Never recorded or restored: per-person view state. */
const IGNORED = new Set(["isCollapsed", "updatedAt", "createdAt"]);

function norm(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (v === undefined) return null;
  return v;
}

function same(a: unknown, b: unknown): boolean {
  const x = norm(a);
  const y = norm(b);
  if (x === y) return true;
  if (typeof x === "number" && typeof y === "number") return Math.abs(x - y) < 1e-9;
  if (x && y && typeof x === "object" && typeof y === "object") {
    return JSON.stringify(x) === JSON.stringify(y);
  }
  return false;
}

/**
 * The columns that differ between two versions of a row. Only keys present
 * on `after` are compared — a route returns the whole row, so that is all of
 * them. Returns null when nothing a person changed differs (a save that only
 * re-derived the cached price, or only toggled a group open).
 */
export function diffRow(before: Row, after: Row): { before: Row; after: Row } | null {
  const b: Row = {};
  const a: Row = {};
  let meaningful = false;
  for (const key of Object.keys(after)) {
    if (IGNORED.has(key) || key === "id") continue;
    if (same(before[key], after[key])) continue;
    b[key] = norm(before[key]);
    a[key] = norm(after[key]);
    if (!DERIVED.has(key)) meaningful = true;
  }
  return meaningful ? { before: b, after: a } : null;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const ALLOWANCE_SHORT: Record<string, string> = {
  None: "–",
  "Prime Cost": "PC",
  "Provisional Sum": "PS",
};

const money = (v: unknown) =>
  typeof v === "number"
    ? `$${v.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : "–";
const pct = (v: unknown) => (v == null ? "default" : `${Number(v)}%`);
const plain = (v: unknown) => (v == null || v === "" ? "–" : String(v));

/** Line fields the popover can name, and how to show their values. */
const LINE_FIELDS: Record<string, { label: string; show: (v: unknown) => string }> = {
  quantity: { label: "Qty", show: (v) => (v == null ? "–" : String(Number(v))) },
  unitCostExTax: { label: "Rate", show: money },
  unitCostIncTax: { label: "Rate inc GST", show: money },
  markupPercent: { label: "Markup", show: pct },
  wastagePercent: { label: "Waste", show: pct },
  allowance: { label: "Allowance", show: (v) => ALLOWANCE_SHORT[String(v)] ?? plain(v) },
  unitType: { label: "Unit", show: plain },
  type: { label: "Type", show: plain },
  status: { label: "Status", show: plain },
  pcMarkupPercent: { label: "PC markup", show: pct },
};

const quote = (s: unknown) => `"${String(s ?? "").trim() || "Untitled"}"`;

/** Keys a person changed (derived columns left out). */
function personKeys(c: { after: Row }): string[] {
  return Object.keys(c.after).filter((k) => !DERIVED.has(k));
}

function describeLineEdit(all: RowChange[]): string {
  if (all.length === 0) return "Edited lines";
  const ids = new Set(all.map((c) => c.id));
  const top = all.filter((c) => !c.parentId || !ids.has(c.parentId));
  const changes = top.length ? top : all;
  if (changes.length > 1) {
    const keys = new Set(changes.flatMap(personKeys));
    if (keys.size === 1) {
      const [k] = Array.from(keys);
      const f = LINE_FIELDS[k];
      const values = new Set(changes.map((c) => JSON.stringify(c.after[k])));
      if (f && values.size === 1) return `${f.label} → ${f.show(changes[0].after[k])} on ${changes.length} lines`;
      if (k === "costCode") return `Changed cost code on ${changes.length} lines`;
      if (f) return `Changed ${f.label.toLowerCase()} on ${changes.length} lines`;
    }
    return `Edited ${changes.length} lines`;
  }
  const c = changes[0];
  const keys = personKeys(c);
  const on = quote(c.name);
  if (keys.length === 1) {
    const k = keys[0];
    if (k === "name") return `Renamed line ${quote(c.before.name)} → ${quote(c.after.name)}`;
    if (k === "description") return `Edited description on ${on}`;
    if (k === "costCode") return `Changed cost code on ${on}`;
    if (k === "proposalVisible") return `${c.after.proposalVisible ? "Showed" : "Hid"} ${on} on the proposal`;
    if (k === "quantityFormula") return `Edited qty formula on ${on}`;
    const f = LINE_FIELDS[k];
    if (f) return `${f.label} ${f.show(c.before[k])} → ${f.show(c.after[k])} on ${on}`;
  }
  // Rate typed inc GST also rewrites the ex-GST rate: name it once.
  if (keys.every((k) => k === "unitCostExTax" || k === "unitCostIncTax" || k === "priceListItemId")) {
    const k = keys.includes("unitCostIncTax") && c.after.unitCostIncTax != null ? "unitCostIncTax" : "unitCostExTax";
    const f = LINE_FIELDS[k];
    return `${f.label} ${f.show(c.before[k])} → ${f.show(c.after[k])} on ${on}`;
  }
  // A qty formula and its evaluated qty move together.
  if (keys.every((k) => k === "quantity" || k === "quantityFormula")) {
    return `Qty ${LINE_FIELDS.quantity.show(c.before.quantity)} → ${LINE_FIELDS.quantity.show(c.after.quantity)} on ${on}`;
  }
  return `Edited ${on}`;
}

function describeGroupEdit(changes: RowChange[]): string {
  if (changes.length !== 1) return `Edited ${changes.length} groups`;
  const c = changes[0];
  const keys = personKeys(c);
  if (keys.length === 1 && keys[0] === "name") return `Renamed group ${c.before.name} → ${c.after.name}`;
  if (keys.length === 1 && keys[0] === "proposalVisible") {
    return `${c.after.proposalVisible ? "Showed" : "Hid"} group ${c.name} on the proposal`;
  }
  if (keys.length === 1 && keys[0] === "parentGroupId") return `Moved group ${c.name}`;
  return `Edited group ${c.name}`;
}

const ESTIMATE_FIELDS: Record<string, { label: string; show: (v: unknown) => string }> = {
  projectMarkupPercent: { label: "Builder margin", show: pct },
  taxRate: { label: "GST rate", show: pct },
};

/** The popover's line for one recorded change. */
export function describeHistory(p: HistoryPayload): string {
  switch (p.kind) {
    case "line_edit":
      return describeLineEdit(p.changes);
    case "group_edit":
      return describeGroupEdit(p.changes);
    case "add": {
      const to = p.groupName ? ` to ${p.groupName}` : "";
      if (p.groups.length === 1) {
        return `Added group ${p.groups[0].name}${p.lines.length ? ` with ${p.lines.length} line${p.lines.length === 1 ? "" : "s"}` : ""}`;
      }
      if (p.groups.length > 1) return `Added ${p.groups.length} groups`;
      const top = p.lines.filter((l) => !l.parentItemId);
      if (top.length === 1) return `Added line ${quote(top[0].name)}${to}`;
      return `Added ${top.length || p.lines.length} lines${to}`;
    }
    case "delete": {
      if (p.groups.length === 1) return `Deleted group ${p.groups[0].name}`;
      if (p.groups.length > 1) return `Deleted ${p.groups.length} groups`;
      const from = p.groupName ? ` from ${p.groupName}` : "";
      const top = p.lines.filter((l) => !l.parentItemId);
      if (top.length === 1) return `Deleted line ${quote(top[0].name)}${from}`;
      return `Deleted ${top.length || p.lines.length} lines${from}`;
    }
    case "move":
      return `Moved ${p.itemType === "line" ? quote(p.name) : p.name} to ${moveDestination(p)}`;
    case "estimate_edit": {
      const keys = Object.keys(p.after);
      if (keys.length === 1 && ESTIMATE_FIELDS[keys[0]]) {
        const f = ESTIMATE_FIELDS[keys[0]];
        return `${f.label} ${f.show(p.before[keys[0]])} → ${f.show(p.after[keys[0]])}`;
      }
      if (keys.length === 1 && keys[0] === "name") return `Renamed estimate ${quote(p.before.name)} → ${quote(p.after.name)}`;
      return "Edited estimate details";
    }
  }
}

function moveDestination(p: Extract<HistoryPayload, { kind: "move" }>): string {
  if (p.toName) return p.toName;
  return p.itemType === "line" ? "Ungrouped" : "top level";
}

/**
 * One popover row for a batch (entries recorded under one batch id, newest
 * first or oldest first — order doesn't matter). "Moved 3 items to Fit-off".
 */
export function describeBatch(entries: Array<{ label: string; payload?: HistoryPayload; kind: string }>): string {
  if (entries.length === 1) return entries[0].label;
  const payloads = entries.map((e) => e.payload).filter(Boolean) as HistoryPayload[];
  if (payloads.length === entries.length) {
    if (payloads.every((p) => p.kind === "move")) {
      const dests = new Set(payloads.map((p) => moveDestination(p as Extract<HistoryPayload, { kind: "move" }>)));
      if (dests.size === 1) return `Moved ${entries.length} items to ${Array.from(dests)[0]}`;
      return `Moved ${entries.length} items`;
    }
    if (payloads.every((p) => p.kind === "add")) {
      // A paste: every entry one line, all into the same group.
      const adds = payloads as Array<Extract<HistoryPayload, { kind: "add" }>>;
      const lineOnly = adds.every((p) => p.groups.length === 0 && p.lines.filter((l: any) => !l.parentItemId).length === 1);
      const where = new Set(adds.map((p) => p.groupName ?? ""));
      if (lineOnly && where.size === 1) {
        const [name] = Array.from(where);
        return `Added ${entries.length} lines${name ? ` to ${name}` : ""}`;
      }
      return `Added ${entries.length} items`;
    }
    if (payloads.every((p) => p.kind === "delete")) return `Deleted ${entries.length} items`;
    if (payloads.every((p) => p.kind === "line_edit")) return `Edited ${entries.length} lines`;
  }
  return `${entries[0].label} (+${entries.length - 1} more)`;
}

/** The small glyph at the left of a popover row (frame 1c). */
export type HistoryIcon = "minus" | "plus" | "move" | "dollar" | "percent" | "allowance" | "edit";

export function historyIcon(p: HistoryPayload): HistoryIcon {
  switch (p.kind) {
    case "add":
      return "plus";
    case "delete":
      return "minus";
    case "move":
      return "move";
    case "estimate_edit":
      return "projectMarkupPercent" in p.after ? "percent" : "edit";
    case "group_edit":
      return "edit";
    case "line_edit": {
      const keys = new Set(p.changes.flatMap(personKeys));
      if (keys.size === 1 && keys.has("allowance")) return "allowance";
      if (Array.from(keys).every((k) => k === "markupPercent" || k === "pcMarkupPercent" || k === "wastagePercent")) return "percent";
      if (Array.from(keys).every((k) => k === "unitCostExTax" || k === "unitCostIncTax" || k === "priceListItemId")) return "dollar";
      return "edit";
    }
  }
}

/** What the History popover lists: one row per batch, newest first. */
export interface HistoryListEntry {
  batchId: string;
  label: string;
  icon: HistoryIcon;
  actorName: string | null;
  createdAt: string;
  /** True while undone and waiting for redo. */
  undone: boolean;
  count: number;
  /** Lines this change touched — the side panel's "Last edited by". */
  lineIds?: string[];
}

/** The estimate lines a change touched (groups and the estimate itself don't count). */
export function historyLineIds(p: HistoryPayload | null | undefined): string[] {
  if (!p) return [];
  switch (p.kind) {
    case "line_edit":
      return p.changes.map((c) => c.id);
    case "add":
    case "delete":
      return p.lines.map((l) => String(l.id ?? "")).filter(Boolean);
    case "move":
      return p.itemType === "line" ? [p.itemId] : [];
    default:
      return [];
  }
}
