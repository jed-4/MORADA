import { useEffect, useRef, useState, type ReactNode } from 'react';
import { format } from 'date-fns';
import { AlertCircle, Lock } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Contact, InsertProposal, Proposal, Project } from '@shared/schema';
import { revisionLabel } from './proposalDisplay';
import { DatePicker } from '@/components/DatePicker';
import { expiryFromDays, expiryFromInput, expiryToInput } from '@shared/proposalExpiry';

interface Props {
  proposal: Proposal;
  projects: Project[];
  /** True when the page is scoped to one project, so the project is fixed. */
  lockProject?: boolean;
  onProposalUpdate: (updates: Partial<InsertProposal>) => void;
  /** The estimate revision selector, rendered by the builder that owns it. */
  estimateSelector?: ReactNode;
  /** Whether an estimate revision is linked — drives the open-by-default rule. */
  hasEstimate: boolean;
  /** Structure picker: the standard set, or any saved company template. */
  templateSelector?: ReactNode;
  /** The project's client contact — who the proposal is addressed to. */
  client?: Contact;
}

const SAVE_DEBOUNCE_MS = 700;

/**
 * Proposal-level settings, at the top of the section list rather than behind an
 * unlabelled gear in the header. These are things you read as often as you edit
 * them, so they sit where they are named — collapsed once the proposal is set
 * up, and open on arrival while something essential is still missing.
 */
export function ProposalDetailsCard({
  proposal,
  projects,
  lockProject,
  onProposalUpdate,
  estimateSelector,
  hasEstimate,
  templateSelector,
  client,
}: Props) {
  // Open while the proposal is incomplete: an unlinked estimate means every
  // price in the document is blank, and that is not something to discover in
  // the preview.
  const [name, setName] = useState(proposal.name ?? '');
  const [expiry, setExpiry] = useState(() => expiryToInput(proposal.expiryDate));

  // Re-sync when the server's copy changes underneath us (revision switch,
  // another tab), but never while the field is mid-edit.
  const dirty = useRef(false);
  useEffect(() => {
    if (dirty.current) return;
    setName(proposal.name ?? '');
    setExpiry(expiryToInput(proposal.expiryDate));
  }, [proposal.name, proposal.expiryDate]);

  // Debounced autosave for the free-text fields. Selects write immediately —
  // there is no half-typed state to wait out.
  const pending = useRef<Partial<InsertProposal> | null>(null);
  const onUpdateRef = useRef(onProposalUpdate);
  onUpdateRef.current = onProposalUpdate;

  const flush = () => {
    if (!pending.current) return;
    onUpdateRef.current(pending.current);
    pending.current = null;
    dirty.current = false;
  };

  const queue = (updates: Partial<InsertProposal>) => {
    dirty.current = true;
    pending.current = { ...(pending.current ?? {}), ...updates };
  };

  useEffect(() => {
    if (!pending.current) return;
    const t = setTimeout(flush, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, expiry]);

  // Unmounting mid-debounce (switching tabs, leaving the page) must not drop
  // the last keystroke.
  useEffect(() => () => flush(), []);

  // Picked, not typed, so it saves at once — along with anything still waiting.
  const pickExpiry = (value: string) => {
    setExpiry(value);
    queue({ expiryDate: expiryFromInput(value) } as Partial<InsertProposal>);
    flush();
  };

  const needsAttention = !hasEstimate;
  const fieldLabel = 'text-[11px] font-medium text-muted-foreground';
  const field = 'h-8 text-[13px]';

  return (
    <div className="space-y-4 pt-4" data-testid="card-proposal-details">
      <div className="space-y-1.5">
        <Label className={fieldLabel}>Proposal name</Label>
        <Input
          value={name}
          onChange={(e) => { setName(e.target.value); queue({ name: e.target.value }); }}
          onBlur={flush}
          className={field}
          placeholder="Proposal name"
          data-testid="input-proposal-name"
        />
      </div>

      {/* The proposal's own revision. Read-only: a new one is made by
          "Create revision" once this one has gone out, never by typing. */}
      <div className="space-y-1.5">
        <Label className={fieldLabel}>Proposal rev</Label>
        <div
          className="flex h-8 items-center gap-2 rounded-md border border-[#E5E2DC] bg-[#F6F3EE] px-2.5 text-[13px] text-foreground dark:border-[#36332F] dark:bg-[#24221F]"
          data-testid="text-proposal-rev"
        >
          <Lock className="h-3 w-3 text-muted-foreground" />
          {revisionLabel(proposal.version)}
          {proposal.proposalNumber && (
            <span className="ml-auto text-xs text-muted-foreground whitespace-nowrap tabular-nums">{proposal.proposalNumber}</span>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className={fieldLabel}>Project</Label>
        <Select
          value={proposal.projectId || ''}
          onValueChange={(v) => onProposalUpdate({ projectId: v })}
          disabled={lockProject}
        >
          <SelectTrigger className={field} data-testid="select-project">
            <SelectValue placeholder="Select project" />
          </SelectTrigger>
          <SelectContent>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id} className="text-xs">{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* The estimate is what turns the document from prose into a quote.
          Its revision letter is the ESTIMATE's (Rev B) and is independent of
          the proposal's own (Rev A) — the picker says which is which. Any
          estimate on the project can be linked, contracted or not. */}
      <div className="space-y-1.5">
        <Label className={fieldLabel}>Estimate</Label>
        {estimateSelector ?? (
          <p className="text-xs text-muted-foreground">No project linked yet.</p>
        )}
        {needsAttention && (
          <p className="flex items-start gap-1 text-xs text-amber" data-testid="text-estimate-hint">
            <AlertCircle className="w-3 h-3 mt-0.5 flex-shrink-0" />
            <span>Choose an estimate — until you do, every price in the proposal prints blank.</span>
          </p>
        )}
      </div>

      {templateSelector && (
        <div className="space-y-1.5">
          <Label className={fieldLabel}>Structure / template</Label>
          {templateSelector}
        </div>
      )}

      <div className="space-y-1.5">
        <Label className={fieldLabel}>Pricing valid until</Label>
        <DatePicker
          value={expiry}
          onChange={pickExpiry}
          min={format(new Date(), 'yyyy-MM-dd')}
          allowClear
          placeholder="No end date"
          triggerClassName={field}
          data-testid="input-proposal-expiry"
        />
        <div className="flex items-center gap-1.5">
          {[14, 30].map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => pickExpiry(expiryToInput(expiryFromDays(days)))}
              className="h-6 rounded-full border border-[#E5E2DC] bg-card px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-[#F6F3EE] hover:text-foreground dark:border-[#36332F] dark:hover:bg-[#24221F]"
              title={`${days} days from today`}
              data-testid={`button-expiry-plus-${days}`}
            >
              +{days} days
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground" data-testid="text-proposal-expiry-au">
          {expiry ? 'Printed under the total and on the signature page' : 'Open-ended — you can set it when you send'}
        </p>
      </div>

      <div className="space-y-1 rounded-md border border-[#E9E9E7] px-3 py-2.5 dark:border-[#36332F]" data-testid="box-client-contact">
        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Client contact (from project)</p>
        {client ? (
          <>
            <p className="text-[13px] font-medium text-foreground">{client.name}</p>
            {[client.email, client.phone].filter(Boolean).length > 0 && (
              <p className="text-xs text-muted-foreground">{[client.email, client.phone].filter(Boolean).join(' · ')}</p>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">No client contact on the project. Add one on the project to address the proposal.</p>
        )}
      </div>
    </div>
  );
}
