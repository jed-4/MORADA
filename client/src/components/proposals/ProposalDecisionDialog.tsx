import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { Contact, Proposal } from '@shared/schema';
import { revisionLabel } from './proposalDisplay';

export type ProposalDecision = 'accepted' | 'declined';

export interface DecisionDetails {
  signedByName: string;
  signedByEmail: string;
  rejectionReason: string;
}

interface Props {
  /** Null = closed. */
  decision: ProposalDecision | null;
  onClose: () => void;
  proposal: Proposal;
  client?: Contact;
  isPending: boolean;
  onConfirm: (decision: ProposalDecision, details: DecisionDetails) => void;
}

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/**
 * Record a decision the client gave some other way — by phone, on paper.
 *
 * Final, so it is confirmed rather than done on the click. An acceptance is
 * kept with a name and an email because that is what the signed record is; they
 * come filled in from the project's client.
 */
export function ProposalDecisionDialog({ decision, onClose, proposal, client, isPending, onConfirm }: Props) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (!decision) return;
    setName(client?.name ?? '');
    setEmail(client?.email ?? '');
    setReason('');
  }, [decision, client?.name, client?.email]);

  const accepting = decision === 'accepted';
  const label = `${proposal.name} ${revisionLabel(proposal.version)}`;
  const canConfirm = !isPending && (!accepting || (!!name.trim() && isEmail(email)));

  return (
    <Dialog open={!!decision} onOpenChange={(open) => { if (!open && !isPending) onClose(); }}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-proposal-decision">
        <DialogHeader>
          <DialogTitle>{accepting ? 'Mark as accepted?' : 'Mark as declined?'}</DialogTitle>
          <DialogDescription>
            {accepting
              ? `Records that the client agreed to ${label} outside Morada. It can't be undone, and the client's link stops taking a signature.`
              : `Records that the client turned down ${label}. It can't be undone — to quote again, create a revision.`}
          </DialogDescription>
        </DialogHeader>
        {accepting ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="decision-name">Accepted by</Label>
              <Input id="decision-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Client's name" data-testid="input-decision-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="decision-email">Their email</Label>
              <Input id="decision-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="client@example.com" data-testid="input-decision-email" />
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="decision-reason">Reason (optional)</Label>
            <Textarea id="decision-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder="Went with another builder" data-testid="input-decision-reason" />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isPending} data-testid="button-decision-cancel">Cancel</Button>
          <Button
            variant={accepting ? 'default' : 'destructive'}
            className={accepting ? 'bg-[#3B8160] text-white hover:bg-[#3B8160]/90' : undefined}
            disabled={!canConfirm}
            onClick={() => decision && onConfirm(decision, { signedByName: name.trim(), signedByEmail: email.trim(), rejectionReason: reason.trim() })}
            data-testid="button-decision-confirm"
          >
            {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : accepting ? <CheckCircle2 className="mr-2 h-4 w-4" /> : <XCircle className="mr-2 h-4 w-4" />}
            {accepting ? 'Mark as accepted' : 'Mark as declined'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
