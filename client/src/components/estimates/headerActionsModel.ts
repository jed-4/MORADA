/**
 * Header actions (revamp §4.1): which proposal is "this estimate's", and what
 * Export PDF / Send to client do with it. The PDF and the send itself belong
 * to the proposal (its builder renders the document and owns the send
 * dialog), so the estimate header hands over to that — never sending itself.
 */

export interface ProposalLike {
  id: string;
  name?: string | null;
  proposalNumber?: string | null;
  estimateId?: string | null;
  status?: string | null;
  version?: number | null;
  updatedAt?: string | Date | null;
  sentAt?: string | Date | null;
  /** Saved proposal total, cents inc GST. */
  totalAmount?: number | null;
}

const DEAD = new Set(["superseded", "archived", "cancelled"]);
const time = (d: string | Date | null | undefined) => (d ? new Date(d).getTime() || 0 : 0);

/**
 * The proposal quoting this estimate: one made from THIS revision first, else
 * one made from another revision of the same estimate. Superseded / archived
 * proposals don't count. Newest version, then newest edit, wins.
 */
export function pickLinkedProposal<P extends ProposalLike>(
  proposals: P[] | null | undefined,
  estimateId: string,
  familyIds: string[] = [],
): P | null {
  const live = (proposals ?? []).filter((p) => !DEAD.has(String(p.status ?? "")));
  const newest = (list: P[]) =>
    list.sort((a, b) => (b.version ?? 1) - (a.version ?? 1) || time(b.updatedAt) - time(a.updatedAt))[0] ?? null;
  const exact = newest(live.filter((p) => p.estimateId === estimateId));
  if (exact) return exact;
  const family = new Set(familyIds);
  return newest(live.filter((p) => p.estimateId && family.has(p.estimateId)));
}

export type SendState =
  | { kind: "none" }
  | { kind: "draft"; proposal: ProposalLike }
  | { kind: "sent"; proposal: ProposalLike };

const SENT = new Set(["sent", "viewed", "accepted", "rejected", "expired"]);

export function sendState(p: ProposalLike | null): SendState {
  if (!p) return { kind: "none" };
  return SENT.has(String(p.status ?? "")) ? { kind: "sent", proposal: p } : { kind: "draft", proposal: p };
}

export function proposalLabel(p: ProposalLike): string {
  const num = p.proposalNumber ? ` #${p.proposalNumber}` : "";
  const rev = (p.version ?? 1) > 1 ? ` · Rev ${String.fromCharCode(64 + (p.version ?? 1))}` : "";
  return `${p.name || "Proposal"}${num}${rev}`;
}

/** Where each action lands. `send=1` only opens the send dialog over the PDF. */
export function proposalHref(projectId: string, p: ProposalLike, opts: { send?: boolean } = {}): string {
  return `/projects/${projectId}/proposals/${p.id}${opts.send ? "?send=1" : ""}`;
}

export type SaveStatus = "idle" | "saving" | "saved" | "error";

/** "Saving…" while anything is in flight; otherwise what the last save did. */
export function saveStatus(pending: number, last: "success" | "error" | null): SaveStatus {
  if (pending > 0) return "saving";
  if (last === "error") return "error";
  if (last === "success") return "saved";
  return "idle";
}

/**
 * The proposal's saved total vs the estimate's. The estimate is the money
 * truth, so a gap means the proposal is stale — say so before anyone sends it.
 * Null when there's nothing to compare.
 */
export function totalMismatch(
  p: ProposalLike | null,
  estimateTotalCents: number | null,
): { proposalCents: number; estimateCents: number } | null {
  if (!p || estimateTotalCents === null || p.totalAmount == null) return null;
  const proposalCents = Math.round(Number(p.totalAmount));
  if (!Number.isFinite(proposalCents) || Math.abs(proposalCents - estimateTotalCents) <= 1) return null;
  return { proposalCents, estimateCents: estimateTotalCents };
}
