// Response shapes for the company dashboard's Active Projects board and Leads
// widget (server/services/dashboardJobs.ts). Every money field is OPTIONAL:
// the server leaves it out entirely for users without dashboard.financial.

export interface BoardStage {
  key: string;
  name: string;
  color: string | null;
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
  /** Construction-stage KEY for construction jobs whose key is in the list; else null. */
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
