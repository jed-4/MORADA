import type { Proposal } from '@shared/schema';
import { isProposalEditable, isProposalReady } from '@shared/proposalLock';
import { canRecordDecision, canRevise, isDecided } from '@shared/proposalLifecycle';

/**
 * What you can do with a proposal, by where it is in its life.
 *
 * One table, read by the proposal's header and ⋯ menu and by the list's row
 * menu, so a state cannot offer an action in one place and not another. The
 * server enforces the same gates (shared/proposalLifecycle.ts).
 *
 * A Ready proposal whose date has run out reads "Expired". It can be closed out
 * or requoted like any expired one, and still unlocked, as it never went out.
 */
export interface ProposalActions {
  send: boolean;
  lock: boolean;
  unlock: boolean;
  markSent: boolean;
  markApproved: boolean;
  markDeclined: boolean;
  createRevision: boolean;
  archive: boolean;
  unarchive: boolean;
  /** Take back an approval or a decline. Undecided but archived is `unarchive`. */
  reopen: boolean;
  remove: boolean;
}

const NONE: ProposalActions = {
  send: false, lock: false, unlock: false, markSent: false, markApproved: false, markDeclined: false,
  createRevision: false, archive: false, unarchive: false, reopen: false, remove: false,
};

export function proposalActions(
  proposal: Pick<Proposal, 'status' | 'isArchived'> & Partial<Pick<Proposal, 'expiryDate'>>,
): ProposalActions {
  const status = proposal.status ?? 'draft';
  const decided = isDecided(status);
  if (proposal.isArchived) return { ...NONE, unarchive: true, reopen: decided, createRevision: decided };
  if (isProposalEditable(status)) return { ...NONE, send: true, lock: true, archive: true, remove: true };
  // Superseded: history. The live revision is where things happen.
  if (status === 'superseded') return NONE;
  const decide = canRecordDecision(proposal);
  const createRevision = canRevise(proposal);
  const ready = isProposalReady(status);
  return {
    ...NONE,
    send: ready && !createRevision,
    unlock: ready,
    markSent: ready,
    markApproved: decide,
    markDeclined: decide,
    createRevision,
    archive: true,
    reopen: decided,
  };
}

/**
 * A proposals list with one row changed, for the moment before the refetch
 * lands — so the Active count moves with the click, not a second after it.
 */
export function patchProposalList<T>(list: T, id: string, changes: Partial<Proposal>): T {
  if (!Array.isArray(list)) return list;
  return list.map((p) => (p?.id === id ? { ...p, ...changes } : p)) as T;
}
