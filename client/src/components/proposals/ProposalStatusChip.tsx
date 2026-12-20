import { Archive, CheckCircle, Clock, Eye, FileCheck, FileText, Lock, Send, XCircle, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * How each proposal status reads, whatever a company's status list says.
 *
 * Labels and colours normally come from the configurable `proposal.status`
 * field category. Companies whose list predates a status (the seeder only
 * inserts options when a category is first created) had no row for it, so the
 * chip printed the raw key — a lowercase "expired" with a generic icon. These
 * are the fallbacks for that case, and the icons always come from here.
 */
const BUILT_IN: Record<string, { label: string; icon: LucideIcon; color: string }> = {
  draft: { label: 'Draft', icon: FileText, color: '#898680' },
  ready: { label: 'Ready', icon: Lock, color: '#6B6561' },
  sent: { label: 'Sent', icon: Send, color: '#87749A' },
  viewed: { label: 'Viewed', icon: Eye, color: '#87749A' },
  accepted: { label: 'Approved', icon: CheckCircle, color: '#3B8160' },
  rejected: { label: 'Declined', icon: XCircle, color: '#AE3737' },
  expired: { label: 'Expired', icon: Clock, color: '#B7791F' },
  // Not a status: a proposal keeps its own and is filed away (isArchived).
  archived: { label: 'Archived', icon: Archive, color: '#6B6561' },
  superseded: { label: 'Superseded', icon: FileCheck, color: '#898680' },
};

/**
 * Every status a proposal can show, in the order it goes through them, then any
 * the company added. For filters: a list that predates a status still finds it.
 */
export function proposalStatusChoices(configured: readonly { key: string; name?: string | null }[]): { value: string; label: string }[] {
  const builtIn = Object.keys(BUILT_IN).filter((key) => key !== 'archived');
  const choices = builtIn.map((key) => ({ value: key, label: proposalStatusLabel(key, configured.find((o) => o.key === key)?.name) }));
  const labels = new Set(choices.map((c) => c.label.toLowerCase()));
  for (const o of configured) {
    const label = proposalStatusLabel(o.key, o.name);
    if (o.key in BUILT_IN || labels.has(label.toLowerCase())) continue;
    choices.push({ value: o.key, label });
  }
  return choices;
}

const SEEDED_PASTELS = ['#82C8A2', '#DA988A'];

export function proposalStatusLabel(status: string | null | undefined, configured?: string | null): string {
  const key = String(status ?? 'draft');
  // Expired is computed, not chosen, so its wording is fixed: a configured
  // option still in lowercase or missing must not leak through.
  if (key === 'expired') return 'Expired';
  if (configured && configured.trim()) {
    // Stored as accepted / rejected, read as Approved / Declined. Seeded lists
    // still carry the old wording; a name the company chose is kept.
    const seeded = ['accepted', 'rejected'].includes(configured.trim().toLowerCase());
    if (!(seeded && (key === 'accepted' || key === 'rejected'))) return configured;
  }
  const builtIn = BUILT_IN[key];
  if (builtIn) return builtIn.label;
  const spaced = key.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

interface Props {
  status: string | null | undefined;
  /** The configured option's name, if the company has one. */
  configuredLabel?: string | null;
  /** The configured option's colour, if the company has one. */
  configuredColor?: string | null;
  className?: string;
  'data-testid'?: string;
}

export function ProposalStatusChip({ status, configuredLabel, configuredColor, className, ...rest }: Props) {
  const key = String(status ?? 'draft');
  const builtIn = BUILT_IN[key];
  const Icon = builtIn?.icon ?? FileCheck;
  // Expired keeps its amber whatever is configured, so a lapsed quote never
  // reads like a live one in the company's "sent" purple.
  // The seeded Approved / Declined pastels are too faint to read as text.
  const faint = SEEDED_PASTELS.includes(configuredColor?.toUpperCase() ?? '');
  const color = key === 'expired' || (faint && builtIn) ? builtIn.color : configuredColor || builtIn?.color || '#898680';
  return (
    <span
      className={cn(
        'inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium',
        className,
      )}
      style={{ backgroundColor: `${color}14`, color, borderColor: `${color}40` }}
      data-testid={rest['data-testid']}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {proposalStatusLabel(key, configuredLabel)}
    </span>
  );
}

/** The always-visible proposal revision chip: "Rev A", "Rev B"… — never hidden on Rev A. */
export function RevisionChip({ label, className, 'data-testid': testId }: { label: string; className?: string; 'data-testid'?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-[22px] shrink-0 items-center rounded-full border border-[#E5E2DC] bg-[#F6F3EE] px-2 text-xs font-medium text-[#6B6561] dark:border-[#36332F] dark:bg-[#24221F] dark:text-[#A39E98]',
        className,
      )}
      data-testid={testId}
    >
      {label}
    </span>
  );
}
