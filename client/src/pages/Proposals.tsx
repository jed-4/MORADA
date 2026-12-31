import { NumberText } from "@/components/documents/DocumentNumber";
import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { usePageTitle } from "@/hooks/usePageTitle";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/EmptyState";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Plus,
  FileText,
  Search,
  Send,
  CheckCircle,
  XCircle,
  FileCheck,
  Archive,
  ArchiveRestore,
  Columns3,
  Eye,
  ChevronRight,
  Filter,
  MoreHorizontal,
  Trash2,
  Lock,
} from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/morada-data-table";
import { DataTableFilterBar } from "@/components/morada-data-table";
import {
  MoradaDataTable, MoradaPageHeader, MoradaTableToolbar, MoradaViewTabs, ToolbarPrimaryButton,
  fromColumnDefs, useMoradaTableState, type MoradaBulkAction, type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { type Proposal, type Project, type FieldCategoryWithOptions } from "@shared/schema";
import { ProjectIcon } from "@/components/ProjectIcon";
import { displayStatus, meaningfulDate } from "@shared/proposalExpiry";
import { ProposalStatusChip, proposalStatusChoices, proposalStatusLabel } from "@/components/proposals/ProposalStatusChip";
import { formatProposalDate, formatProposalExpiry } from "@/components/proposals/proposalFacts";
import { proposalActions } from "@/components/proposals/proposalActions";
import { useProposalCloseout } from "@/components/proposals/useProposalCloseout";
import { ProposalStatusMenuItems } from "@/components/proposals/ProposalStatusMenuItems";
import { isDecided, shownProposalStatus } from "@shared/proposalLifecycle";
import { revisionLabel, formatViewedTooltip } from "@/components/proposals/proposalDisplay";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatCents } from "@shared/money";
import { proposalNumberSortKey } from "@shared/proposalNumber";

