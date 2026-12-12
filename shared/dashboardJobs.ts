// Response shapes for the company dashboard's Active Projects board and Leads
// widget (server/services/dashboardJobs.ts). Every money field is OPTIONAL:
// the server leaves it out entirely for users without dashboard.financial.

/** A board column: one project sub-status (Field Settings → Project Status). */
export interface BoardStage {
  key: string;
  name: string;
  color: string | null;
  /** The phase its parent status belongs to. */
  phase: "pre_construction" | "construction";
}

type StatusOption = {
  id: string;
  key: string;
  name: string;
  color?: string | null;
  parentId?: string | null;
  systemPhase?: string | null;
  isActive?: boolean | null;
  sortOrder?: number | null;
};

/** A status option's phase: its own, else its parent's, else read from the parent's key. */
function phaseOfStatus(o: StatusOption, byId: Map<string, StatusOption>): string | null {
  if (o.systemPhase) return o.systemPhase;
  const parent = o.parentId ? byId.get(o.parentId) : undefined;
  if (parent?.systemPhase) return parent.systemPhase;
  const k = (parent?.key ?? "").toLowerCase().replace(/-/g, "_");
  if (k === "pre_construction" || k === "preconstruction" || k.startsWith("precon")) return "pre_construction";
  if (k === "construction" || k.startsWith("const")) return "construction";
  return null;
}

/**
 * The board's columns: the company's project sub-statuses in Pre-Construction
 * and Construction, in Field Settings order (parent order, then each
 * sub-status's order). Inactive ones are left out unless a job still holds it.
 */
export function boardStagesFromStatuses(options: StatusOption[], heldKeys: Set<string> = new Set()): BoardStage[] {
  const byId = new Map(options.map((o) => [o.id, o]));
  const parentOrder = (o: StatusOption) => (o.parentId ? byId.get(o.parentId)?.sortOrder ?? 0 : o.sortOrder ?? 0);
  return options
    .filter((o) => o.parentId && (o.isActive !== false || heldKeys.has(o.key)))
    .map((o) => ({ o, phase: phaseOfStatus(o, byId) }))
    .filter((x): x is { o: StatusOption; phase: "pre_construction" | "construction" } => x.phase === "pre_construction" || x.phase === "construction")
    .sort((a, b) => parentOrder(a.o) - parentOrder(b.o) || (a.o.sortOrder ?? 0) - (b.o.sortOrder ?? 0))
    .map(({ o, phase }) => ({ key: o.key, name: o.name, color: o.color ?? null, phase }));
}

export interface JobMoney {
  exGstCents: number;
  incGstCents: number;
  /** "Revised contract incl. 2 variations", "Latest proposal, 3 Nov", … */
  sourceLabel: string;
}

export interface BoardJob {
  id: string;
  name: string;
  phase: "pre_construction" | "construction";
  /** The job's project sub-status KEY when it's one of the board's columns; else null. */
  stage: string | null;
  clientName: string | null;
  /** Only with the financial permission; null = the job has no value. */
  value?: JobMoney | null;
  /** Claimed to date ÷ job value, ex GST, 0–100+ (rounded). null = no value. Financial only. */
  claimedPercent?: number | null;
}

export interface ActiveProjectsResponse {
  canMoney: boolean;
  stages: BoardStage[];
  jobs: BoardJob[];
}

/** Lead "last contact" tone: amber after 7 days, red after 14. */
export function lastContactTone(lastContactAt: string | null, now: Date = new Date()): "ok" | "amber" | "red" | "never" {
  if (!lastContactAt) return "never";
  const days = (now.getTime() - new Date(lastContactAt).getTime()) / 86_400_000;
  if (days > 14) return "red";
  if (days > 7) return "amber";
  return "ok";
}

export type LeadsPeriod = "month" | "quarter" | "year";

export interface LeadRow {
  id: string;
  name: string;
  clientName: string | null;
  /** The lead's sub-status name, e.g. "Quoting". */
  stageName: string | null;
  source: string | null;
  lastContactAt: string | null;
  value?: JobMoney | null;
}

export interface LeadsResponse {
  canMoney: boolean;
  period: LeadsPeriod;
  newLeads: number;
  quotesOut: { count: number; exGstCents?: number; incGstCents?: number };
  /** Same figure as the Pipeline Value KPI (Leads + Pre-con). Financial only. */
  pipeline?: { exGstCents: number; incGstCents: number };
  /** Leads created in the last 12 months that are decided. rate = null when none are. */
  winRate: { won: number; lost: number; rate: number | null };
  openCount: number;
  /** Open leads, last contact oldest first (never contacted first). */
  leads: LeadRow[];
}
