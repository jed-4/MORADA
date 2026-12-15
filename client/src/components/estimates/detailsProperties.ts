/**
 * Details (E-Notes) properties and views — the model behind the sweep table.
 * Pure (no React), so `npx tsx` tests can run it.
 *
 * Every column is a PROPERTY. Built-in ones are fixed fields on
 * estimate_enotes; custom ones are the company's detail_field_defs. A VIEW is
 * a saved set of visible properties, per user (user_view_preferences, key
 * DETAILS_VIEWS_KEY). Item and Done show in every view.
 */

export type PropertyType = "text" | "checkbox" | "date" | "select" | "number" | "person" | "title" | "status";

export interface PropertyDef {
  id: string;
  label: string;
  type: PropertyType;
  builtIn: boolean;
  /** Pick-list choices (custom select only). */
  options?: string[];
}

/** Item and Done are in every view and can't be hidden. */
export const ALWAYS_SHOWN = ["item", "done"] as const;

export const BUILT_IN_PROPERTIES: PropertyDef[] = [
  { id: "item", label: "Item", type: "title", builtIn: true },
  { id: "required", label: "Required", type: "checkbox", builtIn: true },
  { id: "brainstorm", label: "Brainstorm notes", type: "text", builtIn: true },
  { id: "rfi", label: "RFI", type: "checkbox", builtIn: true },
  { id: "rfq", label: "RFQ", type: "checkbox", builtIn: true },
  { id: "rfqDate", label: "RFQ date", type: "date", builtIn: true },
  { id: "labour", label: "Labour", type: "checkbox", builtIn: true },
  { id: "estimated", label: "Estimate", type: "checkbox", builtIn: true },
  { id: "estimatorNotes", label: "Estimator notes", type: "text", builtIn: true },
  { id: "takeOffReview", label: "Take-off review", type: "checkbox", builtIn: true },
  { id: "revisit", label: "Revisit", type: "checkbox", builtIn: true },
  { id: "revisitReason", label: "Reason", type: "text", builtIn: true },
  { id: "status", label: "Status", type: "status", builtIn: true },
  // Last in every view: the column you tick as you finish a row.
  { id: "done", label: "Done", type: "checkbox", builtIn: true },
];

export const CUSTOM_TYPES: { type: PropertyType; label: string }[] = [
  { type: "text", label: "Text" },
  { type: "checkbox", label: "Tick box" },
  { type: "date", label: "Date" },
  { type: "select", label: "Pick list" },
  { type: "number", label: "Number" },
  { type: "person", label: "Person" },
];

export function typeLabel(t: PropertyType): string {
  if (t === "status") return "Status";
  if (t === "title") return "Title";
  return CUSTOM_TYPES.find((c) => c.type === t)?.label ?? "Text";
}

export interface DetailsView { id: string; name: string; props: string[] }
export interface DetailsViewsPref { views: DetailsView[]; active: string; order: string[] }

export const DETAILS_VIEWS_KEY = "estimate-details-views";

export const DEFAULT_VIEWS: DetailsView[] = [
  { id: "sweep", name: "Sweep", props: ["required", "brainstorm", "rfi", "rfq", "rfqDate", "labour"] },
  { id: "estimating", name: "Estimating", props: ["estimated", "estimatorNotes"] },
  { id: "takeoff", name: "Take-off", props: ["takeOffReview", "revisit", "revisitReason"] },
];

export function defaultViewsPref(): DetailsViewsPref {
  return { views: DEFAULT_VIEWS.map((v) => ({ ...v, props: [...v.props] })), active: "sweep", order: [] };
}

/** A saved preference, or the defaults where it's missing or malformed. */
export function parseViewsPref(raw: unknown): DetailsViewsPref {
  const d = defaultViewsPref();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  const views = Array.isArray(r.views)
    ? (r.views as any[])
        .filter((v) => v && typeof v.id === "string" && typeof v.name === "string" && Array.isArray(v.props))
        .map((v) => ({ id: v.id as string, name: v.name as string, props: (v.props as unknown[]).filter((p): p is string => typeof p === "string") }))
    : [];
  const out = views.length ? views : d.views;
  const active = typeof r.active === "string" && out.some((v) => v.id === r.active) ? (r.active as string) : out[0].id;
  const order = Array.isArray(r.order) ? (r.order as unknown[]).filter((p): p is string => typeof p === "string") : [];
  return { views: out, active, order };
}

