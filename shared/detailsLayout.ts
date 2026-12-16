/**
 * Details is ONE sheet (estimates round 7). Every column is a property —
 * built-ins included — arranged under bands. Two levels:
 *
 *   company layout   bands, columns, labels, order, default widths, hidden
 *                    (admins: estimates.templates.manage). A template set can
 *                    carry its own layout, used by estimates made from it.
 *   user preference  which columns I hide/show and my widths (one key for
 *                    all estimates), with "Reset to company layout".
 *
 * Pure: the server, the client and the tests all use it.
 */

export type DetailsColumnType =
  | "title" | "checkbox" | "text" | "longtext" | "date" | "select" | "number" | "person" | "url" | "status";

/** The types a company can give its own columns (B3). */
export const CUSTOM_COLUMN_TYPES: { type: DetailsColumnType; label: string }[] = [
  { type: "text", label: "Text" },
  { type: "longtext", label: "Long text" },
  { type: "checkbox", label: "Tick box" },
  { type: "date", label: "Date" },
  { type: "select", label: "Pick list" },
  { type: "number", label: "Number" },
  { type: "person", label: "Person" },
  { type: "url", label: "URL" },
];
export const CUSTOM_TYPE_KEYS = CUSTOM_COLUMN_TYPES.map((t) => t.type);

export interface SelectOption { label: string; color: string }

export interface DetailsColumn {
  /** Built-in key ("required", "rfi", …) or the custom column's def id. */
  key: string;
  label: string;
  type: DetailsColumnType;
  builtIn: boolean;
  /** Band id, or null = ungrouped. Pinned columns (item, done) never have one. */
  groupId: string | null;
  /** Hidden company-wide (or by the template). */
  hidden: boolean;
  /** Company default width in px; null = the type's default. */
  width: number | null;
  options: SelectOption[];
}

export interface DetailsBand { id: string; name: string }

export interface DetailsLayout {
  bands: DetailsBand[];
  /** In display order. */
  columns: DetailsColumn[];
}

export interface BuiltinSpec {
  key: string;
  label: string;
  type: DetailsColumnType;
  band: string | null;
  hidden?: boolean;
  /** The header when the label is the default one (A3: RFI, RFQ, Lab., Est.). */
  short?: string;
}

export const PINNED_LEFT = "item";
export const PINNED_RIGHT = "done";
export const PINNED = [PINNED_LEFT, PINNED_RIGHT] as const;

export const DEFAULT_BANDS = ["Sweeping review", "Estimating", "Take-off review"] as const;

/** Every built-in column, in default order, with its default band. */
export const BUILTIN_COLUMNS: BuiltinSpec[] = [
  { key: "item", label: "Item", type: "title", band: null },
  { key: "required", label: "Required", type: "checkbox", band: "Sweeping review", short: "Req." },
  { key: "brainstorm", label: "Brainstorm notes", type: "longtext", band: "Sweeping review" },
  { key: "rfi", label: "RFI", type: "checkbox", band: "Sweeping review" },
  { key: "rfq", label: "RFQ", type: "checkbox", band: "Sweeping review" },
  { key: "rfqDate", label: "RFQ date", type: "date", band: "Sweeping review" },
  { key: "labour", label: "Labour", type: "checkbox", band: "Sweeping review", short: "Lab." },
  { key: "estimated", label: "Estimate", type: "checkbox", band: "Estimating", short: "Est." },
  { key: "estimatorNotes", label: "Estimator notes", type: "longtext", band: "Estimating" },
  { key: "takeOffReview", label: "Take-off review", type: "checkbox", band: "Take-off review", short: "T/O" },
  { key: "revisit", label: "Revisit", type: "checkbox", band: "Take-off review", short: "Rev." },
  { key: "revisitReason", label: "Reason", type: "longtext", band: "Take-off review" },
  { key: "status", label: "Status", type: "status", band: null, hidden: true },
  { key: "done", label: "Done", type: "checkbox", band: null },
];
export const BUILTIN_KEYS = BUILTIN_COLUMNS.map((b) => b.key);
const BUILTIN_BY_KEY = Object.fromEntries(BUILTIN_COLUMNS.map((b) => [b.key, b]));

export function isBuiltinKey(key: string): boolean {
  return key in BUILTIN_BY_KEY;
}
export function isPinned(key: string): boolean {
  return key === PINNED_LEFT || key === PINNED_RIGHT;
}

