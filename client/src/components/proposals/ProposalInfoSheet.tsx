import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatCents } from '@shared/money';
import { meaningfulDate, expiryBeforeSentError } from '@shared/proposalExpiry';
import type { Contact, InsertProposal, Project, Proposal } from '@shared/schema';
import { formatViewedTooltip, revisionLabel } from './proposalDisplay';
import { formatProposalDate, type LinkedEstimateFacts } from './proposalFacts';
import { ProposalStatusChip, RevisionChip } from './ProposalStatusChip';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  proposal: Proposal;
  displayStatus: string;
  project?: Project;
  client?: Contact;
  linked: LinkedEstimateFacts | null;
  totalCents: number | null;
  /** Saves a new "valid until" — the one field a sent proposal still takes. */
  onUpdate?: (updates: Partial<InsertProposal>) => void;
}

function toDateInput(value: unknown): string {
  const d = meaningfulDate(value as Date | string | null | undefined);
  return d ? d.toISOString().slice(0, 10) : '';
}

/**
 * The compact, read-only facts of a locked proposal.
 *
 * A sent proposal's document is frozen, so this is not an editor. The one
 * exception is "Valid until": moving it is how a lapsed quote is put back in
 * front of the client without burning a revision (LOCKED_WRITABLE_FIELDS).
 */
export function ProposalInfoSheet({ open, onOpenChange, proposal, displayStatus, project, client, linked, totalCents, onUpdate }: Props) {
  const canMoveExpiry = !!onUpdate && ['sent', 'viewed', 'expired'].includes(proposal.status ?? '');
  const [expiry, setExpiry] = useState(() => toDateInput(proposal.expiryDate));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setExpiry(toDateInput(proposal.expiryDate)); setError(null); }, [proposal.expiryDate, open]);

  const rows: Array<[string, React.ReactNode]> = [
    ['Proposal', proposal.proposalNumber || '—'],
    ['Project', project?.name ?? '—'],
    ['Estimate', linked ? `${linked.label} — ${linked.estimate.name}` : proposal.estimateId ? 'Linked' : 'None linked'],
    ['Sent', formatProposalDate(proposal.sentDate)],
    ['Total', totalCents ? `${formatCents(totalCents)} inc GST` : '—'],
    ['Seen', formatViewedTooltip(proposal.viewCount ?? 0, proposal.lastViewedAt, proposal.viewerDevice)],
  ];
  const sentTo = (proposal.sentTo as Array<{ name?: string; email: string }> | null) ?? [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-sm" data-testid="sheet-proposal-details">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            {proposal.name}
          </SheetTitle>
          <SheetDescription className="flex items-center gap-2">
            <RevisionChip label={revisionLabel(proposal.version)} />
            <ProposalStatusChip status={displayStatus} />
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Lock className="h-3 w-3" /> Read-only
            </span>
          </SheetDescription>
        </SheetHeader>

        <dl className="mt-5 divide-y divide-[#EFECE7] text-sm dark:divide-[#36332F]">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 py-2">
              <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
              <dd className="min-w-0 text-right text-[13px] text-foreground">{value}</dd>
            </div>
          ))}
          <div className="py-2.5 space-y-1.5">
            <Label htmlFor="info-valid-until" className="text-xs text-muted-foreground">Valid until</Label>
            {canMoveExpiry ? (
              <>
                <Input
                  id="info-valid-until"
                  type="date"
                  value={expiry}
                  onChange={(e) => {
                    const value = e.target.value;
                    setExpiry(value);
                    if (!value) return;
                    const problem = expiryBeforeSentError(proposal.sentDate, new Date(value));
                    setError(problem);
                    if (!problem) onUpdate?.({ expiryDate: new Date(value) } as Partial<InsertProposal>);
                  }}
                  className="h-8 text-xs"
                  data-testid="input-info-valid-until"
                />
                <p className="text-[11px] text-muted-foreground">
                  {error ?? `Currently ${formatProposalDate(proposal.expiryDate)}. Moving it later re-opens a lapsed quote — no revision needed.`}
                </p>
              </>
            ) : (
              <p className="text-[13px]">{formatProposalDate(proposal.expiryDate)}</p>
            )}
          </div>
          <div className="py-2.5 space-y-1">
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Client contact (from project)</p>
            <p className="text-[13px] text-foreground">
              {client ? [client.name, client.email].filter(Boolean).join(' · ') : 'No client contact on the project'}
            </p>
          </div>
          {sentTo.length > 0 && (
            <div className="py-2.5 space-y-1">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Sent to</p>
              {sentTo.map((r) => (
                <p key={r.email} className="text-[13px] text-foreground">{r.name ? `${r.name} · ${r.email}` : r.email}</p>
              ))}
            </div>
          )}
        </dl>
      </SheetContent>
    </Sheet>
  );
}