/** Every property, built-in then custom, in the user's saved order. */
export function orderedProperties(all: PropertyDef[], order: string[]): PropertyDef[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  return all
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      // Item stays first whatever the saved order says.
      if (a.p.id === "item") return -1;
      if (b.p.id === "item") return 1;
      // Done stays the last column (custom properties go before it) until
      // someone moves it themselves.
      const at = (x: { p: PropertyDef; i: number }) =>
        rank.has(x.p.id) ? rank.get(x.p.id)! : x.p.id === "done" ? 1e6 : 1000 + x.i;
      const ra = at(a);
      const rb = at(b);
      return ra - rb;
    })
    .map(({ p }) => p);
}

/** The columns a view shows, in order. Item and Done always. */
export function visibleProperties(all: PropertyDef[], pref: DetailsViewsPref): PropertyDef[] {
  const view = pref.views.find((v) => v.id === pref.active) ?? pref.views[0];
  const shown = new Set<string>([...ALWAYS_SHOWN, ...(view?.props ?? [])]);
  return orderedProperties(all, pref.order).filter((p) => shown.has(p.id));
}

export function isShownIn(view: DetailsView, propId: string): boolean {
  return (ALWAYS_SHOWN as readonly string[]).includes(propId) || view.props.includes(propId);
}

/** Show / hide one property in one view. Item and Done can't be hidden. */
export function toggleInView(pref: DetailsViewsPref, viewId: string, propId: string, show?: boolean): DetailsViewsPref {
  if ((ALWAYS_SHOWN as readonly string[]).includes(propId)) return pref;
  return {
    ...pref,
    views: pref.views.map((v) => {
      if (v.id !== viewId) return v;
      const has = v.props.includes(propId);
      const want = show ?? !has;
      if (want === has) return v;
      return { ...v, props: want ? [...v.props, propId] : v.props.filter((p) => p !== propId) };
    }),
  };
}

/** Move a property one place left (-1) or right (+1) among the given order. */
export function moveProperty(all: PropertyDef[], pref: DetailsViewsPref, propId: string, dir: -1 | 1): DetailsViewsPref {
  const ids = orderedProperties(all, pref.order).map((p) => p.id).filter((id) => id !== "item");
  const i = ids.indexOf(propId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return pref;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return { ...pref, order: ids };
}

/** Drag in the Properties panel: put `propId` where `overId` is. */
export function reorderProperty(all: PropertyDef[], pref: DetailsViewsPref, propId: string, overId: string): DetailsViewsPref {
  const ids = orderedProperties(all, pref.order).map((p) => p.id).filter((id) => id !== "item");
  const from = ids.indexOf(propId);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0 || from === to) return pref;
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  return { ...pref, order: ids };
}

/** "+ View": a new view starting from what the current one shows. */
export function addView(pref: DetailsViewsPref, name: string, id: string): DetailsViewsPref {
  const cur = pref.views.find((v) => v.id === pref.active) ?? pref.views[0];
  return { ...pref, views: [...pref.views, { id, name: name.trim() || "View", props: [...(cur?.props ?? [])] }], active: id };
}

/**
 * Grid track per property. Text grows (fr), short cells stay fixed, so a
 * typical view fits 1440 with no sideways scroll.
 */
export function trackFor(p: PropertyDef): string {
  switch (p.type) {
    case "title": return "minmax(150px, 1.1fr)";
    case "text": return "minmax(150px, 2fr)";
    // Wide enough for the icon + the whole label ("Required", "Labour").
    case "checkbox": return `${Math.min(140, Math.max(64, 46 + p.label.length * 7))}px`;
    case "date": return "116px";
    case "number": return "88px";
    case "person": return "120px";
    case "status": return "110px";
    case "select": return "minmax(96px, 140px)";
    default: return "120px";
  }
}

// ── Categories rail ────────────────────────────────────────────────────────

/** The next category to sweep after `current`, skipping not-required ones. */
export function nextCategory(required: string[], current: string): string | null {
  const i = required.indexOf(current);
  if (i < 0) return required[0] ?? null;
  return required[i + 1] ?? null;
}

// ── Dates ──────────────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "YYYY-MM-DD" → its parts, without a time zone shift. */
export function isoParts(iso: string | null | undefined): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/**
 * A stored date in the company's date format (System configuration). The
 * default, DD/MM/YYYY, reads as "17 Nov 2026" — AU, with the year.
 */
export function formatPropertyDate(iso: string | null | undefined, companyFormat?: string | null): string {
  const p = isoParts(iso);
  if (!p) return "";
  const [y, m, d] = p;
  if (companyFormat === "MM/DD/YYYY") return `${MONTHS[m - 1]} ${d}, ${y}`;
  if (companyFormat === "YYYY-MM-DD") return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function fromIsoDate(iso: string | null | undefined): Date | undefined {
  const p = isoParts(iso);
  return p ? new Date(p[0], p[1] - 1, p[2]) : undefined;
}