/** A built-in's type is fixed; older rows may carry an older spelling. */
export function builtinType(key: string): DetailsColumnType {
  return BUILTIN_BY_KEY[key]?.type ?? "text";
}

export function normaliseOptions(raw: unknown): SelectOption[] {
  if (!Array.isArray(raw)) return [];
  const out: SelectOption[] = [];
  for (const o of raw) {
    if (typeof o === "string" && o.trim()) out.push({ label: o.trim().slice(0, 60), color: "#898680" });
    else if (o && typeof o === "object" && typeof (o as any).label === "string" && (o as any).label.trim()) {
      const color = typeof (o as any).color === "string" && /^#[0-9a-f]{6}$/i.test((o as any).color) ? (o as any).color : "#898680";
      out.push({ label: (o as any).label.trim().slice(0, 60), color });
    }
  }
  return out.slice(0, 50);
}

/** The colours a pick-list option can take (the Labour Done/Revise/N/A pills). */
export const OPTION_COLOURS = ["#3B8160", "#B08A2E", "#898680", "#87749A", "#C0614C", "#3E7CA8"];

// ── Building the company layout from stored rows ─────────────────────────────

export interface StoredGroup { id: string; name: string; sortOrder: number; isActive: boolean }
export interface StoredDef {
  id: string;
  label: string;
  type: string;
  options: unknown;
  displayOrder: number;
  isActive: boolean;
  builtinKey: string | null;
  groupId: string | null;
  width: number | null;
  hidden: boolean;
}

/**
 * The company layout from its rows. A built-in with no row (a company made
 * after 0179 that nothing has saved for yet) is filled in from its defaults,
 * in memory only: reading never writes.
 */
export function layoutFromRows(groups: StoredGroup[], defs: StoredDef[]): DetailsLayout {
  const bands = groups
    .filter((g) => g.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((g) => ({ id: g.id, name: g.name }));
  const bandIds = new Set(bands.map((b) => b.id));
  const bandByName = new Map(bands.map((b) => [b.name, b.id]));

  const rows = defs.filter((d) => d.isActive).sort((a, b) => a.displayOrder - b.displayOrder);
  const seen = new Set<string>();
  const columns: (DetailsColumn & { order: number })[] = [];
  for (const d of rows) {
    const key = d.builtinKey ?? d.id;
    if (d.builtinKey && (!isBuiltinKey(d.builtinKey) || seen.has(d.builtinKey))) continue;
    seen.add(key);
    columns.push({
      key,
      label: d.label || BUILTIN_BY_KEY[key]?.label || "Untitled",
      type: d.builtinKey ? builtinType(d.builtinKey) : (CUSTOM_TYPE_KEYS.includes(d.type as DetailsColumnType) ? d.type as DetailsColumnType : "text"),
      builtIn: !!d.builtinKey,
      groupId: isPinned(key) ? null : d.groupId && bandIds.has(d.groupId) ? d.groupId : null,
      hidden: isPinned(key) ? false : !!d.hidden,
      width: d.width ?? null,
      options: normaliseOptions(d.options),
      order: d.displayOrder,
    });
  }
  BUILTIN_COLUMNS.forEach((b, i) => {
    if (seen.has(b.key)) return;
    columns.push({
      key: b.key, label: b.label, type: b.type, builtIn: true,
      groupId: b.band ? bandByName.get(b.band) ?? null : null,
      hidden: !!b.hidden, width: null, options: [], order: i * 10 - 0.5,
    });
  });
  columns.sort((a, b) => a.order - b.order);
  return normaliseLayout({ bands, columns: columns.map(({ order: _o, ...c }) => c) });
}

/**
 * Pinned columns at the ends; middle columns in band order (bands in their
 * order, then ungrouped), keeping each column's relative order. Every layout
 * the app draws or saves goes through here, so it is always in this shape.
 */
export function normaliseLayout(layout: DetailsLayout): DetailsLayout {
  const bandIds = new Set(layout.bands.map((b) => b.id));
  const cols = layout.columns.map((c) => ({
    ...c,
    groupId: isPinned(c.key) ? null : c.groupId && bandIds.has(c.groupId) ? c.groupId : null,
    hidden: isPinned(c.key) ? false : c.hidden,
  }));
  const left = cols.filter((c) => c.key === PINNED_LEFT);
  const right = cols.filter((c) => c.key === PINNED_RIGHT);
  const middle: DetailsColumn[] = [];
  for (const b of layout.bands) middle.push(...cols.filter((c) => !isPinned(c.key) && c.groupId === b.id));
  middle.push(...cols.filter((c) => !isPinned(c.key) && c.groupId === null));
  return { bands: layout.bands, columns: [...left, ...middle, ...right] };
}

/**
 * A template's stored layout, read against the company's current columns:
 * columns deleted since are dropped, columns added since appear (ungrouped,
 * at the end of the middle), and built-ins always exist.
 */
export function mergeTemplateLayout(template: unknown, company: DetailsLayout): DetailsLayout {
  const t = parseLayout(template);
  if (!t) return company;
  const byKey = new Map(company.columns.map((c) => [c.key, c]));
  const used = new Set<string>();
  const columns: DetailsColumn[] = [];
  for (const c of t.columns) {
    const base = byKey.get(c.key);
    if (!base || used.has(c.key)) continue;
    used.add(c.key);
    columns.push({
      ...base,
      label: c.label || base.label,
      groupId: c.groupId,
      hidden: c.hidden,
      width: c.width ?? base.width,
      options: base.builtIn ? base.options : base.options,
    });
  }
  for (const c of company.columns) if (!used.has(c.key)) columns.push({ ...c, groupId: null });
  return normaliseLayout({ bands: t.bands, columns });
}

/** A layout from JSON (a template's, or a request body), or null if it isn't one. */
export function parseLayout(raw: unknown): DetailsLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as any;
  if (!Array.isArray(r.bands) || !Array.isArray(r.columns)) return null;
  const bands: DetailsBand[] = [];
  const bandIds = new Set<string>();
  for (const b of r.bands.slice(0, 30)) {
    if (!b || typeof b.id !== "string" || typeof b.name !== "string") continue;
    const name = b.name.trim().slice(0, 60);
    if (!name || bandIds.has(b.id)) continue;
    bandIds.add(b.id);
    bands.push({ id: b.id.slice(0, 80), name });
  }
  const columns: DetailsColumn[] = [];
  const keys = new Set<string>();
  for (const c of r.columns.slice(0, 200)) {
    if (!c || typeof c.key !== "string" || keys.has(c.key)) continue;
    keys.add(c.key);
    const builtIn = isBuiltinKey(c.key);
    const width = Number(c.width);
    columns.push({
      key: c.key.slice(0, 80),
      label: typeof c.label === "string" ? c.label.trim().slice(0, 60) : "",
      type: builtIn ? builtinType(c.key) : (CUSTOM_TYPE_KEYS.includes(c.type) ? c.type : "text"),
      builtIn,
      groupId: typeof c.groupId === "string" && bandIds.has(c.groupId) ? c.groupId : null,
      hidden: c.hidden === true,
      width: Number.isFinite(width) && width >= 36 && width <= 800 ? Math.round(width) : null,
      options: normaliseOptions(c.options),
    });
  }
  return normaliseLayout({ bands, columns });
}

