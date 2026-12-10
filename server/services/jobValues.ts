// One place that answers "which jobs are at which phase, and what is each one
// worth?" for the company dashboard.
//
// The In Construction / Pre-Construction / Leads / Pipeline Value KPIs, the
// Active Projects board and the Leads widget all read THIS, so their counts
// and dollar figures cannot drift apart.
//
// A job's worth (Jed, 12-07):
//   1. Marked as Contract: the REVISED contract sum — frozen contract sum +
//      approved variations (isApprovedVariationStatus; "released" is NOT
//      approved — PR #550), the same figure as computeContractMetrics'
//      revisedContractPrice
//   2. else the linked estimate's total: projects.contractPrice, the cached
//      estimate total (inc GST) kept in step with the estimate until the job
//      is contracted
//   3. else (no estimate linked yet) the newest SENT proposal, at the price
//      frozen when it was sent
//   4. else the client's budget
//   5. else no value (null — shown as "—", never $0)
// Single-figure sources are stored inc GST; ex is backed out at 10%.
//
// A lead marked LOST (projects.lead_outcome = 'lost', 0156) is not pipeline:
// it is left out of every phase here.
import { and, desc, eq, inArray, isNotNull, ne, or, isNull } from "drizzle-orm";
import { db } from "../db";
import { projects, variations, proposals, clientInvoices, contacts } from "@shared/schema";
import { frozenContractTotalFrom, isApprovedVariationStatus } from "@shared/projectMetrics";
import { exGstFromInc } from "@shared/money";
import { isIssuedInvoice } from "@shared/invoiceMetrics";

export type JobPhase = "lead" | "pre_construction" | "construction";

export type JobValueSource =
  | { kind: "contract"; approvedVariations: number }
  | { kind: "estimate" }
  | { kind: "proposal"; sentAt: string | null }
  | { kind: "budget" };

export interface JobValueRow {
  id: string;
  name: string;
  phase: JobPhase;
  projectSubStatus: string | null;
  constructionStage: string | null;
  clientName: string | null;
  createdAt: Date;
  leadSource: string | null;
  leadLastContactAt: Date | null;
  /** null when the job has no value from any source. */
  exGstCents: number | null;
  incGstCents: number | null;
  source: JobValueSource | null;
}

/** "Revised contract incl. 2 variations" / "Latest proposal, 3 Nov" / … */
export function describeJobValueSource(source: JobValueSource | null): string | null {
  if (!source) return null;
  switch (source.kind) {
    case "contract":
      return source.approvedVariations === 0
        ? "Contract sum"
        : `Revised contract incl. ${source.approvedVariations} variation${source.approvedVariations === 1 ? "" : "s"}`;
    case "estimate":
      return "Linked estimate";
    case "proposal": {
      if (!source.sentAt) return "Latest proposal";
      const d = new Date(source.sentAt);
      return `Latest proposal, ${d.toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Sydney" })}`;
    }
    case "budget":
      return "Client budget";
  }
}

