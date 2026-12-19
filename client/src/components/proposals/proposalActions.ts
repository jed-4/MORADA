import type { Proposal } from '@shared/schema';
import { isProposalEditable, isProposalReady } from '@shared/proposalLock';

/**
 * What you can do with a proposal from its own page, by where it is in its life.
 *
 * One table, read by the header and the ⋮ menu, so a state cannot offer an
 * action in one place and not the other. The server enforces the same gates
 * (requireEditableProposal, refuseArchivedProposal, STAFF_DECIDABLE_STATUSES).
 *
 * Judged on the STORED status: a Ready proposal whose date has run out reads
 * "Expired", but it never went out, so what it needs is still Unlock.
 */
export interface ProposalActions {
  send: boolean;
  lock: boolean;
  unlock: boolean;
  markSent: boolean;
  markAccepted: boolean;
  markDeclined: boolean;
  createRevision: boolean;
  archive: boolean;
  restore: boolean;
  remove: boolean;
}

const NONE: ProposalActions = {
  send: false, lock: false, unlock: false, markSent: false, markAccepted: false,
  markDeclined: false, createRevision: false, archive: false, restore: false, remove: false,
};

export function proposalActions(
  proposal: Pick<Proposal, 'status' | 'isArchived'>,
): ProposalActions {
  if (proposal.isArchived) return { ...NONE, restore: true };
  const status = proposal.status ?? 'draft';
  if (isProposalEditable(status)) return { ...NONE, send: true, lock: true, markSent: true, archive: true, remove: true };
  if (isProposalReady(status)) return { ...NONE, send: true, unlock: true, markSent: true, archive: true };
  switch (status) {
    case 'sent':
    case 'viewed':
    case 'expired':
      return { ...NONE, createRevision: true, markAccepted: true, markDeclined: true, archive: true };
    case 'accepted':
      return { ...NONE, archive: true };
    case 'rejected':
      return { ...NONE, createRevision: true, archive: true };
    default:
      // Superseded: history. The live revision is where things happen.
      return NONE;
  }
}

/**
 * A proposals list with one row changed, for the moment before the refetch
 * lands — so the Active count moves with the click, not a second after it.
 */
export function patchProposalList<T>(list: T, id: string, changes: Partial<Proposal>): T {
  if (!Array.isArray(list)) return list;
  return list.map((p) => (p?.id === id ? { ...p, ...changes } : p)) as T;
}