// ── The user's own view ──────────────────────────────────────────────────────

/** One key for every estimate (estimates have no type of their own). */
export const DETAILS_SHEET_PREF_KEY = "estimate-details-sheet";
/** The old per-view key (round 6), migrated on first read. */
export const OLD_DETAILS_VIEWS_KEY = "estimate-details-views";

export interface DetailsUserPref {
  /** Columns I hide (beyond the company's). */
  hidden: string[];
  /** Company-hidden columns I show anyway. */
  shown: string[];
  /** My widths. */
  widths: Record<string, number>;
}

export function emptyUserPref(): DetailsUserPref {
  return { hidden: [], shown: [], widths: {} };
}

export function parseUserPref(raw: unknown): DetailsUserPref {
  const r = (raw && typeof raw === "object" ? raw : {}) as any;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []);
  const widths: Record<string, number> = {};
  if (r.widths && typeof r.widths === "object") {
    for (const [k, v] of Object.entries(r.widths)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 36 && n <= 800) widths[k] = Math.round(n);
    }
  }
  return { hidden: strings(r.hidden), shown: strings(r.shown), widths };
}

/**
 * A4: the round-6 views pref ({ views: [{ props }] }) becomes the one sheet:
 * a column that no view showed was hidden by this user, so it stays hidden.
 * Built-ins every default view covered stay visible; the view keys are gone.
 */
