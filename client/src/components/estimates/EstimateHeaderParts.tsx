import { useEffect, useState } from "react";
import { ignoreMenuHandoff } from "./menuPanel";
import { HEADER_CHIP, HEADER_CHIP_DOT } from "./HeaderChip";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Lock, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { usePeople } from "@/hooks/use-people";
import { personName } from "@/lib/people";
import { EstimateStatusPill } from "./EstimateStatusPill";
import { historyKey } from "./useEstimateHistory";
import type { HistoryListEntry } from "@shared/estimateHistory";
import { estimateLifecycle } from "@shared/estimateStatus";
import { formatAuDate, formatAuDateTime, formatUpdated, latestOf } from "@shared/estimateDates";

export const revLabel = (v: number | null | undefined) => "Rev " + String.fromCharCode(64 + (v ?? 1));

interface RevRow {
  id: string;
  projectId: string;
  name: string;
  version: number;
  status: string;
  isLocked: boolean;
}

/** "Rev D ▾" — switch revisions (revamp §1.3). */
export function RevPicker({
  current,
  versions,
  open,
  onOpenChange,
  onSelect,
  onNewRevision,
}: {
  current: RevRow;
  versions: RevRow[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSelect: (v: RevRow) => void;
  /** Present when a new revision can be cut from this one. */
  onNewRevision?: () => void;
}) {
  const list = versions.length ? [...versions].sort((a, b) => b.version - a.version) : [current];
  const latest = list.reduce((m, v) => Math.max(m, v.version ?? 1), 1);
  const superseded = current.version !== latest;
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={`${HEADER_CHIP} pr-1.5 hover:bg-[#E9E6E0] dark:hover:bg-[#3F3B37]`}
          title={superseded ? `Superseded — ${revLabel(latest)} is the latest` : "Switch revision"}
          data-testid="button-rev-picker"
        >
          <span aria-hidden className={`${HEADER_CHIP_DOT} bg-primary`} />
          {revLabel(current.version)}
          {superseded && <span className="font-normal text-muted-foreground">· superseded</span>}
          <ChevronDown className="h-3 w-3 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72" onFocusOutside={ignoreMenuHandoff} onInteractOutside={ignoreMenuHandoff}>
        <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Revisions
        </DropdownMenuLabel>
        {list.map((v) => (
          <DropdownMenuItem
            key={v.id}
            onSelect={() => v.id !== current.id && onSelect(v)}
            className="gap-2"
            data-testid={`rev-option-${v.id}`}
          >
            <Check className={cn("h-3.5 w-3.5 shrink-0", v.id === current.id ? "opacity-100" : "opacity-0")} />
            <span className="shrink-0 font-medium">{revLabel(v.version)}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {v.name && v.name !== current.name ? v.name : ""}
            </span>
            {v.isLocked && estimateLifecycle(v.status) !== "contract" && (
              <Lock className="h-3 w-3 shrink-0 text-muted-foreground/60" />
            )}
            <EstimateStatusPill status={v.status} data-testid={`rev-pill-${v.id}`} />
          </DropdownMenuItem>
        ))}
        {onNewRevision && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onNewRevision} className="gap-2" data-testid="rev-new">
              <Plus className="h-3.5 w-3.5" />
              New revision from {revLabel(current.version)}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const Sep = () => <span className="text-muted-foreground/40">·</span>;

/** Re-render every minute so "5m ago" moves on. */
function useMinuteTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * Project chip · Updated 2h ago by X · Created 3 Nov 2026 · 11 groups · 86 lines
 * (revamp §1.5). On an approved or contract estimate the "Updated" part says
 * who approved it and when instead.
 */
export function EstimateMetaLine({
  estimate,
  project,
  groupCount,
  lineCount,
}: {
  estimate: {
    id: string;
    status: string;
    createdAt: string | Date;
    updatedAt: string | Date;
    approvedAt?: string | Date | null;
    approvedById?: string | null;
    contractedAt?: string | Date | null;
    contractedById?: string | null;
  };
  project: { id: string; name: string } | null | undefined;
  groupCount: number;
  lineCount: number;
}) {
  const now = useMinuteTick();
  // Newest change and who made it. Shares its cache with the History popover.
  const { data: history } = useQuery<HistoryListEntry[]>({
    queryKey: historyKey(estimate.id),
    staleTime: 30_000,
  });
  const people = usePeople({ withArchived: false });
  // An undo is a change too, so the newest entry counts whether or not it's undone.
  const newest = history?.[0] ?? null;
  const updated = latestOf(estimate.updatedAt, newest?.createdAt);
  const updatedBy = newest && updated && new Date(newest.createdAt).getTime() === updated.getTime() ? newest.actorName : null;

  const life = estimateLifecycle(estimate.status);
  const stampAt = life === "contract" ? estimate.contractedAt ?? estimate.approvedAt : life === "approved" ? estimate.approvedAt : null;
  const stampById = life === "contract" ? estimate.contractedById ?? estimate.approvedById : estimate.approvedById;
  const stampBy = stampById ? personName(people.byId.get(stampById) ?? null) : "";

  return (
    <div className="flex min-w-0 items-center gap-2 overflow-hidden text-xs text-muted-foreground" data-testid="estimate-meta-line">
      {project && (
        <Link
          href={`/projects/${project.id}`}
          className="inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] bg-primary/10 pl-1.5 pr-[7px] text-[11px] font-medium text-foreground hover:bg-primary/15"
          data-testid="chip-estimate-project"
        >
          <span className="h-2 w-2 rounded-[2px] bg-primary" />
          {project.name}
        </Link>
      )}
      {stampAt ? (
        <>
          <Sep />
          <span className="truncate" data-testid="text-estimate-approved">
            {life === "contract" ? "Contracted" : "Approved"}
            {stampBy ? ` by ${stampBy}` : ""} · {formatAuDateTime(stampAt)}
          </span>
        </>
      ) : updated ? (
        <>
          <Sep />
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="truncate" data-testid="text-estimate-updated">
                Updated {formatUpdated(updated, now)}
                {updatedBy ? ` by ${updatedBy}` : ""}
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom">{formatAuDateTime(updated)}</TooltipContent>
          </Tooltip>
        </>
      ) : null}
      <Sep />
      <span className="shrink-0" data-testid="text-estimate-created">
        Created {formatAuDate(estimate.createdAt)}
      </span>
      <Sep />
      <span className="shrink-0" data-testid="text-estimate-counts">
        {groupCount} group{groupCount === 1 ? "" : "s"} · {lineCount} line{lineCount === 1 ? "" : "s"}
      </span>
    </div>
  );
}

/**
 * Under the meta line once the estimate is the project's estimate: "Rev D is
 * the contract · budget synced to project" (revamp §1.3). Approved keeps its
 * two-stage meaning — synced, and still editable.
 */
export function ContractNote({
  status,
  version,
  projectId,
}: {
  status: string;
  version: number;
  projectId: string;
}) {
  const life = estimateLifecycle(status);
  if (life !== "contract" && life !== "approved") return null;
  const contract = life === "contract";
  return (
    <div
      className="inline-flex max-w-full items-center gap-2 self-start rounded-md bg-status-success-bg/60 py-[7px] pl-2.5 pr-3 text-xs"
      data-testid="note-estimate-contract"
    >
      <Lock className="h-3 w-3 shrink-0 text-status-success" />
      <span className="font-medium text-status-success">
        {revLabel(version)} is {contract ? "the contract" : "approved"} · budget synced to project
      </span>
      <span className="hidden text-muted-foreground sm:inline">
        {contract ? "· changes now go through Variations" : "· still editable — the budget follows your edits"}
      </span>
      <Link href={`/projects/${projectId}/budget`} className="shrink-0 font-medium text-primary hover:underline">
        Open budget →
      </Link>
    </div>
  );
}

export function StatusPillTooltip({ children, text, side = "bottom" }: { children: React.ReactNode; text: string; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>{text}</TooltipContent>
    </Tooltip>
  );
}
