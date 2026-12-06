/**
 * Defects "Group by" (DEFECTS-PLAN-2026-12-03, PR 2): which group a defect
 * falls in, what the groups are called and in what order, and — for the web
 * board — what to change when a card is dropped in another group.
 *
 * Pure functions only. The phone keeps a small copy in
 * expo-mobile/src/lib/defects.ts (it can't import shared/); keep them in step.
 */
import {
  DEFECT_STAGE_LABELS,
  effectiveResponsible,
  type DefectStage,
} from "./defects";

export const DEFECT_GROUP_BYS = ["stage", "location", "responsible", "trade", "owner", "priority"] as const;
export type DefectGroupBy = (typeof DEFECT_GROUP_BYS)[number];

export const DEFECT_GROUP_BY_LABELS: Record<DefectGroupBy, string> = {
  stage: "Stage",
  location: "Room / location",
  responsible: "Who fixes it",
  trade: "Trade type",
  owner: "Checked by",
  priority: "Priority",
};

export function isDefectGroupBy(v: unknown): v is DefectGroupBy {
  return typeof v === "string" && (DEFECT_GROUP_BYS as readonly string[]).includes(v);
}

/** Key for "nothing set" in every grouping. */
export const NO_GROUP = "none";
/** Responsible = trade but no company picked yet. */
export const TRADE_UNPICKED = "trade";
const CONTACT = "c:";
/** A typed location with no picked location (older rows / free text). */
const TYPED_LOCATION = "t:";

const STAGE_ORDER: DefectStage[] = ["open", "sent", "accepted", "rejected", "fixed", "closed"];

/** The fields grouping reads — DefectView has all of them. */
export interface GroupableDefect {
  stage: string;
  priority: string;
  trade: string | null;
  locationId: string | null;
  location: string | null;
  responsible?: string | null;
  assignedContactId: string | null;
  assignedContactName: string | null;
  responsibleUserName?: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
}

export interface GroupingContext {
  /** Locations with parents, to find the top-level area ("Level 1"). */
  locations?: Array<{ id: string; parentId: string | null; name: string }>;
  /** Trade-type options in the company's order. */
  tradeOptions?: Array<{ key: string; name: string }>;
  /** Priority options in the company's order. */
  priorityOptions?: Array<{ key: string; name: string }>;
}

export interface DefectGroup {
  key: string;
  label: string;
}

/** Top-level location id for a location id (walks up parents; cycle-safe). */
export function topLocationId(
  locationId: string | null | undefined,
  locations: GroupingContext["locations"] = [],
): string | null {
  if (!locationId) return null;
  const byId = new Map(locations.map((l) => [l.id, l]));
  let cur = byId.get(locationId);
  if (!cur) return locationId;
  const seen = new Set<string>();
  while (cur.parentId && byId.has(cur.parentId) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parentId)!;
  }
  return cur.id;
}

/** Which group a defect sits in. */
export function defectGroupKey(d: GroupableDefect, by: DefectGroupBy, ctx: GroupingContext = {}): string {
  switch (by) {
    case "stage":
      return d.stage;
    case "priority":
      return d.priority || NO_GROUP;
    case "trade":
      return d.trade || NO_GROUP;
    case "owner":
      return d.ownerUserId || NO_GROUP;
    case "location": {
      const top = topLocationId(d.locationId, ctx.locations);
      if (top) return top;
      const typed = d.location?.trim();
      return typed ? `${TYPED_LOCATION}${typed.toLowerCase()}` : NO_GROUP;
    }
    case "responsible": {
      const r = effectiveResponsible(d);
      if (r === "trade") return d.assignedContactId ? `${CONTACT}${d.assignedContactId}` : TRADE_UNPICKED;
      return r ?? NO_GROUP;
    }
  }
}

const NONE_LABEL: Record<DefectGroupBy, string> = {
  stage: "—",
  location: "No location",
  responsible: "Not set",
  trade: "No trade type",
  owner: "No one yet",
  priority: "No priority",
};

/**
 * The groups to show, in order. Stage and priority always show every option
 * (short, fixed lists). The rest show the groups that have defects, plus the
 * "nothing set" group (so there's somewhere to drag to and from) and — for
 * Who fixes it — Our team and Client.
 */
