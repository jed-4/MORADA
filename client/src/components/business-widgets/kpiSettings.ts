/**
 * Business KPIs widget settings: what's saved in `widget.config`, and the
 * one place that reads it (Tiles, List, the Edit KPIs dialog and its live
 * preview all go through readKpiSettings, so they can't disagree).
 *
 * Saved keys (all optional; a widget with no config gets the defaults):
 *   selectedKpis  KPIKey[]   concrete keys, in display order
 *   kpiSources    { revenue?, outstanding? }: "morada" | "xero"
 *   kpiTargets    { [KPIKey]: { month|quarter|year|all: number } }
 *   view          "list" (absent = tiles)
 *   columns       1–4 (absent = auto; tiles only)
 *   showChange    false hides change chips (absent = shown)
 *   showTarget    false hides target bars (absent = shown)
 *   cashXero      { accountIds, balanceType, showAccounts? }
 *   pipelineStages "lead" | "pre_construction" (absent = both)
 *   jobValues     KPIKey[]   job-count KPIs that also show their $ total
 *   period        "month" | "quarter" | "year"
 *
 * Revenue and Outstanding exist in Morada and Xero flavours. They are ONE
 * row in the editor with a source switch; selectedKpis still stores the
 * concrete key, so Tiles/List need no source logic. Old configs could tick
 * both: normalizeSelection keeps Morada and drops the Xero twin.
 */
import {
  KPI_DEFINITIONS,
  DEFAULT_SELECTED_KPIS,
  type KPIDefinition,
  type KPIKey,
  type KPIPeriod,
} from "./kpiDefinitions";

export type KpiSource = "morada" | "xero";
export type MergedKpiId = "revenue" | "outstanding";

/** The Morada / Xero versions of the merged KPIs. */
export const MERGED: Record<MergedKpiId, Record<KpiSource, KPIKey>> = {
  revenue: { morada: "revenue_buildpro", xero: "revenue_xero" },
  outstanding: { morada: "outstanding_buildpro", xero: "outstanding_xero" },
};

/** One editor row: a plain KPI, or a merged one with a source switch. */
export type KpiItemId = Exclude<KPIKey, `${MergedKpiId}_${"buildpro" | "xero"}`> | MergedKpiId;

export function mergedIdOf(key: KPIKey): MergedKpiId | null {
  for (const id of Object.keys(MERGED) as MergedKpiId[]) {
    if (MERGED[id].morada === key || MERGED[id].xero === key) return id;
  }
  return null;
}

export function itemIdOf(key: KPIKey): KpiItemId {
  return (mergedIdOf(key) ?? key) as KpiItemId;
}

export function sourceOf(key: KPIKey): KpiSource {
  const id = mergedIdOf(key);
  return id && MERGED[id].xero === key ? "xero" : "morada";
}

/** The concrete key for an editor row and source. */
export function keyFor(item: KpiItemId, source: KpiSource): KPIKey {
  return item in MERGED ? MERGED[item as MergedKpiId][source] : (item as KPIKey);
}

/** Groups, in display order: the widget follows group order, then row order. */
export const KPI_GROUPS: { title: string; items: KpiItemId[] }[] = [
  { title: "Jobs", items: ["in_construction", "pre_construction", "leads", "pipeline_value"] },
  { title: "Money", items: ["revenue", "outstanding", "cash_xero", "variations_approved"] },
];

/** Which not-yet-started jobs Pipeline Value adds up. */
export type PipelineStages = "lead" | "pre_construction" | "both";

export const PIPELINE_STAGE_LABEL: Record<PipelineStages, string> = {
  lead: "Leads",
  pre_construction: "Pre-con",
  both: "Both",
};

/**
 * A KPI's definition with this widget's choices applied. Pipeline Value asks
 * for its stages in the URL path (so `?period=` still appends cleanly and
 * each choice caches apart) and names them unless it's both.
 */
export function kpiDefFor(key: KPIKey, pipeline: PipelineStages): KPIDefinition {
  const def = KPI_DEFINITIONS[key];
  if (key !== "pipeline_value" || !def) return def;
  return {
    ...def,
    endpoint: `${def.endpoint}/${pipeline}`,
    label: pipeline === "both" ? def.label : `Pipeline · ${PIPELINE_STAGE_LABEL[pipeline]}`,
  };
}

export function groupOf(key: KPIKey): number {
  const id = itemIdOf(key);
  const i = KPI_GROUPS.findIndex((g) => g.items.includes(id));
  return i < 0 ? KPI_GROUPS.length : i;
}

/** Stable sort by group; keeps the saved order inside each group. */
export function orderByGroups(keys: KPIKey[]): KPIKey[] {
  return keys
    .map((k, i) => ({ k, i, g: groupOf(k) }))
    .sort((a, b) => a.g - b.g || a.i - b.i)
    .map((x) => x.k);
}