export function migrateViewsPref(old: unknown, allKeys: string[]): DetailsUserPref {
  const r = (old && typeof old === "object" ? old : {}) as any;
  if (!Array.isArray(r.views) || r.views.length === 0) return emptyUserPref();
  const shown = new Set<string>();
  for (const v of r.views) if (Array.isArray(v?.props)) for (const p of v.props) if (typeof p === "string") shown.add(p);
  const hidden = allKeys.filter((k) => !isPinned(k) && k !== "status" && !shown.has(k));
  const pref = emptyUserPref();
  pref.hidden = hidden;
  if (shown.has("status")) pref.shown = ["status"];
  return pref;
}

/** Is this column on my sheet? */
export function isColumnVisible(col: DetailsColumn, pref: DetailsUserPref): boolean {
  if (isPinned(col.key)) return true;
  if (pref.hidden.includes(col.key)) return false;
  if (col.hidden) return pref.shown.includes(col.key);
  return true;
}

export function toggleUserColumn(col: DetailsColumn, pref: DetailsUserPref, show?: boolean): DetailsUserPref {
  if (isPinned(col.key)) return pref;
  const visible = isColumnVisible(col, pref);
  const want = show ?? !visible;
  if (want === visible) return pref;
  const hidden = pref.hidden.filter((k) => k !== col.key);
  const shown = pref.shown.filter((k) => k !== col.key);
  if (want) { if (col.hidden) shown.push(col.key); }
  else hidden.push(col.key);
  return { ...pref, hidden, shown };
}

/** The columns on my sheet, in order. */
export function visibleColumns(layout: DetailsLayout, pref: DetailsUserPref): DetailsColumn[] {
  return layout.columns.filter((c) => isColumnVisible(c, pref));
}

// ── Widths and headers ───────────────────────────────────────────────────────

/** Default width per type, in px. Notes (null) share what's left. */
export function defaultWidth(col: Pick<DetailsColumn, "key" | "type">): number | null {
  if (col.key === PINNED_LEFT) return 236;
  if (col.key === PINNED_RIGHT) return 64;
  switch (col.type) {
    case "checkbox": return 44;
    case "date": return 88;
    case "number": return 72;
    case "person": return 112;
    case "select": case "status": return 96;
    case "url": return 128;
    case "text": return 132;
    default: return null; // longtext: flexible
  }
}

/** The smallest a flexible (notes) column gets before the sheet scrolls sideways. */
export const FLEX_MIN = 120;

/** The CSS grid track for a column. */
export function columnTrack(col: DetailsColumn, pref?: DetailsUserPref): string {
  const w = pref?.widths[col.key] ?? col.width ?? defaultWidth(col);
  return w == null ? `minmax(${FLEX_MIN}px, 1fr)` : `${w}px`;
}

/** The header text: short for a narrow tick column (A3). */
export function headerLabel(col: Pick<DetailsColumn, "key" | "label" | "type">): string {
  const spec = BUILTIN_BY_KEY[col.key];
  if (spec?.short && col.label === spec.label) return spec.short;
  if (col.type === "checkbox" && col.key !== PINNED_RIGHT && col.label.length > 5) {
    return `${col.label.slice(0, 3).trimEnd()}.`;
  }
  return col.label;
}

/** B6: a column's current label (what the company calls it), for wording elsewhere. */
export function columnLabel(layout: DetailsLayout | null | undefined, key: string): string {
  return layout?.columns.find((c) => c.key === key)?.label || BUILTIN_BY_KEY[key]?.label || key;
}

/** The bands over my visible middle columns, as [start, span] within the middle. */
export function bandSpans(cols: DetailsColumn[], bands: DetailsBand[]): { id: string | null; name: string; start: number; span: number }[] {
  const names = new Map(bands.map((b) => [b.id, b.name]));
  const out: { id: string | null; name: string; start: number; span: number }[] = [];
  cols.forEach((c, i) => {
    const last = out[out.length - 1];
    if (last && last.id === c.groupId) last.span++;
    else out.push({ id: c.groupId, name: c.groupId ? names.get(c.groupId) ?? "" : "", start: i, span: 1 });
  });
  return out;
}

// ── Company layout edits (admins) ────────────────────────────────────────────

export function renameColumn(layout: DetailsLayout, key: string, label: string): DetailsLayout {
  const t = label.trim().slice(0, 60);
  if (!t) return layout;
  return { ...layout, columns: layout.columns.map((c) => (c.key === key ? { ...c, label: t } : c)) };
}

export function setColumnBand(layout: DetailsLayout, key: string, groupId: string | null): DetailsLayout {
  if (isPinned(key)) return layout;
  // Moving into a band puts the column at that band's end.
  const col = layout.columns.find((c) => c.key === key);
  if (!col) return layout;
  const rest = layout.columns.filter((c) => c.key !== key);
  return normaliseLayout({ ...layout, columns: [...rest, { ...col, groupId }] });
}

