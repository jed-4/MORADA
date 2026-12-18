import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Estimate, EstimateGroup, EstimateItem, Proposal } from '@shared/schema';
import { computeProposalTotals } from '@shared/proposalTotals';
import { gstRuleFor } from '@shared/pricing';
import { estimateLifecycle } from '@shared/estimateStatus';
import { meaningfulDate } from '@shared/proposalExpiry';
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
  /** What the estimate prices the job at, inc GST, in cents. */
  totalCents: number;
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
export function useLinkedEstimate(estimateId: string | null | undefined): LinkedEstimateFacts | null {
  const { data } = useQuery<EstimateFull>({
    queryKey: ['/api/estimates', estimateId, 'full'],
    enabled: !!estimateId,
    staleTime: 30_000,
  });
  return useMemo(() => {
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
  }, [data]);
}

/**
 * The total to show for a proposal.
 *
 * Once sent, the figure frozen on the proposal row is the price — the client
 * holds it. Before that the row still carries the 0 it was created with, so
 * the live estimate's figure is shown instead. Null means there is nothing to
 * price it from yet.
 */
export function proposalDisplayTotalCents(
  proposal: Pick<Proposal, 'status' | 'totalAmount'>,
  linked: LinkedEstimateFacts | null,
): number | null {
  const frozen = Number(proposal.totalAmount ?? 0);
  const isDraftLike = proposal.status === 'draft' || proposal.status === 'ready';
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
