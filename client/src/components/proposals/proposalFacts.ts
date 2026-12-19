import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Estimate, EstimateGroup, EstimateItem, Proposal } from '@shared/schema';
import { computeProposalTotals } from '@shared/proposalTotals';
import { gstRuleFor } from '@shared/pricing';
import { estimateLifecycle } from '@shared/estimateStatus';
import { meaningfulDate } from '@shared/proposalExpiry';
import { isProposalEditable } from '@shared/proposalLock';
import { formatDate } from '@/lib/formatters';
import { revisionLabel } from './proposalDisplay';

interface EstimateFull {
  estimate: Estimate;
  groups: EstimateGroup[];
  items: EstimateItem[];
}

export interface LinkedEstimateFacts {
  estimate: Estimate;
  /** "Rev B" */
  revision: string;
  isContract: boolean;
  /** "Rev B (contract)" — the estimate's revision, never the proposal's. */
  label: string;
  /** What the estimate prices the job at, inc GST, in cents. Null when only
   *  the estimate's own row was loaded (a frozen proposal). */
  totalCents: number | null;
}

/**
 * The estimate a proposal is linked to, and what it prices the job at.
 *
 * Same query key the builder's PDF uses (['/api/estimates', id, 'full']), so
 * the header and the document share one request. The total goes through
 * computeProposalTotals — the function the server's recomputeProposalTotals
 * calls at send time — over the same rows, so the draft header and the figure
 * frozen on send are one number, not two that usually agree.
 */
export function useLinkedEstimate(
  estimateId: string | null | undefined,
  opts: { frozen?: boolean } = {},
): LinkedEstimateFacts | null {
  const frozen = opts.frozen === true;
  const { data } = useQuery<EstimateFull>({
    queryKey: ['/api/estimates', estimateId, 'full'],
    enabled: !!estimateId && !frozen,
    staleTime: 30_000,
  });
  // A frozen proposal shows its own stored PDF and total, so the only thing
  // left to say about the estimate is which one it was. The row alone answers
  // that; the full estimate is hundreds of KB of lines nothing would read.
  const { data: row } = useQuery<Estimate>({
    queryKey: ['/api/estimates', estimateId],
    enabled: !!estimateId && frozen,
    staleTime: 30_000,
  });
  return useMemo(() => {
    if (frozen) {
      if (!row) return null;
      const contracted = estimateLifecycle(row.status) === 'contract';
      const rev = revisionLabel(row.version);
      return { estimate: row, revision: rev, isContract: contracted, label: `${rev}${contracted ? ' (contract)' : ''}`, totalCents: null };
    }
    const e = data?.estimate;
    if (!e) return null;
    const totals = computeProposalTotals(data.items as never, {
      projectMarkupPercent: e.projectMarkupPercent,
      taxRate: e.taxRate,
      estimateId: e.id,
      gstRule: gstRuleFor(e),
      groups: data.groups as never,
    });
    const isContract = estimateLifecycle(e.status) === 'contract';
    const revision = revisionLabel(e.version);
    return {
      estimate: e,
      revision,
      isContract,
      label: `${revision}${isContract ? ' (contract)' : ''}`,
      totalCents: totals.totalCents,
    };
  }, [data, row, frozen]);
}

type FrozenFacts = Pick<Proposal, 'id' | 'status' | 'sentPdfPath'> & { hasSentPdf?: boolean };

/**
 * Where a locked proposal's stored PDF is served from, or null if it has none.
 *
 * Sent proposals store the file the client was given; a Ready one stores the
 * document as it was when it was locked. The version in the query string is
 * the file itself: unlock, edit and lock again and the same proposal has a new
 * file, which a browser holding yesterday's would otherwise never ask for.
 */
export function frozenPdfHref(proposal: FrozenFacts | null | undefined): string | null {
  if (!proposal || isProposalEditable(proposal.status)) return null;
  if (!(proposal.hasSentPdf ?? !!proposal.sentPdfPath)) return null;
  const file = proposal.sentPdfPath?.split('/').pop();
  return `/api/proposals/${proposal.id}/frozen-pdf${file ? `?v=${encodeURIComponent(file)}` : ''}`;
}

/**
 * The total to show for a proposal.
 *
 * Once sent, the figure frozen on the proposal row is the price — the client
 * holds it. Before that the row still carries the 0 it was created with, so
 * the live estimate's figure is shown instead. A Ready proposal locked with
 * its PDF stored counts as frozen: its total was taken with that PDF. Null
 * means there is nothing to price it from yet.
 */
export function proposalDisplayTotalCents(
  proposal: Pick<Proposal, 'id' | 'status' | 'totalAmount' | 'sentPdfPath'> & { hasSentPdf?: boolean },
  linked: LinkedEstimateFacts | null,
): number | null {
  const frozen = Number(proposal.totalAmount ?? 0);
  const isDraftLike =
    proposal.status === 'draft' || (proposal.status === 'ready' && !frozenPdfHref(proposal));
  if (!isDraftLike && frozen) return frozen;
  if (linked) return linked.totalCents;
  return frozen || null;
}

/**
 * A proposal date in Morada's Australian form — "14 Jan 2027" — or "—".
 * The legacy 1970 placeholder (a date cleared before #363) reads as unset.
 */
export function formatProposalDate(value: Date | string | null | undefined): string {
  const d = meaningfulDate(value);
  return d ? formatDate(d, 'd MMM yyyy') : '—';
}