export interface NormalizedSelection {
  keys: KPIKey[];
  /** Merged KPIs that had both versions ticked; the Xero one was dropped. */
  droppedXero: MergedKpiId[];
}

/** Valid, de-duplicated, one source per merged KPI (Morada wins), grouped. */
export function normalizeSelection(raw: unknown): NormalizedSelection {
  const list = Array.isArray(raw) ? raw : [];
  const valid = list.filter((k): k is KPIKey => typeof k === "string" && k in KPI_DEFINITIONS);
  const seen = new Set<KPIKey>();
  const unique = valid.filter((k) => (seen.has(k) ? false : (seen.add(k), true)));
  const droppedXero: MergedKpiId[] = [];
  const keys = unique.filter((k) => {
    const id = mergedIdOf(k);
    if (!id || sourceOf(k) !== "xero") return true;
    if (unique.includes(MERGED[id].morada)) {
      droppedXero.push(id);
      return false;
    }
    return true;
  });
  return { keys: orderByGroups(keys.length > 0 ? keys : DEFAULT_SELECTED_KPIS), droppedXero };
}

export type KpiTargets = Partial<Record<KPIKey, Partial<Record<KPIPeriod | "all", number>>>>;
export type KpiColumns = "auto" | 1 | 2 | 3 | 4;

export interface KpiCashConfig {
  accountIds: string[];
  balanceType: "statement" | "xero";
  /** Also list each bank account's balance under the total. */
  showAccounts?: boolean;
}

export interface KpiSettings {
  keys: KPIKey[];
  sources: Record<MergedKpiId, KpiSource>;
  targets: KpiTargets;
  view: "tiles" | "list";
  columns: KpiColumns;
  showChange: boolean;
  showTarget: boolean;
  cash: KpiCashConfig;
  pipeline: PipelineStages;
  /** Job-count KPIs showing "3 · $1.34M" rather than just "3". */
  jobValues: KPIKey[];
  period: KPIPeriod;
}

export function readKpiSettings(config: Record<string, any> | undefined): KpiSettings {
  const c = config ?? {};
  const { keys } = normalizeSelection(c.selectedKpis);
  const savedSources = (c.kpiSources ?? {}) as Partial<Record<MergedKpiId, KpiSource>>;
  const sources = {} as Record<MergedKpiId, KpiSource>;
  for (const id of Object.keys(MERGED) as MergedKpiId[]) {
    // A ticked KPI's key says its source; otherwise the remembered choice.
    const ticked = keys.find((k) => mergedIdOf(k) === id);
    sources[id] = ticked ? sourceOf(ticked) : savedSources[id] === "xero" ? "xero" : "morada";
  }
  const rawCash = (c.cashXero ?? {}) as Partial<KpiCashConfig>;
  return {
    keys,
    sources,
    targets: c.kpiTargets && typeof c.kpiTargets === "object" ? (c.kpiTargets as KpiTargets) : {},
    view: c.view === "list" ? "list" : "tiles",
    columns: ([1, 2, 3, 4].includes(c.columns) ? c.columns : "auto") as KpiColumns,
    showChange: c.showChange !== false,
    showTarget: c.showTarget !== false,
    cash: {
      accountIds: Array.isArray(rawCash.accountIds)
        ? rawCash.accountIds.filter((s): s is string => typeof s === "string")
        : [],
      // Default is the reconciled Xero balance (Jed, 2026-10-23).
      balanceType: rawCash.balanceType === "statement" ? "statement" : "xero",
      showAccounts: rawCash.showAccounts === true,
    },
    jobValues: Array.isArray(c.jobValues)
      ? c.jobValues.filter((k: unknown): k is KPIKey => typeof k === "string" && !!KPI_DEFINITIONS[k as KPIKey]?.jobStage)
      : [],
    pipeline: c.pipelineStages === "lead" || c.pipelineStages === "pre_construction" ? c.pipelineStages : "both",
    period: (["month", "quarter", "year"].includes(c.period) ? c.period : "month") as KPIPeriod,
  };
}

/** The config to save for these settings (keeps unrelated keys). */
export function writeKpiSettings(config: Record<string, any> | undefined, s: KpiSettings): Record<string, any> {
  const next: Record<string, any> = {
    ...(config ?? {}),
    selectedKpis: orderByGroups(s.keys),
    kpiSources: s.sources,
    kpiTargets: s.targets,
    cashXero: s.cash,
  };
  if (s.view === "list") next.view = "list";
  else delete next.view;
  if (s.columns === "auto") delete next.columns;
  else next.columns = s.columns;
  if (s.showChange) delete next.showChange;
  else next.showChange = false;
  if (s.showTarget) delete next.showTarget;
  else next.showTarget = false;
  if (s.pipeline === "both") delete next.pipelineStages;
  else next.pipelineStages = s.pipeline;
  if (s.jobValues.length === 0) delete next.jobValues;
  else next.jobValues = s.jobValues;
  return next;
}