/** Unarchived, not-lost jobs in these phases, each with its value. */
export async function loadJobValues(companyId: string, phases: JobPhase[]): Promise<JobValueRow[]> {
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      phase: projects.currentSystemPhase,
      projectSubStatus: projects.projectSubStatus,
      constructionStage: projects.constructionStage,
      clientName: contacts.name,
      createdAt: projects.createdAt,
      leadSource: projects.leadSource,
      leadLastContactAt: projects.leadLastContactAt,
      contractedAt: projects.contractedAt,
      contractedTotalExGstCents: projects.contractedTotalExGstCents,
      contractedTotalIncGstCents: projects.contractedTotalIncGstCents,
      contractPrice: projects.contractPrice,
      clientBudget: projects.clientBudget,
    })
    .from(projects)
    .leftJoin(contacts, eq(contacts.id, projects.clientId))
    .where(
      and(
        eq(projects.companyId, companyId),
        inArray(projects.currentSystemPhase, phases),
        eq(projects.isArchived, false),
        or(isNull(projects.leadOutcome), ne(projects.leadOutcome, "lost")),
      ),
    );
  if (rows.length === 0) return [];

  const frozenOf = new Map(rows.map((p) => [p.id, frozenContractTotalFrom(p)]));
  const contracted = rows.filter((p) => frozenOf.get(p.id)).map((p) => p.id);
  // Only jobs with neither a contract nor a linked estimate need proposals.
  const needProposal = rows
    .filter((p) => !frozenOf.get(p.id) && !((Number(p.contractPrice) || 0) > 0))
    .map((p) => p.id);

  const [vars, sent] = await Promise.all([
    contracted.length === 0
      ? Promise.resolve([])
      : // variations.subtotal is the ex-GST sell price; totalAmount is inc GST.
        db
          .select({
            projectId: variations.projectId,
            status: variations.status,
            subtotal: variations.subtotal,
            totalAmount: variations.totalAmount,
          })
          .from(variations)
          .where(inArray(variations.projectId, contracted)),
    needProposal.length === 0
      ? Promise.resolve([])
      : db
          .select({
            projectId: proposals.projectId,
            sentDate: proposals.sentDate,
            subtotal: proposals.subtotal,
            totalAmount: proposals.totalAmount,
            snapshot: proposals.contentSnapshot,
          })
          .from(proposals)
          .where(and(inArray(proposals.projectId, needProposal), isNotNull(proposals.sentDate)))
          .orderBy(desc(proposals.sentDate)),
  ]);

  // Newest sent proposal per job (rows come newest first), at the price
  // frozen in its send snapshot.
  const latestSent = new Map<string, { ex: number; inc: number; sentAt: string | null }>();
  for (const p of sent) {
    if (!p.projectId || latestSent.has(p.projectId)) continue;
    const frozen = (p.snapshot as { proposal?: { subtotal?: unknown; totalAmount?: unknown } } | null)?.proposal;
    const inc = Number(frozen?.totalAmount ?? p.totalAmount) || 0;
    const ex = Number(frozen?.subtotal ?? p.subtotal) || exGstFromInc(inc);
    latestSent.set(p.projectId, { ex, inc, sentAt: p.sentDate ? new Date(p.sentDate).toISOString() : null });
  }

  const approved = new Map<string, { ex: number; inc: number; n: number }>();
  for (const v of vars) {
    if (!isApprovedVariationStatus(v.status)) continue;
    const a = approved.get(v.projectId) ?? { ex: 0, inc: 0, n: 0 };
    a.ex += Number(v.subtotal) || 0;
    a.inc += Number(v.totalAmount) || 0;
    a.n += 1;
    approved.set(v.projectId, a);
  }

  return rows.map((p): JobValueRow => {
    const base = {
      id: p.id,
      name: p.name,
      phase: p.phase as JobPhase,
      projectSubStatus: p.projectSubStatus,
      constructionStage: p.constructionStage,
      clientName: p.clientName ?? null,
      createdAt: p.createdAt,
      leadSource: p.leadSource,
      leadLastContactAt: p.leadLastContactAt,
    };
    const frozen = frozenOf.get(p.id);
    if (frozen) {
      const a = approved.get(p.id) ?? { ex: 0, inc: 0, n: 0 };
      return {
        ...base,
        exGstCents: frozen.exGstCents + a.ex,
        incGstCents: frozen.incGstCents + a.inc,
        source: { kind: "contract", approvedVariations: a.n },
      };
    }
    const estimateInc = Number(p.contractPrice) || 0;
    if (estimateInc > 0) {
      return { ...base, exGstCents: exGstFromInc(estimateInc), incGstCents: estimateInc, source: { kind: "estimate" } };
    }
    const quoted = latestSent.get(p.id);
    if (quoted) {
      return { ...base, exGstCents: quoted.ex, incGstCents: quoted.inc, source: { kind: "proposal", sentAt: quoted.sentAt } };
    }
    const budget = Number(p.clientBudget) || 0;
    if (budget > 0) {
      return { ...base, exGstCents: exGstFromInc(budget), incGstCents: budget, source: { kind: "budget" } };
    }
    return { ...base, exGstCents: null, incGstCents: null, source: null };
  });
}

/** Count + summed value — what the KPI tiles show. */
export function sumJobValues(rows: readonly JobValueRow[]): { count: number; exGstCents: number; incGstCents: number } {
  let ex = 0;
  let inc = 0;
  for (const r of rows) {
    ex += r.exGstCents ?? 0;
    inc += r.incGstCents ?? 0;
  }
  return { count: rows.length, exGstCents: ex, incGstCents: inc };
}

/**
 * Claimed to date per job, ex GST cents: the subtotal of every ISSUED client
 * invoice (not draft, not cancelled) — the same rule as "Invoiced" on the
 * project pages (shared/invoiceMetrics.ts). Cost-plus invoices count: they are
 * money claimed on the job.
 */
export async function loadClaimedExGstCents(projectIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (projectIds.length === 0) return out;
  const rows = await db
    .select({ projectId: clientInvoices.projectId, status: clientInvoices.status, subtotal: clientInvoices.subtotal })
    .from(clientInvoices)
    .where(inArray(clientInvoices.projectId, projectIds as string[]));
  for (const r of rows) {
    if (!isIssuedInvoice(r.status)) continue;
    out.set(r.projectId, (out.get(r.projectId) ?? 0) + (Number(r.subtotal) || 0));
  }
  return out;
}