export function defectGroups(defects: GroupableDefect[], by: DefectGroupBy, ctx: GroupingContext = {}): DefectGroup[] {
  if (by === "stage") return STAGE_ORDER.map((s) => ({ key: s, label: DEFECT_STAGE_LABELS[s] }));

  const present = new Map<string, GroupableDefect>();
  for (const d of defects) {
    const k = defectGroupKey(d, by, ctx);
    if (!present.has(k)) present.set(k, d);
  }
  const none: DefectGroup = { key: NO_GROUP, label: NONE_LABEL[by] };

  if (by === "priority") {
    const opts = ctx.priorityOptions ?? [];
    const out = opts.map((o) => ({ key: o.key, label: o.name }));
    for (const k of Array.from(present.keys())) {
      if (k !== NO_GROUP && !out.some((g) => g.key === k)) out.push({ key: k, label: k });
    }
    return present.has(NO_GROUP) ? [...out, none] : out;
  }

  if (by === "trade") {
    const opts = ctx.tradeOptions ?? [];
    const out: DefectGroup[] = [];
    for (const o of opts) if (present.has(o.key)) out.push({ key: o.key, label: o.name });
    for (const k of Array.from(present.keys())) {
      if (k !== NO_GROUP && !out.some((g) => g.key === k)) out.push({ key: k, label: k });
    }
    return [none, ...out];
  }

  if (by === "owner") {
    const out = Array.from(present.entries())
      .filter(([k]) => k !== NO_GROUP)
      .map(([k, d]) => ({ key: k, label: d.ownerName || "Former team member" }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return [none, ...out];
  }

  if (by === "location") {
    const byId = new Map((ctx.locations ?? []).map((l) => [l.id, l]));
    const out = Array.from(present.entries())
      .filter(([k]) => k !== NO_GROUP)
      .map(([k, d]) => ({ key: k, label: byId.get(k)?.name ?? d.location?.trim() ?? "Location" }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    return [none, ...out];
  }

  // responsible
  const trades = Array.from(present.entries())
    .filter(([k]) => k.startsWith(CONTACT))
    .map(([k, d]) => ({ key: k, label: d.assignedContactName || "Trade" }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [
    none,
    { key: "team", label: "Our team" },
    ...trades,
    ...(present.has(TRADE_UNPICKED) ? [{ key: TRADE_UNPICKED, label: "Trade (not picked)" }] : []),
    { key: "client", label: "Client" },
  ];
}

/** Defects bucketed by group, in `groups` order (groups with none are kept). */
export function groupDefects<T extends GroupableDefect>(
  defects: T[],
  by: DefectGroupBy,
  ctx: GroupingContext = {},
): Array<DefectGroup & { items: T[] }> {
  const groups = defectGroups(defects, by, ctx);
  const buckets = new Map(groups.map((g) => [g.key, [] as T[]]));
  for (const d of defects) {
    const k = defectGroupKey(d, by, ctx);
    if (!buckets.has(k)) { buckets.set(k, []); groups.push({ key: k, label: k }); }
    buckets.get(k)!.push(d);
  }
  return groups.map((g) => ({ ...g, items: buckets.get(g.key) ?? [] }));
}

/**
 * What to PATCH when a card is dropped into group `toKey` (not for stage —
 * stage moves go through /transition). null = this drop changes nothing / isn't
 * allowed (e.g. "Trade (not picked)": pick the company in the defect instead).
 */
export function patchForGroupDrop(by: Exclude<DefectGroupBy, "stage">, toKey: string): Record<string, unknown> | null {
  const val = toKey === NO_GROUP ? null : toKey;
  switch (by) {
    case "priority":
      return val ? { priority: val } : null;
    case "trade":
      return { trade: val };
    case "owner":
      return { ownerUserId: val };
    case "location":
      // A typed-only location has no id to move to — edit the defect instead.
      if (toKey.startsWith(TYPED_LOCATION)) return null;
      return { locationId: val };
    case "responsible":
      if (toKey === TRADE_UNPICKED) return null;
      if (toKey.startsWith(CONTACT)) return { responsible: "trade", assignedContactId: toKey.slice(CONTACT.length) };
      if (toKey === "team" || toKey === "client") return { responsible: toKey };
      return { responsible: null };
  }
}

/** Contact id in a Who-fixes-it group key, if it is a trade company. */
export function contactIdFromGroupKey(key: string): string | null {
  return key.startsWith(CONTACT) ? key.slice(CONTACT.length) : null;
}
