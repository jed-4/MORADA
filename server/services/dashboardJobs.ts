// Active Projects board + Leads widget for the company dashboard.
//
// Job values and the phase/active rule come from ./jobValues — the same
// helper behind the In Construction / Pre-Construction / Leads / Pipeline
// Value KPIs — so counts and dollars match those tiles exactly.
//
// Money is stripped HERE, server-side: without dashboard.financial the
// response carries no value, source, claimed %, quote $ or pipeline $.
import { and, eq, gte, inArray } from "drizzle-orm";
import { db } from "../db";
import { projects, proposals } from "@shared/schema";
import { storage } from "../storage";
import { exGstFromInc } from "@shared/money";
import {
  describeJobValueSource,
  loadClaimedExGstCents,
  loadJobValues,
  sumJobValues,
  type JobValueRow,
} from "./jobValues";
import type {
  ActiveProjectsResponse,
  BoardJob,
  JobMoney,
  LeadRow,
  LeadsPeriod,
  LeadsResponse,
} from "@shared/dashboardJobs";
import { boardStagesFromStatuses } from "@shared/dashboardJobs";

function moneyOf(r: JobValueRow): JobMoney | null {
  if (r.exGstCents == null || r.incGstCents == null) return null;
  return { exGstCents: r.exGstCents, incGstCents: r.incGstCents, sourceLabel: describeJobValueSource(r.source) ?? "" };
}

export async function loadActiveProjectsBoard(companyId: string, canMoney: boolean): Promise<ActiveProjectsResponse> {
  // Columns are the company's project statuses (Field Settings → Project
  // Status), the same list the Projects board uses — moving a job means
  // changing its status, nothing else to keep up.
  const [rows, statusCat] = await Promise.all([
    loadJobValues(companyId, ["pre_construction", "construction"]),
    storage.getFieldCategoryWithOptions("project.status", companyId),
  ]);
  const held = new Set(rows.map((r) => r.projectSubStatus).filter((k): k is string => !!k));
  const stages = boardStagesFromStatuses((statusCat?.options ?? []) as any[], held);
  const stageByKey = new Map(stages.map((s) => [s.key, s]));
  const claimed = canMoney ? await loadClaimedExGstCents(rows.map((r) => r.id)) : new Map<string, number>();

  const jobs: BoardJob[] = rows
    .map((r): BoardJob => {
      const job: BoardJob = {
        id: r.id,
        name: r.name,
        phase: r.phase === "construction" ? "construction" : "pre_construction",
        // Its status, when that's a column in the job's own phase (a status
        // that was deleted or sits under another phase = "No status").
        stage: r.projectSubStatus && stageByKey.get(r.projectSubStatus)?.phase === r.phase ? r.projectSubStatus : null,
        clientName: r.clientName,
      };
      if (canMoney) {
        const value = moneyOf(r);
        job.value = value;
        job.claimedPercent =
          value && value.exGstCents > 0 ? Math.round(((claimed.get(r.id) ?? 0) / value.exGstCents) * 100) : null;
      }
      return job;
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en-AU", { numeric: true, sensitivity: "base" }));

  return { canMoney, stages, jobs };
}

function periodStart(period: LeadsPeriod, now = new Date()): Date {
  if (period === "year") return new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  if (period === "quarter") return new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

type Transition = { fromPhase?: string | null; toPhase?: string | null };
function wasEverLead(p: { phase: string | null; transitions: unknown; leadNumber: string | null }): boolean {
  if (p.phase === "lead" || p.leadNumber) return true;
  const list = Array.isArray(p.transitions) ? (p.transitions as Transition[]) : [];
  return list.some((t) => t?.fromPhase === "lead");
}

export async function loadLeadsSummary(companyId: string, canMoney: boolean, period: LeadsPeriod): Promise<LeadsResponse> {
  const now = new Date();
  const yearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const since = periodStart(period, now);
  const earliest = since < yearAgo ? since : yearAgo;

  const [leadRows, preconRows, recent, statusCat] = await Promise.all([
    loadJobValues(companyId, ["lead"]),
    loadJobValues(companyId, ["pre_construction"]),
    // Jobs created in the last 12 months (or the period, if longer): new
    // leads + win rate.
    db
      .select({
        id: projects.id,
        phase: projects.currentSystemPhase,
        transitions: projects.phaseTransitions,
        leadNumber: projects.leadNumber,
        leadOutcome: projects.leadOutcome,
        createdAt: projects.createdAt,
        isBusiness: projects.isBusiness,
      })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), gte(projects.createdAt, earliest))),
    storage.getFieldCategoryWithOptions("project.status", companyId),
  ]);

  // New leads in the period: jobs created then that started life as a lead.
  let newLeads = 0;
  let won = 0;
  let lost = 0;
  for (const p of recent) {
    if (p.isBusiness || !wasEverLead(p)) continue;
    if (p.createdAt >= since) newLeads++;
    if (p.createdAt < yearAgo) continue;
    if (p.leadOutcome === "lost") lost++;
    else if (p.leadOutcome === "won" || (p.phase && p.phase !== "lead" && p.phase !== "archive")) won++;
  }

  // Quotes out: sent/viewed proposals (not yet accepted/rejected/expired) on
  // open leads and pre-con jobs, at the price frozen when sent.
  const openIds = [...leadRows, ...preconRows].map((r) => r.id);
  const quoteRows =
    openIds.length === 0
      ? []
      : await db
          .select({ status: proposals.status, subtotal: proposals.subtotal, totalAmount: proposals.totalAmount, snapshot: proposals.contentSnapshot })
          .from(proposals)
          .where(and(inArray(proposals.projectId, openIds), inArray(proposals.status, ["sent", "viewed"])));
  let qInc = 0;
  let qEx = 0;
  for (const q of quoteRows) {
    const frozen = (q.snapshot as { proposal?: { subtotal?: unknown; totalAmount?: unknown } } | null)?.proposal;
    const inc = Number(frozen?.totalAmount ?? q.totalAmount) || 0;
    qInc += inc;
    qEx += Number(frozen?.subtotal ?? q.subtotal) || exGstFromInc(inc);
  }

  const statusName = new Map<string, string>((statusCat?.options ?? []).map((o: any) => [o.key, o.name]));
  const leads: LeadRow[] = leadRows
    .map((r): LeadRow => {
      const row: LeadRow = {
        id: r.id,
        name: r.name,
        clientName: r.clientName,
        stageName: (r.projectSubStatus && statusName.get(r.projectSubStatus)) || null,
        source: r.leadSource,
        lastContactAt: r.leadLastContactAt ? new Date(r.leadLastContactAt).toISOString() : null,
      };
      if (canMoney) row.value = moneyOf(r);
      return row;
    })
    // Oldest contact first; never contacted is the most overdue of all.
    .sort((a, b) => {
      if (a.lastContactAt === b.lastContactAt) return a.name.localeCompare(b.name);
      if (!a.lastContactAt) return -1;
      if (!b.lastContactAt) return 1;
      return a.lastContactAt.localeCompare(b.lastContactAt);
    });

  const pipeline = sumJobValues([...leadRows, ...preconRows]);
  return {
    canMoney,
    period,
    newLeads,
    quotesOut: canMoney ? { count: quoteRows.length, exGstCents: qEx, incGstCents: qInc } : { count: quoteRows.length },
    ...(canMoney ? { pipeline: { exGstCents: pipeline.exGstCents, incGstCents: pipeline.incGstCents } } : {}),
    winRate: { won, lost, rate: won + lost > 0 ? Math.round((won / (won + lost)) * 100) : null },
    openCount: leads.length,
    leads,
  };
}