export default function Proposals({ embedded }: { embedded?: boolean } = {}) {
  const [, setLocation] = useLocation();
  const params = useParams<{ projectId?: string }>();
  const pageTitle = usePageTitle({ pageName: "Proposals" });
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedProject, setSelectedProject] = useState("All");
  const [selectedStatus, setSelectedStatus] = useState("All");
  const [activeTab, setActiveTab] = useState<"active" | "completed" | "archived">("active");
  const isMobile = useIsMobile();
  const { toast } = useToast();

  useEffect(() => {
    if (params.projectId) {
      setSelectedProject(params.projectId);
    }
  }, [params.projectId]);

  const isProjectContext = !!params.projectId;

  const handleNewProposal = () => {
    if (isProjectContext) {
      setLocation(`/projects/${params.projectId}/proposals/new`);
    } else {
      setLocation('/proposals/new');
    }
  };

  /** The family the Delete dialog is asking about, or null when it is shut. */
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    name: string;
    revisions: number;
    acceptedAt: Date | string | null;
  } | null>(null);

  const deleteProposalMutation = useMutation({
    mutationFn: async (proposalId: string) =>
      apiRequest(`/api/proposals/${proposalId}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/proposals"] });
      toast({ title: "Proposal deleted", description: "It and its revisions are gone." });
    },
    onError: () => {
      toast({
        variant: "destructive",
        title: "Could not delete that proposal",
        description: "Nothing was removed. Try again, or archive it instead.",
      });
    },
  });

  // Approve, decline, archive, reopen: the same steps the proposal's own menu offers.
  const closeout = useProposalCloseout();

  const { data: proposals = [], isLoading: proposalsLoading } = useQuery<Proposal[]>({
    queryKey: ["/api/proposals"],
  });

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  const { data: proposalStatusesData } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/proposal.status"],
  });

  const proposalStatuses = useMemo(() => {
    return proposalStatusesData?.options || [];
  }, [proposalStatusesData]);

  /**
   * Revisions of one proposal are one thing, not several.
   *
   * Every revision carries parentProposalId pointing at the original, so a
   * family is keyed by `parentProposalId ?? id`. The row you see is the family's
   * CURRENT revision — the highest version that hasn't been superseded — and the
   * older ones collapse underneath it. Listing them flat showed the same job
   * three times, identical but for a version chip, and buried the live one
   * among its own history.
   */
  const familyKey = (p: Proposal) => p.parentProposalId ?? p.id;

  const families = useMemo(() => {
    const byFamily = new Map<string, Proposal[]>();
    for (const p of proposals) {
      const key = familyKey(p);
      const list = byFamily.get(key);
      if (list) list.push(p);
      else byFamily.set(key, [p]);
    }

    return Array.from(byFamily.values()).map((members) => {
      const newestFirst = [...members].sort((a, b) => (b.version ?? 1) - (a.version ?? 1));
      // The live one leads. Every revision superseded means the family is
      // finished with; show its newest rather than nothing.
      const current = newestFirst.find((p) => p.status !== "superseded") ?? newestFirst[0];
      return {
        current,
        history: newestFirst.filter((p) => p.id !== current.id),
        members,
      };
    });
  }, [proposals]);

  /** Does this family belong on the given tab? Judged on its current revision. */
  const onTab = (current: Proposal, tab: typeof activeTab) => {
    if (tab === "archived") return current.isArchived;
    const decided = isDecided(current.status);
    return tab === "completed" ? !current.isArchived && decided : !current.isArchived && !decided;
  };

  const filteredFamilies = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    const matched = families.filter(({ current, members }) => {
      /* The tab decides, on a project page too.
         It used to be bypassed in project context, so archiving a proposal
         there moved it to a tab that was not rendered and left it sitting in
         the same list — the one thing archiving is for, undone. */
      const matchesTab = onTab(current, activeTab);
      // Search spans the whole family: an old revision's name or notes should
      // still surface the job, rather than appearing to have vanished.
      const matchesSearch = !term || members.some((m) =>
        (m.name || "").toLowerCase().includes(term) ||
        (m.notes || "").toLowerCase().includes(term) ||
        (m.proposalNumber || "").toLowerCase().includes(term),
      );
      const matchesProject = selectedProject === "All" || current.projectId === selectedProject;
      // A status filter looks inside the family too. It goes by what the badge
      // says, so "Expired" finds a lapsed quote the nightly sweep hasn't reached.
      const matchesStatus = selectedStatus === "All" || members.some((m) => displayStatus(m) === selectedStatus);
      return matchesTab && matchesSearch && matchesProject && matchesStatus;
    });

    return matched;
  }, [families, searchTerm, selectedProject, selectedStatus, activeTab]);

  /** Rows handed to the table: one per family, history hanging off it. */
  const filteredProposals = useMemo(
    () => filteredFamilies.map((f) => f.current),
    [filteredFamilies],
  );

  const historyByProposalId = useMemo(() => {
    const map = new Map<string, Proposal[]>();
    for (const f of filteredFamilies) map.set(f.current.id, f.history);
    return map;
  }, [filteredFamilies]);


  // proposals.totalAmount is CENTS. This used to hand the raw column to a
  // dollars formatter, which was invisible only because the column was always
  // 0 — now that send computes real totals it would overstate every figure by
  // 100x. formatCents is the canonical AUD formatter and takes cents.
  const formatCurrency = (cents: number) => formatCents(Number(cents ?? 0));

  const handleRowClick = (proposalId: string) => {
    if (isProjectContext) {
      setLocation(`/projects/${params.projectId}/proposals/${proposalId}`);
    } else {
      setLocation(`/proposals/${proposalId}`);
    }
  };

  const proposalColumns = useMemo<ColumnDef<Proposal, unknown>[]>(() => {
    const cols: ColumnDef<Proposal, unknown>[] = [
      {
        id: "proposalNumber",
        header: "Proposal #",
        // PROP-2026-0026 and PR26-027 are one sequence, not two alphabets.
        accessorFn: (p) => proposalNumberSortKey(p.proposalNumber),
        cell: ({ row }) => (
          <NumberText className="text-xs text-muted-foreground" data-testid={`text-proposal-number-${row.original.id}`}>
            {row.original.proposalNumber || "—"}
          </NumberText>
        ),
        size: 140,
        meta: { defaultWidth: 140, minWidth: 136, headerLabel: "Proposal #" } satisfies DataTableColumnMeta,
      },
      {
        id: "name",
        header: "Name",
        accessorFn: (p) => p.name || "",
        cell: ({ row }) => {
          const proposal = row.original;
          const project = projects.find(p => p.id === proposal.projectId);
          return (
            <div className="flex items-center gap-2 min-w-0">
              {project && (
                <ProjectIcon
                  icon={project.icon}
                  color={project.color}
                  className="w-4 h-4 shrink-0"
                />
              )}
              <span className="text-xs font-medium truncate" data-testid={`text-proposal-title-${proposal.id}`}>
                {proposal.name}
              </span>
            </div>
          );
        },
        size: 240,
        meta: { defaultWidth: 240, headerLabel: "Name" } satisfies DataTableColumnMeta,
      },
    ];

    if (!isProjectContext) {
      cols.push({
        id: "project",
        header: "Project",
        accessorFn: (p) => projects.find(pr => pr.id === p.projectId)?.name || (p as Proposal & { projectName?: string }).projectName || "",
        cell: ({ row }) => {
          const project = projects.find(p => p.id === row.original.projectId);
          if (!project) return <span className="text-xs text-muted-foreground">—</span>;
          return (
            <span className="text-xs text-muted-foreground truncate">{project.name}</span>
          );
        },
        size: 160,
        meta: { defaultWidth: 160, headerLabel: "Project" } satisfies DataTableColumnMeta,
      });
    }

    // Always a column, not only once something has been revised.
    //
    // It used to appear the moment any proposal in the filtered list had a
    // revision and vanish again when the filter changed, so the one question it
    // answers — which revision is this, and has it moved on — could only be
    // asked when the answer was already obvious from the list. A column that
    // comes and goes is also a column nobody learns to look for.
    //
    // A revised row says how many there have been, because "Rev C" alone does
    // not tell you whether C is the end of it.
    cols.push({
      id: "version",
      header: "Rev",
      accessorFn: (p) => p.version ?? 1,
      cell: ({ row }) => {
        const v = row.original.version ?? 1;
        const siblings = historyByProposalId.get(row.original.id)?.length ?? 0;
        const revised = v > 1 || siblings > 0;
        return (
          <Badge
            variant="outline"
            className={`text-xs ${revised ? "" : "text-muted-foreground"}`}
            title={
              revised
                ? `Revision ${revisionLabel(v).replace(/^Rev\s*/, "")} — ${siblings + 1} in total`
                : "The original — not revised"
            }
            data-testid={`badge-version-${row.original.id}`}
          >
            {revisionLabel(v)}
          </Badge>
        );
      },
      size: 72,
      meta: { defaultWidth: 72, headerLabel: "Revision" } satisfies DataTableColumnMeta,
    });

    cols.push(
      {
        id: "notes",
        header: "Notes",
        accessorFn: (p) => p.notes || "",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground truncate">
            {row.original.notes || "—"}
          </span>
        ),
        size: 200,
        meta: { defaultWidth: 200, headerLabel: "Notes", defaultHidden: true } satisfies DataTableColumnMeta,
      },
      {
        id: "expiryDate",
        header: "Valid Until",
        accessorFn: (p) => meaningfulDate(p.expiryDate)?.getTime() ?? 0,
        cell: ({ row }) => (
          // AU, with the year. A lapsed date reads amber — the quote can no
          // longer be accepted — and the 1970 placeholder reads as no date.
          <span
            className={displayStatus(row.original) === "expired" ? "text-xs font-medium text-[#B7791F]" : "text-xs text-muted-foreground"}
            data-testid={`text-proposal-valid-until-${row.original.id}`}
          >
            {formatProposalExpiry(row.original.expiryDate)}
          </span>
        ),
        size: 132,
        meta: { defaultWidth: 132, headerLabel: "Valid Until" } satisfies DataTableColumnMeta,
      },
      {
        id: "sentDate",
        header: "Sent",
        accessorFn: (p) => meaningfulDate(p.sentDate)?.getTime() ?? 0,
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {formatProposalDate(row.original.sentDate)}
          </span>
        ),
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Sent" } satisfies DataTableColumnMeta,
      },
      {
        id: "acceptedDate",
        header: "Approved",
        accessorFn: (p) => meaningfulDate(p.acceptedDate)?.getTime() ?? 0,
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {formatProposalDate(row.original.acceptedDate)}
          </span>
        ),
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Approved", defaultHidden: true } satisfies DataTableColumnMeta,
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (p) => shownProposalStatus(p),
        enableSorting: false,
        // Read-only. Status moves from the row's ⋯ menu.
        cell: ({ row }) => {
          const proposal = row.original;
          // A Sent/Ready proposal past its valid-until shows Expired even
          // before the nightly sweep writes it; decided ones never do. A filed
          // one says Archived, or Declined / Approved when that is how it ended.
          const shown = shownProposalStatus(proposal);
          const statusOption = proposalStatuses.find((s) => s.key === shown);
          return (
            <ProposalStatusChip
              status={shown}
              configuredLabel={statusOption?.name}
              configuredColor={statusOption?.color}
              data-testid={`badge-proposal-status-${proposal.id}`}
            />          );
        },
        size: 140,
        meta: { defaultWidth: 140, headerLabel: "Status" } satisfies DataTableColumnMeta,
      },
      {
        id: "viewCount",
        header: "Seen",
        accessorFn: (p) => p.viewCount ?? 0,
        enableSorting: false,
        cell: ({ row }) => {
          const proposal = row.original;
          const count = proposal.viewCount ?? 0;
          const lastViewed = proposal.lastViewedAt;
          const device = proposal.viewerDevice;
          const tooltipText = formatViewedTooltip(count, lastViewed, device);
          if (count === 0) {
            return (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    className="inline-flex items-center text-muted-foreground/40"
                    data-testid={`icon-unviewed-${proposal.id}`}
                  >
                    <Eye className="w-4 h-4" strokeWidth={1.25} />
                  </span>
                </TooltipTrigger>
                <TooltipContent>{tooltipText}</TooltipContent>
              </Tooltip>
            );
          }
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                  data-testid={`text-view-count-${proposal.id}`}
                >
                  <Eye className="w-4 h-4 text-foreground fill-current" />
                  <span>{count}</span>
                </span>
              </TooltipTrigger>
              <TooltipContent>{tooltipText}</TooltipContent>
            </Tooltip>
          );
        },
        size: 100,
        meta: { defaultWidth: 100, headerLabel: "Seen" } satisfies DataTableColumnMeta,
      },
      {
        id: "totalAmount",
        header: "Total",
        accessorFn: (p) => p.totalAmount,
        cell: ({ row }) => {
          // proposals.totalAmount is only computed when the proposal is sent
          // (recomputeProposalTotals, from the linked estimate), so a draft —
          // or anything with no estimate linked — still carries the 0 it was
          // created with. Printing "$0.00" states a price of nothing, which is
          // never true and reads as the column being broken. Say there is no
          // figure yet instead, and why.
          const cents = Number(row.original.totalAmount ?? 0);
          if (!cents) {
            return (
              <span
                className="text-xs text-muted-foreground"
                title={
                  row.original.estimateId
                    ? "Priced when the proposal is sent"
                    : "No estimate linked, so there is nothing to price it from"
                }
                data-testid={`text-proposal-amount-${row.original.id}`}
              >
                —
              </span>
            );
          }
          return (
            <span className="text-xs font-semibold tabular-nums" data-testid={`text-proposal-amount-${row.original.id}`}>
              {formatCurrency(cents)}
            </span>
          );
        },
        size: 120,
        meta: { defaultWidth: 120, align: "right", headerLabel: "Total" } satisfies DataTableColumnMeta,
      }
    );

    return cols;
  }, [projects, proposalStatuses, isProjectContext, filteredProposals, historyByProposalId]);

  const tableColumns = useMemo(() => fromColumnDefs(proposalColumns, { primary: "name" }).map((c) =>
    c.id === "status" || c.id === "project" ? { ...c, groupedBy: c.id } : c,
  ), [proposalColumns]);

  const statusName = (k: string) =>
    k ? proposalStatusLabel(k, proposalStatuses.find((s) => s.key === k)?.name) : "No status";

  const tableGroups = useMemo<MoradaGroupOption<Proposal>[]>(() => [
    {
      id: "status", label: "Status", key: (p) => shownProposalStatus(p),
      groupLabel: statusName,
      tone: (k) => proposalStatuses.find((s) => s.key === k)?.color || undefined,
      allKeys: () => proposalStatuses.map((s) => s.key),
    },
    ...(isProjectContext ? [] : [{
      id: "project", label: "Project", key: (p: Proposal) => p.projectId || "",
      groupLabel: (k: string) => projects.find((pr) => pr.id === k)?.name || "No project",
      tone: (k: string) => projects.find((pr) => pr.id === k)?.color || undefined,
    }]),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [proposalStatuses, projects, isProjectContext]);

  const tableSorts = useMemo<MoradaSortOption<Proposal>[]>(() => {
    const time = (d: unknown) => (d ? new Date(d as string).getTime() || 0 : 0);
    // Where each status sits in the company's own status list.
    const rank = (k: string) => { const i = proposalStatuses.findIndex((s) => s.key === k); return i < 0 ? 999 : i; };
    return [
      { id: "newest", label: "Newest first", compare: (a, b) => time(b.createdAt) - time(a.createdAt) },
      { id: "status", label: "Status", compare: (a, b) => rank(a.status) - rank(b.status) || time(b.createdAt) - time(a.createdAt) },
      { id: "name", label: "Name (A–Z)", columnId: "name", compare: (a, b) => (a.name || "").localeCompare(b.name || "") },
      { id: "total", label: "Total (largest first)", columnId: "totalAmount", descending: true, compare: (a, b) => Number(b.totalAmount ?? 0) - Number(a.totalAmount ?? 0) },
      {
        id: "expiry", label: "Valid until (soonest first)", columnId: "expiryDate",
        compare: (a, b) => { const x = time(a.expiryDate); const y = time(b.expiryDate); return !x || !y ? (x ? -1 : y ? 1 : 0) : x - y; },
      },
    ];
  }, [proposalStatuses]);

  const tableState = useMoradaTableState({
    storageKey: "proposals",
    viewKey: activeTab,
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "newest",
    // Saved widths / order / hidden columns from the old table carry across.
    legacyScope: "proposals-v2",
  });

  // Several at once. Each proposal is offered only what it can take, so a mixed
  // selection closes out the ones that apply and leaves the rest alone.
  const which = (rows: Proposal[], can: "markDeclined" | "archive" | "unarchive") => rows.filter((p) => proposalActions(p)[can]);
  const nothing = (what: string) => toast({ title: `None of these can be ${what}` });
  const bulkActions: MoradaBulkAction<Proposal>[] = activeTab === "archived"
    ? [{
        id: "unarchive", label: "Unarchive", icon: ArchiveRestore,
        run: (rows) => { const it = which(rows, "unarchive"); it.length ? closeout.unarchive(it) : nothing("unarchived"); },
      }]
    : [
        {
          id: "decline", label: "Mark as declined…", icon: XCircle,
          run: (rows) => { const it = which(rows, "markDeclined"); it.length ? closeout.decline(it) : nothing("marked as declined"); },
        },
        {
          id: "archive", label: "Archive", icon: Archive,
          run: (rows) => { const it = which(rows, "archive"); it.length ? closeout.archive(it) : nothing("archived"); },
        },
      ];

  // A revision underneath is history: open it, nothing else. Everything else
  // acts on the proposal as it stands, so it lives on the current revision only.
  const proposalMenu = (proposal: Proposal) => {
    const isCurrent = historyByProposalId.has(proposal.id);
    const actions = proposalActions(proposal);
    return (
      <>
        <DropdownMenuItem onSelect={() => handleRowClick(proposal.id)} className="gap-2" data-testid={`menu-item-open-${proposal.id}`}>
          <FileText className="w-4 h-4" />
          Open
        </DropdownMenuItem>
        {isCurrent && (
          <>
            <DropdownMenuSeparator />
            <ProposalStatusMenuItems
              proposal={proposal}
              actions={actions}
              closeout={closeout}
              suffix={`-${proposal.id}`}
            />
          </>
        )}
        {/* Drafts only. Anything that has been sent or locked is archived instead. */}
        {isCurrent && actions.remove && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                const family = historyByProposalId.get(proposal.id);
                setPendingDelete({
                  id: proposal.id,
                  name: proposal.name || "this proposal",
                  revisions: (family?.length ?? 0) + 1,
                  acceptedAt: proposal.status === "accepted" ? (proposal.updatedAt ?? null) : null,
                });
              }}
              className="gap-2 text-destructive focus:text-destructive"
              data-testid={`menu-item-delete-${proposal.id}`}
            >
              <Trash2 className="w-4 h-4" />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </>
    );
  };

  // On a project's page the project isn't a filter: it's where you are.
  const narrowed = !!searchTerm || (!isProjectContext && selectedProject !== "All") || selectedStatus !== "All";
  const proposalSelects = [
    {
      key: "project",
      label: "Project",
      hidden: isProjectContext,
      value: selectedProject,
      defaultValue: "All",
      onChange: setSelectedProject,
      options: [{ value: "All", label: "All projects" }, ...projects.map((p) => ({ value: p.id, label: p.name }))],
    },
    {
      key: "status",
      label: "Status",
      value: selectedStatus,
      defaultValue: "All",
      onChange: setSelectedStatus,
      options: [{ value: "All", label: "All statuses" }, ...proposalStatusChoices(proposalStatuses)],
    },
  ];

  /* Counted over the same project scope the list shows. It used to count every
     family in the company, so a project page with 2 live proposals said
     "Active 31". Search and the status filter are left out on purpose: the
     count says how many are on the tab, not how many match what was typed. */
  const familiesOnTab = (tab: typeof activeTab) =>
    families.filter(
      (f) => onTab(f.current, tab) && (selectedProject === "All" || f.current.projectId === selectedProject),
    ).length;

  return (
    <div className="mdt-scope flex flex-col h-full min-h-0 bg-card">
      {!embedded && (
        <MoradaPageHeader
          crumbs={[
            params.projectId
              ? { label: projects.find((p) => p.id === params.projectId)?.name ?? "Project", href: `/projects/${params.projectId}` }
              : { label: "All projects" },
          ]}
          title="Proposals"
          count={filteredProposals.length}
          subtitle="What you've priced for clients. Earlier revisions sit under the current one."
        />
      )}

      <MoradaTableToolbar
        state={tableState}
        columns={tableColumns}
        groups={tableGroups}
        sorts={tableSorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder="Search proposals"
        testIdPrefix="proposals"
        left={
          <MoradaViewTabs
            tabs={([
              { id: "active", label: "Active" },
              { id: "completed", label: "Completed" },
              { id: "archived", label: "Archived" },
            ] as const).map((t) => ({ ...t, count: t.id === "active" ? familiesOnTab("active") || undefined : undefined }))}
            active={activeTab}
            onChange={(id) => setActiveTab(id as typeof activeTab)}
          />
        }
        filters={<DataTableFilterBar selects={proposalSelects} />}
        actions={
          <ToolbarPrimaryButton icon={Plus} onClick={handleNewProposal} data-testid="button-new-proposal">New proposal</ToolbarPrimaryButton>
        }
      />

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
        {proposalsLoading ? (
          <div className="flex items-center justify-center h-64 text-sm text-muted-foreground">Loading proposals...</div>
        ) : (
          <MoradaDataTable
            rows={filteredProposals}
            rowKey={(p) => p.id}
            columns={tableColumns}
            state={tableState}
            groups={tableGroups}
            sorts={tableSorts}
            testId="proposals-table"
            onRowClick={(p) => handleRowClick(p.id)}
            // Earlier revisions open under their current one.
            subRows={(p) => historyByProposalId.get(p.id)}
            rowMuted={(p) => !historyByProposalId.has(p.id)}
            rowMenu={proposalMenu}
            bulkActions={bulkActions}
            mobileCard={{
              icon: (p) => {
                const project = projects.find((pr) => pr.id === p.projectId);
                return project ? <ProjectIcon icon={project.icon} color={project.color} className="w-4 h-4" /> : <FileText className="w-4 h-4 text-muted-foreground" />;
              },
              title: (p) => <span className="line-clamp-2 break-words">{p.proposalNumber && <><NumberText>{p.proposalNumber}</NumberText> · </>}{p.name}</span>,
              meta: (p) => (
                <span className="truncate">
                  {[statusName(shownProposalStatus(p)), revisionLabel(p.version ?? 1), isProjectContext ? null : projects.find((pr) => pr.id === p.projectId)?.name].filter(Boolean).join(" · ")}
                </span>
              ),
              trailing: (p) => (
                // The card itself opens the proposal; the menu must not.
                <span className="flex flex-shrink-0 items-start gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  {Number(p.totalAmount ?? 0) !== 0 && (
                    <span className="text-[13px] font-medium tabular-nums">{formatCurrency(Number(p.totalAmount))}</span>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={`Actions for ${p.name}`}
                        className="-my-1.5 flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground active:bg-black/5"
                        data-testid={`button-card-menu-${p.id}`}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">{proposalMenu(p)}</DropdownMenuContent>
                  </DropdownMenu>
                </span>
              ),
            }}
            emptyState={
              <EmptyState
                variant="inline"
                icon={FileText}
                title={narrowed || activeTab === "active" ? "No proposals found" : `No ${activeTab} proposals yet`}
                description={narrowed ? "Try adjusting your filters" : activeTab === "active" ? "Create your first proposal to get started" : undefined}
                action={!narrowed && activeTab === "active" ? {
                  label: "Create Proposal",
                  onClick: handleNewProposal,
                  icon: Plus,
                } : undefined}
                className="py-8"
              />
            }
          />
        )}
      </div>

      {closeout.dialogs}

      {/* Says exactly what goes. A proposal with revisions is one document, and
          the server deletes the family, so the count belongs in the question —
          "delete Rev C" reading as "delete all three" is not something to find
          out afterwards. */}
      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(open) => { if (!open) setPendingDelete(null); }}
        title={`Delete "${pendingDelete?.name ?? ""}"?`}
        destructive
        confirmLabel="Delete"
        description={
          <span className="space-y-2 block">
            <span className="block">
              {pendingDelete && pendingDelete.revisions > 1
                ? `All ${pendingDelete.revisions} revisions go, with their sections, allowances, payment milestones and any record of the client viewing or signing them.`
                : "Its sections, allowances, payment milestones and any record of the client viewing or signing it go with it."}
              {" "}This cannot be undone.
            </span>
            {pendingDelete?.acceptedAt && (
              <span className="block font-medium text-foreground">
                This proposal was approved by the client. Deleting it destroys the signed
                record — archiving keeps it and takes it out of the list.
              </span>
            )}
          </span>
        }
        onConfirm={() => {
          if (pendingDelete) deleteProposalMutation.mutate(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
