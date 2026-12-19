/**
 * Closing proposals out: approve, decline, archive, and the way back.
 *
 * The proposal's own ⋯ menu, the list's row menu and the list's bulk bar all
 * use this, so each does the same thing, says the same thing and offers the
 * same Undo. Render `dialogs` once on the page.
 */
import { useState, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { Proposal } from '@shared/schema';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { patchProposalList } from './proposalActions';
import { ProposalDecisionDialog, type DecisionDetails, type ProposalDecision } from './ProposalDecisionDialog';
import { revisionLabel } from './proposalDisplay';

/**
 * Put a change on screen at once — the proposal's page and every proposals
 * list — then let the refetch confirm it. The lists' Active count is worked
 * out from these rows, so it moves with the click.
 */
export function applyProposalChange(id: string, changes: Partial<Proposal>) {
  queryClient.setQueryData<Proposal>(['/api/proposals', id], (old) => (old ? { ...old, ...changes } : old));
  queryClient.setQueryData<Proposal[]>(['/api/proposals'], (old) => patchProposalList(old, id, changes));
  queryClient.setQueriesData<Proposal[]>(
    { queryKey: ['/api/proposals'], predicate: (q) => typeof q.queryKey[1] === 'object' },
    (old) => patchProposalList(old, id, changes),
  );
}

type Step = 'approve' | 'decline' | 'archive' | 'unarchive' | 'reopen';
interface Job { step: Step; proposals: Proposal[]; details?: DecisionDetails; undoing?: boolean }

const DONE: Record<Step, string> = {
  approve: 'approved', decline: 'declined and archived', archive: 'archived', unarchive: 'unarchived', reopen: 'reopened',
};

/** What takes each step back. */
const UNDO: Partial<Record<Step, Step>> = { approve: 'reopen', decline: 'reopen', archive: 'unarchive' };

async function runStep(step: Step, id: string, details?: DecisionDetails): Promise<Proposal> {
  const decidedAt = details?.decidedAt.toISOString();
  switch (step) {
    case 'approve': {
      const res = (await apiRequest(`/api/proposals/${id}/accept`, 'POST', { decidedAt, note: details?.note || undefined })) as { proposal: Proposal };
      return res.proposal;
    }
    case 'decline':
      return (await apiRequest(`/api/proposals/${id}/reject`, 'POST', { decidedAt, rejectionReason: details?.note || undefined })) as Proposal;
    case 'reopen':
      return (await apiRequest(`/api/proposals/${id}/reopen`, 'POST', {})) as Proposal;
    default:
      return (await apiRequest(`/api/proposals/${id}`, 'PATCH', { isArchived: step === 'archive' })) as Proposal;
  }
}

export interface ProposalCloseout {
  approve: (proposals: Proposal[]) => void;
  decline: (proposals: Proposal[]) => void;
  archive: (proposals: Proposal[]) => void;
  unarchive: (proposals: Proposal[]) => void;
  reopen: (proposal: Proposal) => void;
  isPending: boolean;
  dialogs: ReactNode;
}

export function useProposalCloseout(): ProposalCloseout {
  const { toast } = useToast();
  const [deciding, setDeciding] = useState<{ decision: ProposalDecision; proposals: Proposal[] } | null>(null);
  const [reopening, setReopening] = useState<Proposal | null>(null);

  const mutation = useMutation({
    // One at a time: a failure half way leaves a clear line between the two.
    mutationFn: async ({ step, proposals, details }: Job) => {
      const done: Proposal[] = [];
      let error: unknown = null;
      for (const p of proposals) {
        try {
          applyProposalChange(p.id, await runStep(step, p.id, details));
          done.push(p);
        } catch (e) {
          error ??= e;
        }
      }
      if (done.length === 0) throw error ?? new Error('Nothing to update');
      return { done, error };
    },
    onSuccess: ({ done, error }, { step, proposals, undoing }) => {
      setDeciding(null);
      const what = proposals.length === 1
        ? 'Proposal'
        : error ? `${done.length} of ${proposals.length} proposals` : `${done.length} proposals`;
      const undo = undoing ? undefined : UNDO[step];
      toast({
        title: `${what} ${DONE[step]}`,
        description: error
          ? `The rest could not be updated: ${error instanceof Error ? error.message : 'try again in a moment.'}`
          : step === 'archive' && done.some((p) => p.sentDate)
            ? "The client's link is off until you unarchive it."
            : undefined,
        action: undo ? (
          <ToastAction
            altText="Undo"
            className="border"
            onClick={() => mutation.mutate({ step: undo, proposals: done, undoing: true })}
            data-testid="button-undo-closeout"
          >
            Undo
          </ToastAction>
        ) : undefined,
      });
    },
    onError: (e: unknown) => {
      toast({ title: 'Could not update it', description: e instanceof Error ? e.message : 'Try again in a moment.', variant: 'destructive' });
    },
    onSettled: () => { queryClient.invalidateQueries({ queryKey: ['/api/proposals'] }); },
  });

  const nameOf = (p: Proposal) => `${p.name} ${revisionLabel(p.version)}`;
  const decide = (decision: ProposalDecision) => (proposals: Proposal[]) => {
    if (proposals.length) setDeciding({ decision, proposals });
  };
  const run = (step: Step) => (proposals: Proposal[]) => {
    if (proposals.length) mutation.mutate({ step, proposals });
  };

  const dialogs = (
    <>
      <ProposalDecisionDialog
        decision={deciding?.decision ?? null}
        onClose={() => setDeciding(null)}
        several={(deciding?.proposals.length ?? 0) > 1}
        label={!deciding ? '' : deciding.proposals.length === 1 ? nameOf(deciding.proposals[0]) : `${deciding.proposals.length} proposals`}
        isPending={mutation.isPending}
        onConfirm={(decision, details) => {
          if (deciding) mutation.mutate({ step: decision === 'approved' ? 'approve' : 'decline', proposals: deciding.proposals, details });
        }}
      />
      <ConfirmDialog
        open={!!reopening}
        onOpenChange={(open) => { if (!open) setReopening(null); }}
        title={`Reopen "${reopening?.name ?? ''}"?`}
        description="It stops being Approved and goes back to the state it was in before. The estimate is not changed."
        confirmLabel="Reopen"
        onConfirm={() => {
          if (reopening) mutation.mutate({ step: 'reopen', proposals: [reopening] });
          setReopening(null);
        }}
      />
    </>
  );

  return {
    approve: decide('approved'),
    decline: decide('declined'),
    archive: run('archive'),
    unarchive: run('unarchive'),
    // Taking back an approval is worth a second look; a decline is not.
    reopen: (p) => (p.status === 'accepted' ? setReopening(p) : mutation.mutate({ step: 'reopen', proposals: [p] })),
    isPending: mutation.isPending,
    dialogs,
  };
}
