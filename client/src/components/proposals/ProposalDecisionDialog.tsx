import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DatePicker } from '@/components/DatePicker';
import { DECLINE_REASONS } from '@shared/proposalLifecycle';
import { cn } from '@/lib/utils';

export type ProposalDecision = 'approved' | 'declined';

export interface DecisionDetails {
  decidedAt: Date;
  /** Approval: the note. Decline: the reasons picked, and the note if any. */
  note: string;
}

interface Props {
  /** Null = closed. */
  decision: ProposalDecision | null;
  onClose: () => void;
  /** What is being decided: "Bathroom Renovation Rev A", or "3 proposals". */
  label: string;
  /** More than one proposal is being decided. */
  several?: boolean;
  isPending: boolean;
  onConfirm: (decision: ProposalDecision, details: DecisionDetails) => void;
}

const today = () => format(new Date(), 'yyyy-MM-dd');

/** A picked day as a moment: midday, or now when midday is still to come. */
function momentOn(ymd: string): Date | null {
  const d = new Date(`${ymd}T12:00:00`);
  if (!ymd || Number.isNaN(d.getTime())) return null;
  return d.getTime() > Date.now() ? new Date() : d;
}

/**
 * Record how a proposal ended when the client told you some other way.
 *
 * Approving sets the proposal's status and nothing else: no estimate or project
 * is contracted here, that happens inside Estimates.
 */
export function ProposalDecisionDialog({ decision, onClose, label, several, isPending, onConfirm }: Props) {
  const [on, setOn] = useState(today());
  const [note, setNote] = useState('');
  const [reasons, setReasons] = useState<string[]>([]);
  useEffect(() => {
    if (!decision) return;
    setOn(today());
    setNote('');
    setReasons([]);
  }, [decision]);

  const approving = decision === 'approved';
  const decidedAt = momentOn(on);
  const toggle = (r: string) => setReasons((now) => (now.includes(r) ? now.filter((x) => x !== r) : [...now, r]));

  const confirm = () => {
    if (!decision || !decidedAt) return;
    const picked = DECLINE_REASONS.filter((r) => reasons.includes(r)).join(', ');
    onConfirm(decision, {
      decidedAt,
      note: approving ? note.trim() : [picked, note.trim()].filter(Boolean).join(' — '),
    });
  };

  return (
    <Dialog open={!!decision} onOpenChange={(open) => { if (!open && !isPending) onClose(); }}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-proposal-decision">
        <DialogHeader>
          <DialogTitle>{approving ? 'Mark as approved' : 'Mark as declined'}</DialogTitle>
          <DialogDescription>
            {approving
              ? `The client said yes to ${label}. This only updates the proposal; contract the estimate in Estimates when you are ready.`
              : `The client said no to ${label}. ${several ? 'They move' : 'It moves'} to Archived, and you can reopen ${several ? 'them' : 'it'} from there.`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{approving ? 'Approval date' : 'Date declined'}</Label>
            <DatePicker value={on} max={today()} onChange={setOn} data-testid="input-decision-date" />
          </div>
          {!approving && (
            <div className="space-y-1.5">
              <Label>Reason (optional)</Label>
              <div className="flex flex-wrap gap-1.5" data-testid="chips-decline-reason">
                {DECLINE_REASONS.map((r) => {
                  const picked = reasons.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={picked}
                      onClick={() => toggle(r)}
                      className={cn(
                        'h-7 rounded-full border px-2.5 text-xs transition-colors',
                        picked
                          ? 'border-primary/40 bg-[hsl(var(--primary-light))] font-medium text-primary'
                          : 'border-[#E5E2DC] text-muted-foreground hover:text-foreground dark:border-[#36332F]',
                      )}
                      data-testid={`chip-decline-${r.toLowerCase().replace(/ /g, '-')}`}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="decision-note">Note (optional)</Label>
            <Textarea
              id="decision-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={400}
              placeholder={approving ? 'Confirmed by phone' : 'Went with another builder'}
              data-testid="input-decision-note"
            />
            <p className="text-xs text-muted-foreground">Kept on the project's activity feed.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isPending} data-testid="button-decision-cancel">Cancel</Button>
          <Button disabled={isPending || !decidedAt} onClick={confirm} data-testid="button-decision-confirm">
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {approving ? 'Mark as approved' : 'Mark as declined'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
