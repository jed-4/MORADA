import { Archive, ArchiveRestore, CheckCircle, RotateCcw, XCircle } from 'lucide-react';
import type { Proposal } from '@shared/schema';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import type { ProposalActions } from './proposalActions';
import type { ProposalCloseout } from './useProposalCloseout';

/** The close-out group of a ⋯ menu: the proposal's own, and each list row's. */
export function ProposalStatusMenuItems({ proposal, actions, closeout, suffix = '' }: {
  proposal: Proposal;
  actions: ProposalActions;
  closeout: ProposalCloseout;
  /** For test ids where several menus share a page. */
  suffix?: string;
}) {
  return (
    <>
      {actions.markApproved && (
        <DropdownMenuItem onSelect={() => closeout.approve([proposal])} data-testid={`menu-mark-approved${suffix}`}>
          <CheckCircle />
          Mark as approved…
        </DropdownMenuItem>
      )}
      {actions.markDeclined && (
        <DropdownMenuItem onSelect={() => closeout.decline([proposal])} data-testid={`menu-mark-declined${suffix}`}>
          <XCircle />
          Mark as declined…
        </DropdownMenuItem>
      )}
      {actions.reopen && (
        <DropdownMenuItem onSelect={() => closeout.reopen(proposal)} disabled={closeout.isPending} data-testid={`menu-reopen${suffix}`}>
          <RotateCcw />
          {proposal.status === 'accepted' ? 'Reopen…' : 'Reopen'}
        </DropdownMenuItem>
      )}
      {actions.archive && (
        <DropdownMenuItem onSelect={() => closeout.archive([proposal])} disabled={closeout.isPending} data-testid={`menu-archive${suffix}`}>
          <Archive />
          Archive
        </DropdownMenuItem>
      )}
      {actions.unarchive && (
        <DropdownMenuItem onSelect={() => closeout.unarchive([proposal])} disabled={closeout.isPending} data-testid={`menu-unarchive${suffix}`}>
          <ArchiveRestore />
          Unarchive
        </DropdownMenuItem>
      )}
    </>
  );
}