export function setColumnHidden(layout: DetailsLayout, key: string, hidden: boolean): DetailsLayout {
  if (isPinned(key)) return layout;
  return { ...layout, columns: layout.columns.map((c) => (c.key === key ? { ...c, hidden } : c)) };
}

export function setColumnWidth(layout: DetailsLayout, key: string, width: number | null): DetailsLayout {
  return { ...layout, columns: layout.columns.map((c) => (c.key === key ? { ...c, width } : c)) };
}

/**
 * Move left/right among the visible middle columns. At a band's edge the
 * column crosses into the neighbouring band, so Move left/right alone can
 * walk a column anywhere.
 */
export function moveColumn(layout: DetailsLayout, key: string, dir: -1 | 1, visible?: Set<string>): DetailsLayout {
  if (isPinned(key)) return layout;
  const middle = layout.columns.filter((c) => !isPinned(c.key) && (!visible || visible.has(c.key) || c.key === key));
  const i = middle.findIndex((c) => c.key === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= middle.length) return layout;
  const me = middle[i];
  const other = middle[j];
  if (other.groupId !== me.groupId) {
    // Cross the band edge: join the neighbour's band, at the near end.
    const moved = { ...me, groupId: other.groupId };
    const rest = layout.columns.filter((c) => c.key !== key);
    const at = rest.findIndex((c) => c.key === other.key) + (dir === 1 ? 0 : 1);
    rest.splice(at, 0, moved);
    return normaliseLayout({ ...layout, columns: rest });
  }
  return reorderColumn(layout, key, other.key);
}

/** Drag: put `key` where `overKey` is (taking overKey's band). */
export function reorderColumn(layout: DetailsLayout, key: string, overKey: string): DetailsLayout {
  if (isPinned(key) || isPinned(overKey) || key === overKey) return layout;
  const from = layout.columns.findIndex((c) => c.key === key);
  const to = layout.columns.findIndex((c) => c.key === overKey);
  if (from < 0 || to < 0) return layout;
  const cols = layout.columns.slice();
  const [moved] = cols.splice(from, 1);
  cols.splice(to, 0, { ...moved, groupId: layout.columns[to].groupId });
  return normaliseLayout({ ...layout, columns: cols });
}

export function addBand(layout: DetailsLayout, name: string, id: string): DetailsLayout {
  const t = name.trim().slice(0, 60);
  if (!t) return layout;
  return { ...layout, bands: [...layout.bands, { id, name: t }] };
}

export function renameBand(layout: DetailsLayout, id: string, name: string): DetailsLayout {
  const t = name.trim().slice(0, 60);
  if (!t) return layout;
  return { ...layout, bands: layout.bands.map((b) => (b.id === id ? { ...b, name: t } : b)) };
}

/** Deleting a band ungroups its columns; it never deletes them. */
export function deleteBand(layout: DetailsLayout, id: string): DetailsLayout {
  return normaliseLayout({
    bands: layout.bands.filter((b) => b.id !== id),
    columns: layout.columns.map((c) => (c.groupId === id ? { ...c, groupId: null } : c)),
  });
}

export function moveBand(layout: DetailsLayout, id: string, dir: -1 | 1): DetailsLayout {
  const i = layout.bands.findIndex((b) => b.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= layout.bands.length) return layout;
  const bands = layout.bands.slice();
  [bands[i], bands[j]] = [bands[j], bands[i]];
  return normaliseLayout({ ...layout, bands });
}

/** The layout a brand-new company starts with (and "Reset to defaults"). */
export function defaultLayout(bandIds: string[] = ["band-0", "band-1", "band-2"], customs: DetailsColumn[] = []): DetailsLayout {
  const bands: DetailsBand[] = DEFAULT_BANDS.map((name, i) => ({ id: bandIds[i] ?? `band-${i}`, name }));
  const byName = new Map<string, string>(bands.map((b) => [b.name, b.id]));
  return normaliseLayout({
    bands,
    columns: [
      ...BUILTIN_COLUMNS.map((b) => ({
        key: b.key, label: b.label, type: b.type, builtIn: true,
        groupId: b.band ? byName.get(b.band) ?? null : null,
        hidden: !!b.hidden, width: null, options: [],
      })),
      ...customs.map((c) => ({ ...c, groupId: null })),
    ],
  });
}
