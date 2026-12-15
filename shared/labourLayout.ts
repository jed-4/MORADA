/**
 * Labour's company layout (estimates round 7, B7), kept simple: rename the
 * four columns, rename/reorder the three category statuses, and add up to
 * MAX_LABOUR_CUSTOM custom columns. Total stays men × hours and can't go.
 * Stored in company_ui_layouts under LABOUR_LAYOUT_KEY.
 */

export const LABOUR_LAYOUT_KEY = "labour";
export const MAX_LABOUR_CUSTOM = 4;

export type LabourColumnKey = "items" | "men" | "hours" | "total";
export type LabourStatusKey = "not_complete" | "complete" | "not_required";
export type LabourCustomType = "text" | "number" | "checkbox";

export interface LabourCustomColumn { id: string; label: string; type: LabourCustomType }
export interface LabourStatusOption { key: LabourStatusKey; label: string }

export interface LabourLayout {
  labels: Record<LabourColumnKey, string>;
  statuses: LabourStatusOption[];
  custom: LabourCustomColumn[];
}

export const DEFAULT_LABOUR_LABELS: Record<LabourColumnKey, string> = {
  items: "Items",
  men: "No. men",
  hours: "Hours",
  total: "Total",
};

export const DEFAULT_LABOUR_STATUSES: LabourStatusOption[] = [
  { key: "not_complete", label: "Not complete" },
  { key: "complete", label: "Complete" },
  { key: "not_required", label: "Not required" },
];

const STATUS_KEYS: LabourStatusKey[] = ["not_complete", "complete", "not_required"];
const CUSTOM_TYPES: LabourCustomType[] = ["text", "number", "checkbox"];

export function defaultLabourLayout(): LabourLayout {
  return { labels: { ...DEFAULT_LABOUR_LABELS }, statuses: DEFAULT_LABOUR_STATUSES.map((s) => ({ ...s })), custom: [] };
}

const clean = (v: unknown, max = 40) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Anything stored or sent, made safe: missing parts fall back to the defaults. */
export function parseLabourLayout(raw: unknown): LabourLayout {
  const r = (raw && typeof raw === "object" ? raw : {}) as any;
  const labels = { ...DEFAULT_LABOUR_LABELS };
  if (r.labels && typeof r.labels === "object") {
    for (const k of Object.keys(DEFAULT_LABOUR_LABELS) as LabourColumnKey[]) {
      const v = clean(r.labels[k]);
      if (v) labels[k] = v;
    }
  }
  const statuses: LabourStatusOption[] = [];
  if (Array.isArray(r.statuses)) {
    for (const s of r.statuses) {
      if (!s || !STATUS_KEYS.includes(s.key) || statuses.some((x) => x.key === s.key)) continue;
      statuses.push({ key: s.key, label: clean(s.label) || DEFAULT_LABOUR_STATUSES.find((d) => d.key === s.key)!.label });
    }
  }
  for (const d of DEFAULT_LABOUR_STATUSES) if (!statuses.some((s) => s.key === d.key)) statuses.push({ ...d });
  const custom: LabourCustomColumn[] = [];
  if (Array.isArray(r.custom)) {
    for (const c of r.custom) {
      if (custom.length >= MAX_LABOUR_CUSTOM) break;
      const id = clean(c?.id, 60);
      const label = clean(c?.label);
      if (!id || !label || custom.some((x) => x.id === id)) continue;
      custom.push({ id, label, type: CUSTOM_TYPES.includes(c.type) ? c.type : "text" });
    }
  }
  return { labels, statuses, custom };
}

export function labourStatusLabel(layout: LabourLayout, key: string): string {
  return layout.statuses.find((s) => s.key === key)?.label
    ?? DEFAULT_LABOUR_STATUSES.find((s) => s.key === key)?.label
    ?? key;
}

/** The next status a dot click goes to, in the company's order. */
export function nextLabourStatus(layout: LabourLayout, key: string): LabourStatusKey {
  const order = layout.statuses.map((s) => s.key);
  const i = order.indexOf(key as LabourStatusKey);
  return order[(i + 1) % order.length] ?? "not_complete";
}
