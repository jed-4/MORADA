import { NumberText } from "@/components/documents/DocumentNumber";
import { createContext, useContext, useState, useMemo, useEffect, useRef } from "react";
import { useScrollFade } from "@/hooks/use-scroll-fade";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { usePageTitle } from "@/hooks/usePageTitle";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { 
  Plus,
  Lock,
  Search,
  DollarSign,
  LayoutList,
  Columns3,
  MoreHorizontal,
  Archive,
  ArrowLeft,
  Filter,
  GripVertical,
  ChevronRight,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/morada-data-table";
import {
  MoradaDataTable, MoradaTableToolbar, fromColumnDefs, useMoradaTableState,
  type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  DndContext,
  DragOverlay,
  useSensor,
  useSensors,
  PointerSensor,
  KeyboardSensor,
  closestCorners,
  DragStartEvent,
  DragEndEvent,
  DragOverEvent,
  useDroppable,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { type Estimate, type EstimateSummary, type Project, type FieldCategoryWithOptions, type FieldOption } from "@shared/schema";
import { ESTIMATE_STATUS_DOT_CLASS, EstimateStatusPill } from "@/components/estimates/EstimateStatusPill";
import { applyEstimateUpdate } from "@/lib/estimateCache";
import { getRevLabel } from "@/lib/estimateRevisions";

/**
 * Every listed estimate's totals, read once by EstimatesView. A cell or card
 * takes its own from here — asking for each one separately cost a request per
 * estimate, each loading all of that estimate's lines.
 */
const NO_SUMMARIES: Record<string, EstimateSummary> = {};
const EstimateSummariesContext = createContext(NO_SUMMARIES);

/** Single status-badge renderer shared by the list view and the kanban cards. */
function renderEstimateStatusBadge(estimate: Estimate, statuses: FieldOption[]) {
  // The one pill (revamp §1.2) — shared labels for the standard statuses,
  // Field Settings for any a company added. Lock is the padlock's job, not the pill's.
  return <EstimateStatusPill status={estimate.status} options={statuses} />;
}
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { ProjectIcon } from "@/components/ProjectIcon";
import { logActivity } from "@/lib/activityLogger";
import { EmptyState } from "@/components/EmptyState";
import { PageTabs, ToolbarIconButton, ToolbarPrimaryButton } from "@/components/layout/PageToolbar";
import { dollarsToCents, formatCents } from "@shared/money";
import { formatAuDate, formatAuDateTime, formatUpdated } from "@shared/estimateDates";
import { ESTIMATE_STATUSES, canonicalEstimateStatus, estimateLifecycle, getEstimateStatus, resolveEstimateStatusKey } from "@shared/estimateStatus";
import { builtinStatusLabel } from "@shared/estimateStatusList";
import {
  ALL_ESTIMATES_VIEW_PREF_KEY,
  ESTIMATE_LIST_TABS,
  LIFECYCLE_GROUPS,
  STATUS_FILTER_OPTIONS,
  compareByTotal,
  formatChangeCents,
  initialListView,
  isLockedEstimate,
  lifecycleGroup,
  matchesTab,
  revLetter,
  revisionRows,
  sumTotalsCents,
  tabCounts,
  archivedInline,
  archivedOpenPrefKey,
  archivedSectionOpen,
  splitArchived,
  type EstimateListTab,
} from "@/components/estimates/estimateListModel";
import { FileText, Link2 } from "lucide-react";
import { Link } from "wouter";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { TableSkeleton } from "@/components/estimates/TableSkeleton";
import { StatusFilter, StatusFilterChip, useStatusFilterPref } from "@/components/estimates/StatusFilter";
import { STATUS_FILTER_PREF_KEYS, isStatusFiltered, isStatusShown, type StatusFilterOption } from "@/components/estimates/statusFilterModel";

export interface EstimatesViewProps {
  /** Scope to one project. Omitted = the cross-project "All Projects" view. */
  projectId?: string;
  /** Rendered inside the project shell, which supplies its own chrome. */
  embedded?: boolean;
}

type ViewMode = 'list' | 'kanban';
/** Where a "back" from an estimate opened on this page should land. */
const ALL_ESTIMATES_PATH = "/estimates";
/** Estimates in this status are held back from the normal views. */
const ARCHIVED_STATUS = "archived";
type CardWidth = 'compact' | 'comfortable' | 'spacious';
/**
 * The remembered view, per scope.
 *
 * One key used to serve both pages, so choosing the board on "all estimates"
 * flipped every project's own list to the board as well, and back again. They
 * are different jobs: a project has a handful of estimates and wants a list,
 * while the cross-project page is where a board earns its keep.
 *
 * The legacy single key is still read when a scoped one is missing, so a view
 * someone already chose carries over instead of being reset to the default.
 */
const LEGACY_VIEW_KEY = "estimates-view";
const viewKeyFor = (scoped: boolean) => `estimates-view:${scoped ? "project" : "all"}`;
const defaultViewFor = (_scoped: boolean): ViewMode => "list";
const CARD_WIDTH_KEY = "estimates-card-width";

export default function EstimatesView({ projectId, embedded }: EstimatesViewProps = {}) {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { user } = useAuth();
  const scoped = !!projectId;
  // Sets document.title; the visible page name comes from the breadcrumb.
  usePageTitle({ pageName: "Estimates" });

  /** Where this view lives, so an opened estimate knows where "back" returns to. */
  const selfPath = scoped ? `/projects/${projectId}/estimates` : ALL_ESTIMATES_PATH;

  const tableStorageKey = scoped ? "project-estimates" : "estimates";

  // The old table had no picker, so any visibility it once saved is stale —
  // drop it so it isn't imported as hidden columns. Runs during render, before
  // the table state reads its keys. Properties can hide columns again now.
  useMemo(() => {
    try {
      window.localStorage.removeItem(`buildpro_table_hidden_${tableStorageKey}`);
    } catch {
      /* noop — private browsing / storage disabled */
    }
  }, [tableStorageKey]);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedProject, setSelectedProject] = useState("All");
  // Round 5 §28: a checklist of statuses, every one ticked to start; the
  // unticked ones are remembered per person, per page.
  const [statusHidden, setStatusHidden] = useStatusFilterPref(
    scoped ? STATUS_FILTER_PREF_KEYS.projectEstimates : STATUS_FILTER_PREF_KEYS.allEstimates,
  );
  // Archived section (r7): closed until you open it; remembered per person,
  // per scope (project lists share one key, All Estimates another). Opening
  // it saves only this view preference — nothing about the estimates.
  const archivedPrefKey = archivedOpenPrefKey(scoped);
  const { data: archivedPref } = useQuery<{ preferences?: { open?: boolean } } | null>({
    queryKey: ["/api/user-view-preferences", archivedPrefKey],
    staleTime: Infinity,
  });
  const archivedPrefOpen = !!archivedPref?.preferences?.open;
  const saveArchivedOpen = useMutation({
    mutationFn: (open: boolean) =>
      apiRequest("/api/user-view-preferences", "POST", { viewKey: archivedPrefKey, preferences: { open } }),
  });
  const toggleArchivedOpen = () => {
    const next = !archivedPrefOpen;
    queryClient.setQueryData(["/api/user-view-preferences", archivedPrefKey], { preferences: { open: next } });
    saveArchivedOpen.mutate(next);
  };
  // Remembers the last view between visits — coming back to this page should
  // land you where you left off, not reset to the list every time.
  // Round 3 §13: a project's estimates always open as the list (a switch lasts
  // the visit). All Estimates opens as you left it — saved per person on the
  // server, with this browser's copy as the fallback.
  const readLocalView = (): string | null => {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(viewKeyFor(false)) ?? window.localStorage.getItem(LEGACY_VIEW_KEY);
    } catch {
      return null; /* private browsing / storage disabled */
    }
  };
  const { data: viewPref, isFetched: viewPrefFetched } = useQuery<{ preferences?: { view?: string } } | null>({
    queryKey: ["/api/user-view-preferences", ALL_ESTIMATES_VIEW_PREF_KEY],
    enabled: !scoped,
    staleTime: Infinity,
  });
  const [currentView, setCurrentViewState] = useState<ViewMode>(() => initialListView(scoped, undefined, scoped ? null : readLocalView()));
  const viewChosen = useRef(false);
  useEffect(() => {
    // The server copy wins once it arrives, unless you've already switched.
    if (scoped || !viewPrefFetched || viewChosen.current) return;
    setCurrentViewState(initialListView(false, viewPref?.preferences?.view, readLocalView()));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, viewPrefFetched, viewPref]);
  const saveViewPref = useMutation({
    mutationFn: (view: ViewMode) =>
      apiRequest("/api/user-view-preferences", "POST", { viewKey: ALL_ESTIMATES_VIEW_PREF_KEY, preferences: { view } }),
    onSuccess: (_d, view) => queryClient.setQueryData(["/api/user-view-preferences", ALL_ESTIMATES_VIEW_PREF_KEY], { preferences: { view } }),
  });
  const setCurrentView = (view: ViewMode) => {
    viewChosen.current = true;
    setCurrentViewState(view);
    if (scoped) return; // session only on a project page
    try {
      window.localStorage.setItem(viewKeyFor(false), view);
    } catch {
      /* noop — private browsing / storage disabled */
    }
    saveViewPref.mutate(view);
  };
  // The archive is a separate destination rather than a filter: archived
  // estimates stay out of the normal list and board entirely, and are reached
  // from the overflow menu.
  // Tabs (revamp §1.8): All · Active · Contracted · Archived. Archived used to
  // be a separate destination behind the ⋯ menu; it is a tab now.
  const [tab, setTab] = useState<EstimateListTab>("all");
  const showArchived = tab === "archived";
  const setShowArchived = (v: boolean) => setTab(v ? "archived" : "all");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hoveredColumnId, setHoveredColumnId] = useState<string | null>(null);
  // Persisted alongside the view — the card density you chose should survive
  // leaving the page, same as the view itself.
  const [cardWidth, setCardWidth] = useState<CardWidth>(() => {
    if (typeof window === "undefined") return 'comfortable';
    const saved = window.localStorage.getItem(CARD_WIDTH_KEY);
    return saved === 'compact' || saved === 'spacious' ? saved : 'comfortable';
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(CARD_WIDTH_KEY, cardWidth);
    } catch {
      /* noop — private browsing / storage disabled */
    }
  }, [cardWidth]);

  const handleNewEstimate = () => {
    setLocation(scoped ? `/projects/${projectId}/estimates/new` : '/estimates/new');
  };


  // Fetch estimates — every project, or just this one.
  const { data: estimates = [], isLoading: estimatesLoading } = useQuery<Estimate[]>({
    queryKey: projectId ? ["/api/estimates", projectId] : ["/api/estimates"],
    queryFn: async () => {
      const response = await fetch(
        projectId ? `/api/estimates?projectId=${projectId}` : `/api/estimates`,
        { credentials: "include" },
      );
      if (!response.ok) {
        throw new Error(`${response.status}: ${response.statusText}`);
      }
      return response.json();
    },
  });

  // Under "/api/estimates", so whatever refreshes the list refreshes these.
  const { data: summaries = NO_SUMMARIES } = useQuery<Record<string, EstimateSummary>>({
    queryKey: ["/api/estimates", "summaries", projectId ?? "all"],
    queryFn: async () => {
      const response = await fetch(
        projectId ? `/api/estimates/summaries?projectId=${projectId}` : `/api/estimates/summaries`,
        { credentials: "include" },
      );
      if (!response.ok) {
        throw new Error(`${response.status}: ${response.statusText}`);
      }
      return response.json();
    },
    staleTime: 0,
  });

  // Include archived projects: an estimate outlives its project being
  // archived, and must still show which project it belongs to.
  const { data: projects = [], isFetched: projectsFetched } = useQuery<Project[]>({
    queryKey: ["/api/projects", { includeArchived: true }],
    queryFn: async () => {
      const response = await fetch("/api/projects?includeArchived=1", {
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error(`${response.status}: ${response.statusText}`);
      }
      return response.json();
    },
  });

  const currentProject = useMemo(
    () => projects.find((p) => p.id === projectId),
    [projects, projectId],
  );

  // Fetch estimate status options from field settings
  const { data: estimateStatusesData } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/estimate.status"],
  });

  const estimateStatuses = useMemo(() => {
    return estimateStatusesData?.options || [];
  }, [estimateStatusesData]);
  // Round 5 §15: one status answer for chip, board column, filter and group —
  // a legacy "locked" the company calls "Sent" is Sent everywhere.
  const statusKeyOf = (status: string | null | undefined) => resolveEstimateStatusKey(status, estimateStatuses);
  const boardFade = useScrollFade<HTMLDivElement>(32);

  // Drag and drop sensors - require 8px movement before drag starts to prevent accidental drags on click
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Mutation to update estimate status
  const updateEstimateStatusMutation = useMutation({
    mutationFn: async ({ estimateId, status }: { estimateId: string; status: string }) => {
      return await apiRequest(`/api/estimates/${estimateId}`, 'PATCH', { status });
    },
    onSuccess: async (updatedEstimate: any, variables) => {
      if (updatedEstimate?.id) applyEstimateUpdate(queryClient, updatedEstimate);
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      toast({
        title: "Status Updated",
        description: "Estimate status has been updated successfully.",
      });

      const estimate = estimates.find(e => e.id === variables.estimateId);
      if (estimate) {
        const statusOption = estimateStatuses.find(s => s.key === variables.status);
        const statusName = statusOption?.name || variables.status;
        
        let action: "approved" | "rejected" | "updated" = "updated";
        let description = `updated estimate status to '${statusName}' for estimate '${estimate.name}'`;

        if (variables.status === "approved") {
          action = "approved";
          description = `approved estimate '${estimate.name}'`;
        } else if (variables.status === "rejected") {
          action = "rejected";
          description = `rejected estimate '${estimate.name}'`;
        }

        if (user?.id) {
          logActivity({
            projectId: estimate.projectId,
            userId: user.id,
            activityType: "estimate",
            action,
            description,
            entityId: estimate.id,
            entityName: estimate.name,
            metadata: {
              oldStatus: estimate.status,
              newStatus: variables.status
            }
          });
        }
      }
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update estimate status.",
        variant: "destructive",
      });
    },
  });

  // Lifecycle transitions must go through the dedicated endpoints (never a raw
  // status PATCH) so selection, canonical contract-price stamping and the
  // lock/freeze guards always run. Approve = promote to the live, editable
  // selected estimate. Revert = step back (unlock + clear selection).
  const approveMutation = useMutation({
    mutationFn: async (estimateId: string) =>
      await apiRequest(`/api/estimates/${estimateId}/approve`, "POST"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({
        title: "Estimate approved",
        description: "It's now the project's selected estimate — still editable.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Couldn't approve",
        description: error?.message || "Failed to approve estimate.",
        variant: "destructive",
      });
    },
  });

  const revertMutation = useMutation({
    mutationFn: async ({ estimateId, target }: { estimateId: string; target: "approved" | "draft" }) =>
      await apiRequest(`/api/estimates/${estimateId}/revert`, "POST", { target }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({
        title: variables.target === "approved" ? "Reverted to approved" : "Reverted to draft",
        description: variables.target === "approved"
          ? "The estimate is unlocked and editable again."
          : "The estimate is back in draft.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Couldn't revert",
        description: error?.message || "Failed to revert estimate.",
        variant: "destructive",
      });
    },
  });

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as string);
    setHoveredColumnId(null);
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { over } = event;
    setHoveredColumnId(over ? (over.data.current?.sortable?.containerId || String(over.id)) : null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    setHoveredColumnId(null);

    if (!over) return;

    const estimateId = active.id as string;
    
    // Determine the target status key
    let newStatus: string;
    
    if (over.data.current?.sortable) {
      // Dropped on a card - get the container (column) ID
      newStatus = over.data.current.sortable.containerId as string;
    } else {
      // Dropped on empty column space - over.id is the status key
      newStatus = over.id as string;
    }

    // Validate that newStatus is a valid estimate status key
    const validStatusKeys = boardColumns.map(s => s.key);
    if (!validStatusKeys.includes(newStatus)) {
      console.warn('Invalid status key detected during drag:', newStatus);
      return;
    }

    // Find the estimate being dragged
    const estimate = estimates.find(e => e.id === estimateId);
    if (!estimate || statusKeyOf(estimate.status) === newStatus) return;

    const norm = (s?: string | null) =>
      s === "approved" || s === "contract" || s === "archived" ? s : "draft";
    const from = norm(estimate.status);
    const to = norm(newStatus);

    // Mark as Contract locks + freezes the price — a deliberate action that
    // needs the totals confirmation on the estimate page, never a silent drag.
    if (to === "contract") {
      toast({
        title: "Open the estimate to mark it as contract",
        description: "This locks and freezes the contract price. Open the estimate and use “Mark as Contract” to confirm.",
      });
      return;
    }

    // Coming back from a locked contract is a revert (admins). Approving is
    // deliberate (round 3 §3): only from Review, through the estimate's own
    // confirm dialog — never a drag.
    if (to === "approved") {
      if (from === "contract") {
        revertMutation.mutate({ estimateId, target: "approved" });
      } else {
        toast({
          title: "Open the estimate to approve it",
          description: "Approving needs an admin and the estimate in Review. Open it and use Approve to confirm the total.",
        });
      }
      return;
    }

    // Step back to draft — revert (unlock + clear selection) when coming from
    // a lifecycle status; otherwise a plain status update.
    if (to === "draft" && (from === "approved" || from === "contract")) {
      revertMutation.mutate({ estimateId, target: "draft" });
      return;
    }

    // Archived and any custom statuses use the generic status update.
    updateEstimateStatusMutation.mutate({ estimateId, status: newStatus });
  };


  // Round 6 §10: the name comes with each estimate (GET /api/estimates adds
  // projectName for every job in the company). /api/projects only lists the
  // jobs you're on, so it can't be the only source. Blank while loading.
  const projectNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of estimates as (Estimate & { projectName?: string | null })[]) {
      if (e.projectId && e.projectName) m.set(e.projectId, e.projectName);
    }
    for (const p of projects) if (p.name) m.set(p.id, p.name);
    return m;
  }, [estimates, projects]);
  const getProjectName = (projectId: string) => {
    const name = projectNameById.get(projectId);
    if (name) return name;
    return projectsFetched ? 'Unknown Project' : '';
  };

  const formatCurrency = (amount: number) => {
    // Check if it's a whole number
    const isWholeNumber = amount % 1 === 0;
    
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: 'AUD',
      minimumFractionDigits: isWholeNumber ? 0 : 2,
      maximumFractionDigits: 2
    }).format(amount);
  };

  const getStatusBadge = (estimate: Estimate) => renderEstimateStatusBadge(estimate, estimateStatuses);


  // Filter estimates based on search and filters
  const filteredEstimates = useMemo(() => {
    return estimates.filter(estimate => {
      const searchableContent = [
        estimate.name,
        getProjectName(estimate.projectId),
      ].join(' ').toLowerCase();
      
      const matchesSearch = searchableContent.includes(searchTerm.toLowerCase());
      const matchesProject = scoped || selectedProject === 'All' || estimate.projectId === selectedProject;
      // The status filter applies to the row you see (each family's primary
      // revision), further down — see visibleEstimates.
      return matchesSearch && matchesProject;
    });
  }, [estimates, searchTerm, selectedProject, projects, scoped]);

  const archivedCount = useMemo(
    () => estimates.filter((e) => estimateLifecycle(e.status) === "archived").length,
    [estimates],
  );

  // Revisions of one estimate are one thing, not several. Collapse each
  // revision family (they all share a parentEstimateId, or are their own root)
  // to a single entry, and show the revision you'd actually work on: the
  // editable one if there is one, otherwise the newest. Picking a different
  // revision happens inside the estimate.
  const familyPrimaries = useMemo(() => {
    const families = new Map<string, Estimate[]>();
    for (const estimate of filteredEstimates) {
      const rootId = estimate.parentEstimateId || estimate.id;
      const family = families.get(rootId);
      if (family) family.push(estimate);
      else families.set(rootId, [estimate]);
    }

    return Array.from(families.values()).map((family) => {
      const ordered = [...family].sort((a, b) => a.version - b.version);
      // An archived revision only stands for the family when every revision is.
      const live = ordered.filter((e) => estimateLifecycle(e.status) !== "archived");
      const pool = live.length ? live : ordered;
      const contract = pool.find((e) => estimateLifecycle(e.status) === "contract");
      const editable = pool.find((e) => !e.isLocked);
      return contract ?? editable ?? pool[pool.length - 1];
    });
  }, [filteredEstimates]);

  const counts = useMemo(() => tabCounts(familyPrimaries), [familyPrimaries]);
  const tabEstimates = useMemo(
    () => familyPrimaries.filter((e) => matchesTab(tab, e)),
    [familyPrimaries, tab],
  );
  // §12: canonical keys, so a legacy "working" / "Archive" row matches the
  // status it means now. Counts are this tab's rows before the status filter.
  const statusFilterOptions = useMemo<StatusFilterOption[]>(() => {
    const counts = new Map<string, number>();
    // On All, archived rows sit in the bottom section, but they're still a status you can pick.
    for (const e of tab === "all" ? familyPrimaries : tabEstimates) {
      const k = statusKeyOf(e.status);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const known = STATUS_FILTER_OPTIONS.map((o) => ({
      key: o.key,
      label: builtinStatusLabel(o.key, estimateStatuses) ?? o.label, // r9b: the company's name for it
      count: counts.get(o.key) ?? 0,
      dotClass: ESTIMATE_STATUS_DOT_CLASS[getEstimateStatus(o.key)?.tone ?? "neutral"],
    }));
    const knownKeys = new Set(known.map((o) => o.key));
    const extra = Array.from(counts.keys()).filter((k) => k && !knownKeys.has(k)).sort().map((k) => {
      const opt = estimateStatuses.find((o) => o.key === k);
      return { key: k, label: opt?.name ?? k, count: counts.get(k) ?? 0, dotColor: opt?.color ?? null };
    });
    return [...known, ...extra];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabEstimates, familyPrimaries, tab, estimateStatuses]);
  const statusFiltered = isStatusFiltered(statusHidden, statusFilterOptions.map((o) => o.key));
  const visibleEstimates = useMemo(
    () => tabEstimates.filter((e) => isStatusShown(statusHidden, statusKeyOf(e.status))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    [tabEstimates, statusHidden, estimateStatuses],
  );

  // Archived (r7): on All they leave the list for one collapsed section at the
  // bottom — unless Archived is picked in the status filter, or it's the Archived tab.
  const showsArchivedInline = archivedInline(tab, statusFiltered, isStatusShown(statusHidden, ARCHIVED_STATUS));
  const archivedShown = useMemo(
    () => familyPrimaries.filter((e) => estimateLifecycle(e.status) === "archived" && isStatusShown(statusHidden, statusKeyOf(e.status))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    [familyPrimaries, statusHidden, estimateStatuses],
  );
  const listRows = useMemo(
    () => (showsArchivedInline && tab !== "archived" ? [...visibleEstimates, ...archivedShown] : visibleEstimates),
    [showsArchivedInline, tab, visibleEstimates, archivedShown],
  );
  const archivedRows = useMemo(
    () => (tab === "all" && !showsArchivedInline ? splitArchived(archivedShown).archived : []),
    [tab, showsArchivedInline, archivedShown],
  );
  const archivedOpen = archivedSectionOpen(archivedPrefOpen, searchTerm.trim().length > 0, archivedRows.length);

  /** How many revisions sit behind each visible entry. */
  const revisionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const estimate of filteredEstimates) {
      const rootId = estimate.parentEstimateId || estimate.id;
      counts.set(rootId, (counts.get(rootId) || 0) + 1);
    }
    return counts;
  }, [filteredEstimates]);

  const revisionCountFor = (estimate: Estimate) =>
    revisionCounts.get(estimate.parentEstimateId || estimate.id) || 1;

  /** Every revision of each estimate (unfiltered), for the Rev popover (§11). */
  const familiesByRoot = useMemo(() => {
    const m = new Map<string, Estimate[]>();
    for (const e of estimates) {
      const root = e.parentEstimateId || e.id;
      const arr = m.get(root) ?? [];
      arr.push(e);
      m.set(root, arr);
    }
    return m;
  }, [estimates]);
  const familyOf = (e: Estimate) => familiesByRoot.get(e.parentEstimateId || e.id) ?? [e];

  // The board's columns come from the configured statuses, and "archived"
  // isn't one — so the archive is always the list.
  const effectiveView: ViewMode = showArchived ? 'list' : currentView;

  // Field settings are the user's to change, so an estimate can end up in a
  // status with no configured option — "contract" is one today. Those used to
  // get no column and vanish from the board with nothing to say they existed.
  // Give every status that actually holds estimates a column, appending the
  // unconfigured ones after the configured order.
  const boardColumns = useMemo<FieldOption[]>(() => {
    // Round 3 §12: the columns are the real statuses (the chips' list), not
    // Field Settings' legacy stages. Archived has its own tab, not a column.
    const configured = ESTIMATE_STATUSES
      .filter((st) => st.key !== ARCHIVED_STATUS)
      .map((st, i) => ({ id: `status-${st.key}`, key: st.key, name: builtinStatusLabel(st.key, estimateStatuses) ?? st.label, color: null, isActive: true, sortOrder: i })) as unknown as FieldOption[];
    const known = new Set(configured.map((s) => s.key));

    const orphanKeys = Array.from(
      new Set(
        visibleEstimates
          .map((e) => statusKeyOf(e.status))
          .filter((key): key is string => !!key && key !== ARCHIVED_STATUS && !known.has(key)),
      ),
    ).sort();

    const orphanColumns = orphanKeys.map((key, i) => {
      // A status a company added in Field Settings: its own name and colour.
      const opt = estimateStatuses.find((o) => o.key === key);
      return {
        id: `custom-${key}`,
        key,
        name: opt?.name || key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        color: opt?.color ?? null,
        isActive: true,
        sortOrder: configured.length + i,
      };
    }) as unknown as FieldOption[];

    // Archived gets its own column at the end, collapsed until opened (round 5 §15).
    const archived = { id: `status-${ARCHIVED_STATUS}`, key: ARCHIVED_STATUS, name: "Archived", color: null, isActive: true, sortOrder: 999 } as unknown as FieldOption;
    return [...configured, ...orphanColumns, archived];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estimateStatuses, visibleEstimates]);

  const EstimateTotalCell = ({ estimateId }: { estimateId: string }) => {
    const summary = useContext(EstimateSummariesContext)[estimateId];
    return (
      <span className="text-[13px] font-medium tabular-nums" data-testid={`text-estimate-total-${estimateId}`}>
        {summary ? formatCents(dollarsToCents(summary.total), { alwaysShowDecimals: true }) : "—"}
      </span>
    );
  };

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const totalOf = (id: string) => summaries[id]?.total;

  // Frame 4 columns: Name · Project · Rev · Status · Total · Updated · Created.
  const estimateColumns = useMemo<ColumnDef<Estimate, unknown>[]>(() => [
    {
      id: "name",
      header: "Name",
      accessorFn: (e) => e.name || "",
      cell: ({ row }) => {
        const e = row.original;
        return (
          <div className="flex items-center gap-2 min-w-0" data-testid={`cell-name-${e.id}`}>
            <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            {e.estimateNumber && <NumberText className="flex-shrink-0 text-xs text-muted-foreground">{e.estimateNumber}</NumberText>}
            <span className="text-[13px] font-medium truncate" title={e.name}>{e.name}</span>
            {isLockedEstimate(e) && <ListLockIcon id={e.id} />}
          </div>
        );
      },
      size: 300,
      meta: { defaultWidth: 300, headerLabel: "Name" } satisfies DataTableColumnMeta,
    },
    // Inside a project the Project column says the same thing on every row.
    ...(scoped ? [] : [{
      id: "project",
      header: "Project",
      accessorFn: (e: Estimate) => getProjectName(e.projectId),
      cell: ({ row }: { row: { original: Estimate } }) => {
        const e = row.original;
        const project = projectById.get(e.projectId);
        // §14: the project cell goes to the project; the rest of the row opens the estimate.
        // Round 5 §14/§16: only an estimate with NO project gets the fix chip.
        // A project the list can't name (business project, no access) is
        // still that project — link to it.
        if (!e.projectId) {
          // The fix chip: an estimate must belong to a project. Opens the
          // estimate, whose details dialog is where its project is set.
          return (
            <button
              type="button"
              onClick={(ev) => { ev.stopPropagation(); handleRowClick(e); }}
              className="inline-flex h-5 items-center gap-[5px] rounded-[5px] bg-status-danger-bg pl-1.5 pr-[7px] text-[11px] font-medium text-destructive"
              data-testid={`chip-no-project-${e.id}`}
            >
              <Link2 className="h-3 w-3" />
              No project <span className="font-semibold">· Link</span>
            </button>
          );
        }
        const color = project?.color || "#87749A";
        const projectName = project?.name || getProjectName(e.projectId);
        return (
          <Link
            href={`/projects/${e.projectId}`}
            onClick={(ev: React.MouseEvent) => ev.stopPropagation()}
            className="inline-flex h-5 max-w-full items-center gap-[5px] rounded-[5px] pl-1.5 pr-[7px] text-[11px] font-medium text-foreground hover:underline"
            style={{ backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)` }}
            title={`Open ${projectName}`}
            data-testid={`cell-project-${e.id}`}
          >
            <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
            <span className="truncate">{projectName}</span>
          </Link>
        );
      },
      size: 200,
      meta: { defaultWidth: 200, headerLabel: "Project" } satisfies DataTableColumnMeta,
    } as ColumnDef<Estimate, unknown>]),
    {
      id: "rev",
      header: "Rev",
      accessorFn: (e) => e.version ?? 1,
      cell: ({ row }) => (
        <RevCell
          estimate={row.original}
          family={familyOf(row.original)}
          totalOf={totalOf}
          onOpen={(id, pid) => setLocation(`/projects/${pid}/estimates/${id}?from=${encodeURIComponent(selfPath)}`)}
        />
      ),
      size: 110,
      meta: { defaultWidth: 110, headerLabel: "Rev" } satisfies DataTableColumnMeta,
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (e) => e.status || "",
      cell: ({ row }) => getStatusBadge(row.original),
      size: 120,
      meta: { defaultWidth: 120, headerLabel: "Status" } satisfies DataTableColumnMeta,
    },
    {
      id: "total",
      header: "Total",
      accessorFn: (e) => summaries[e.id]?.total ?? null,
      cell: ({ row }) => <EstimateTotalCell estimateId={row.original.id} />,
      size: 150,
      meta: { defaultWidth: 150, align: "right", headerLabel: "Total" } satisfies DataTableColumnMeta,
    },
    {
      id: "updatedAt",
      header: "Updated",
      accessorFn: (e) => e.updatedAt,
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground" title={formatAuDateTime(row.original.updatedAt)} data-testid={`cell-updated-${row.original.id}`}>
          {formatUpdated(row.original.updatedAt)}
        </span>
      ),
      size: 140,
      meta: { defaultWidth: 140, headerLabel: "Updated" } satisfies DataTableColumnMeta,
    },
    {
      id: "createdAt",
      header: "Created",
      accessorFn: (e) => e.createdAt,
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground" data-testid={`cell-created-${row.original.id}`}>
          {formatAuDate(row.original.createdAt)}
        </span>
      ),
      size: 130,
      meta: { defaultWidth: 130, headerLabel: "Created" } satisfies DataTableColumnMeta,
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [projects, projectById, estimateStatuses, scoped, revisionCounts, summaries, familiesByRoot]);

  const isMobile = useIsMobile();
  const tableColumns = useMemo(() => fromColumnDefs(estimateColumns, { primary: "name" }).map((c) =>
    c.id === "status" || c.id === "project" ? { ...c, groupedBy: c.id } : c,
  ), [estimateColumns]);

  // A status with no configured option ("contract" today) still reads as a name.
  // One status source (§12): the shared list first, Field Settings only for a
  // status a company added.
  const statusLabel = (k: string) =>
    (getEstimateStatus(k) ? builtinStatusLabel(getEstimateStatus(k)!.key, estimateStatuses) : null) || estimateStatuses.find((s) => s.key === k)?.name || (k ? k.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "No status");
  const statusRank = (k: string) => {
    const i = ESTIMATE_STATUSES.findIndex((s) => s.key === canonicalEstimateStatus(k));
    return i >= 0 ? i : 100 + (estimateStatuses.find((s) => s.key === k)?.sortOrder ?? 0);
  };
  const tableGroups = useMemo<MoradaGroupOption<Estimate>[]>(() => [
    {
      // Frame 4's default: where each estimate is in its life, with the
      // group's total on the right. "Needs a project" says what to do instead.
      id: "lifecycle", label: "Stage",
      key: (e) => lifecycleGroup(e),
      groupLabel: (k) => LIFECYCLE_GROUPS.find((g) => g.key === k)?.label ?? k,
      allKeys: () => LIFECYCLE_GROUPS.map((g) => g.key),
      summary: (k, rows) => (
        <span className="text-xs font-medium text-muted-foreground tabular-nums" data-testid={`group-sum-${k}`}>
          {k === "no-project" ? "fix before sending" : formatCents(sumTotalsCents(rows, totalOf), { alwaysShowDecimals: true })}
        </span>
      ),
    },
    {
      id: "status", label: "Status", key: (e) => statusKeyOf(e.status),
      groupLabel: statusLabel,
      tone: (k) => estimateStatuses.find((s) => s.key === k)?.color || undefined,
      allKeys: () => ESTIMATE_STATUSES.map((s) => s.key),
    },
    ...(scoped ? [] : [{
      id: "project", label: "Project", key: (e: Estimate) => e.projectId || "",
      groupLabel: (k: string) => getProjectName(k),
      tone: (k: string) => projects.find((p) => p.id === k)?.color || undefined,
    }]),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [estimateStatuses, projects, projectById, scoped, summaries]);

  const tableSorts = useMemo<MoradaSortOption<Estimate>[]>(() => {
    const time = (d: unknown) => (d ? new Date(d as string).getTime() || 0 : 0);
    const contractFirst = (e: Estimate) => (e.status === "contract" ? 0 : 1);
    return [
      { id: "updated", label: "Updated (newest first)", columnId: "updatedAt", descending: true, compare: (a, b) => time(b.updatedAt) - time(a.updatedAt) },
      { id: "total", label: "Total (largest first)", columnId: "total", descending: true, compare: (a, b) => compareByTotal(a, b, totalOf, "desc") },
      { id: "total-asc", label: "Total (smallest first)", columnId: "total", compare: (a, b) => compareByTotal(a, b, totalOf, "asc") },
      { id: "created", label: "Created (newest first)", columnId: "createdAt", descending: true, compare: (a, b) => time(b.createdAt) - time(a.createdAt) },
      // The signed contract leads — it's the one that matters at a glance.
      { id: "contract", label: "Contract first, then newest", compare: (a, b) => contractFirst(a) - contractFirst(b) || time(b.createdAt) - time(a.createdAt) },
      { id: "name", label: "Name (A–Z)", columnId: "name", compare: (a, b) => (a.name || "").localeCompare(b.name || "") },
      { id: "status", label: "Status", columnId: "status", compare: (a, b) => statusRank(a.status) - statusRank(b.status) },
    ];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estimateStatuses, summaries]);

  const tableState = useMoradaTableState({
    storageKey: tableStorageKey,
    viewKey: tab,
    columns: tableColumns,
    defaultGroupBy: "lifecycle",
    defaultSortBy: "updated",
    legacyScope: tableStorageKey,
    legacyConfigKey: scoped ? undefined : "estimates-column-config-v1",
  });

  const handleRowClick = (estimate: Estimate) => {
    // `from` tells the estimate's back button to return to whichever view
    // opened it — this project's list, or the cross-project one.
    setLocation(`/projects/${estimate.projectId}/estimates/${estimate.id}?from=${encodeURIComponent(selfPath)}`);
  };


  return (
    <EstimateSummariesContext.Provider value={summaries}>
    <div className="flex flex-col h-full" data-testid="estimates-page">
      {/* Breadcrumb — omitted when embedded; the project shell has its own. */}
      {/* One 34px toolbar (frame 4): search · All/Active/Contracted/Archived
          tabs · Group · Sort · Filter · view · New estimate. */}
      <MoradaTableToolbar
        state={tableState}
        columns={tableColumns}
        groups={tableGroups}
        sorts={tableSorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder="Search estimates…"
        testIdPrefix="estimates"
        left={
          <PageTabs
            tabs={ESTIMATE_LIST_TABS.map((t) => ({ ...t, count: counts[t.id] }))}
            active={tab}
            onChange={setTab}
          />
        }
        filters={
          <>
            <StatusFilter
              options={statusFilterOptions}
              hidden={statusHidden}
              onChange={setStatusHidden}
              testId="filter-status-popover"
            />
            <StatusFilterChip options={statusFilterOptions} hidden={statusHidden} onReset={() => setStatusHidden([])} />
          </>
        }
        actions={<>
          {/* Board view stays a choice; the archive has no board columns. */}
          {!showArchived && (
            <ToolbarIconButton
              icon={currentView === 'list' ? Columns3 : LayoutList}
              label={currentView === 'list' ? "Board view" : "List view"}
              onClick={() => setCurrentView(currentView === 'list' ? 'kanban' : 'list')}
              data-testid={currentView === 'list' ? "button-kanban-view" : "button-list-view"}
            />
          )}
          {effectiveView === 'kanban' && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <ToolbarIconButton icon={MoreHorizontal} label="Card width" data-testid="button-more-actions" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuLabel className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                  Card width
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup value={cardWidth} onValueChange={(v) => setCardWidth(v as CardWidth)}>
                  <DropdownMenuRadioItem value="compact" data-testid="button-width-compact">Compact</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="comfortable" data-testid="button-width-comfortable">Comfortable</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="spacious" data-testid="button-width-spacious">Spacious</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {isMobile ? (
            // r8 E4: on a phone, New estimate is an icon in the toolbar so nothing runs past 390px.
            <ToolbarIconButton
              icon={Plus}
              label="New estimate"
              onClick={handleNewEstimate}
              className="bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
              data-testid="button-new-estimate"
            />
          ) : (
            <ToolbarPrimaryButton icon={Plus} onClick={handleNewEstimate} data-testid="button-new-estimate">
              New estimate
            </ToolbarPrimaryButton>
          )}
        </>}
      />

      {/* Content */}
      <div className={effectiveView === 'list' && !isMobile ? "flex-1 min-h-0 flex flex-col" : "flex-1 overflow-auto p-2"}>
        {/* Estimates Display */}
        {estimatesLoading ? (
          <TableSkeleton rows={8} testId="estimates-skeleton" />
        ) : listRows.length === 0 && archivedRows.length === 0 ? (
          <EmptyState
            icon={showArchived ? Archive : DollarSign}
            title={
              showArchived
                ? "Nothing archived"
                : searchTerm || selectedProject !== "All" || statusFiltered
                  ? "No estimates found"
                  : "No estimates yet"
            }
            description={
              showArchived
                ? "Estimates you archive are kept here, out of the main list."
                : searchTerm || selectedProject !== "All" || statusFiltered
                  ? "Try adjusting your search or filter criteria"
                  : "Start by creating your first estimate for a project"
            }
            action={
              showArchived
                ? {
                    label: "Show all estimates",
                    onClick: () => setShowArchived(false),
                    icon: ArrowLeft,
                    "data-testid": "button-empty-back-to-active",
                  }
                : !searchTerm && selectedProject === "All" && !statusFiltered
                  ? {
                      label: "Create Your First Estimate",
                      onClick: handleNewEstimate,
                      icon: Plus,
                      "data-testid": "button-create-first-estimate",
                    }
                  : undefined
            }
            variant="card"
            className="mt-6"
          />
        ) : (
          <>
            {/* List View */}
            {effectiveView === 'list' && (
              <div className="mdt-scope h-full flex flex-col min-h-0" data-testid="estimates-list">
                <div className={isMobile ? "pb-24" : "flex-1 min-h-0 flex flex-col"}>
                  <MoradaDataTable
                    rows={listRows}
                    tailSection={{ key: "archived", label: "Archived", rows: archivedRows, open: archivedOpen, onToggle: toggleArchivedOpen }}
                    rowKey={(e) => e.id}
                    columns={tableColumns}
                    state={tableState}
                    groups={tableGroups}
                    sorts={tableSorts}
                    testId="estimates-table"
                    onRowClick={handleRowClick}
                    rowMenu={(e) => (
                      <DropdownMenuItem onSelect={() => handleRowClick(e)} data-testid={`menu-item-open-${e.id}`}>
                        Open
                      </DropdownMenuItem>
                    )}
                    mobileCard={{
                      icon: (e) => {
                        const project = projects.find((p) => p.id === e.projectId);
                        return <ProjectIcon icon={project?.icon || "Briefcase"} color={project?.color || "#3b82f6"} className="w-4 h-4" />;
                      },
                      title: (e) => (
                        <span className="line-clamp-2 whitespace-normal break-words" data-testid={`mobile-title-${e.id}`}>
                          {e.estimateNumber && <><NumberText>{e.estimateNumber}</NumberText> · </>}{e.name}
                          {isLockedEstimate(e) && <Lock className="ml-1 inline h-3 w-3 text-[#898680]" aria-label="Locked" />}
                        </span>
                      ),
                      meta: (e) => (
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate">
                            {[statusLabel(statusKeyOf(e.status)), revisionCountFor(e) > 1 ? getRevLabel(e.version) : null, scoped || !e.projectId ? null : getProjectName(e.projectId)].filter(Boolean).join(" · ")}
                          </span>
                          {!scoped && !e.projectId && (
                            <button
                              type="button"
                              onClick={(ev) => { ev.stopPropagation(); handleRowClick(e); }}
                              className="inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] bg-status-danger-bg pl-1.5 pr-[7px] text-[11px] font-medium text-destructive"
                              data-testid={`mobile-chip-no-project-${e.id}`}
                            >
                              <Link2 className="h-3 w-3" />
                              No project <span className="font-semibold">· Link</span>
                            </button>
                          )}
                        </span>
                      ),
                      trailing: (e) => <EstimateTotalCell estimateId={e.id} />,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Kanban View */}
            {effectiveView === 'kanban' && (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCorners}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragEnd={handleDragEnd}
              >
                {/* Round 6 §12: sideways scroll, columns ≥260px, the edge
                    with more columns past it fades. */}
                <div ref={boardFade.ref} style={boardFade.style} className="flex w-full min-w-0 max-w-full gap-3 overflow-x-auto overscroll-x-contain pb-4" data-testid="estimates-board">
                  {boardColumns
                    .filter(status => isStatusShown(statusHidden, status.key))
                    .map(status => {
                      const isArchivedCol = status.key === ARCHIVED_STATUS;
                      const columnEstimates = isArchivedCol
                        ? (showsArchivedInline ? archivedShown : archivedRows)
                        : listRows.filter(est => statusKeyOf(est.status) === status.key);
                      // No archived estimates: no Archived column at all.
                      if (isArchivedCol && columnEstimates.length === 0) return null;
                      
                      return (
                        <KanbanColumn
                          key={status.key}
                          status={status}
                          estimates={columnEstimates}
                          collapsed={isArchivedCol ? !(showsArchivedInline || archivedOpen) : false}
                          onToggleCollapsed={isArchivedCol && !showsArchivedInline ? toggleArchivedOpen : undefined}
                          projects={projects}
                          returnPath={selfPath}
                          revisionCountFor={revisionCountFor}
                          cardWidth={cardWidth}
                          isHighlighted={hoveredColumnId === status.key}
                        />
                      );
                    })}
                </div>

                <DragOverlay dropAnimation={null}>
                  {activeId ? (
                    <div className="bg-card border border-border/50 rounded-xl p-2 shadow-lg opacity-90">
                      <div className="font-medium text-sm">
                        {estimates.find(e => e.id === activeId)?.name || 'Dragging...'}
                      </div>
                    </div>
                  ) : null}
                </DragOverlay>
              </DndContext>
            )}
          </>
        )}
      </div>
    </div>
    </EstimateSummariesContext.Provider>
  );
}

// Kanban Column Component — round 3 §13: borderless cards on the chrome,
// one hairline under the header, status dot + name + count.
function KanbanColumn({ status, estimates, projects, cardWidth, isHighlighted, returnPath, revisionCountFor, collapsed = false, onToggleCollapsed }: {
  status: FieldOption;
  /** Archived: a 40px strip until opened — the same per-user preference as the list's section. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  estimates: Estimate[];
  projects: Project[];
  returnPath: string;
  revisionCountFor: (e: Estimate) => number;
  cardWidth: CardWidth;
  isHighlighted: boolean;
}) {
  // Archived is a column you open, not a drop target (Restore lives on the estimate).
  const isArchivedColumn = status.key === "archived";
  const { setNodeRef } = useDroppable({
    id: status.key,
    disabled: isArchivedColumn,
  });

  const getWidthClass = () => {
    switch (cardWidth) {
      case 'compact': return 'w-[260px]';
      case 'comfortable': return 'w-[300px]';
      case 'spacious': return 'w-96';
      default: return 'w-[300px]';
    }
  };
  const def = getEstimateStatus(status.key);
  const dot = def ? BOARD_DOT[def.tone] : undefined;

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onToggleCollapsed}
        aria-expanded={false}
        className="flex w-10 flex-shrink-0 flex-col items-center gap-2 rounded-lg py-3 text-[12px] text-[#898680] hover:bg-[#F1EFEA] dark:text-[#A39E98] dark:hover:bg-[#2C2825]"
        title={`Show ${status.name ?? def?.label}`}
        data-testid={`kanban-column-${status.key}`}
        data-collapsed="true"
      >
        <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="[writing-mode:vertical-rl]">
          {status.name ?? def?.label} · <span className="tabular-nums" data-testid={`kanban-column-count-${status.key}`}>{estimates.length}</span>
        </span>
      </button>
    );
  }

  return (
    <div className={`min-w-[260px] flex-shrink-0 ${getWidthClass()}`} data-testid={`kanban-column-${status.key}`}>
      <div
        className={`rounded-lg transition-colors duration-150 ${
          isHighlighted ? 'bg-primary/10 outline outline-1 outline-dashed outline-primary' : 'bg-[#F9F6F1] dark:bg-[#1C1A19]'
        }`}
      >
        <div className="flex h-9 items-center gap-2 border-b border-[#E5E2DC] dark:border-[#36332F] px-3" data-testid={`kanban-column-status-${status.key}`}>
          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dot ?? status.color ?? "#898680" }} />
          <span className="text-[12.5px] font-semibold text-[#2C2825] dark:text-foreground">{status.name ?? def?.label}</span>
          <span className="text-[12px] tabular-nums text-[#898680]" data-testid={`kanban-column-count-${status.key}`}>{estimates.length}</span>
          {isArchivedColumn && onToggleCollapsed && (
            <button type="button" onClick={onToggleCollapsed} className="ml-auto text-[11px] text-[#898680] hover:text-foreground" data-testid="kanban-archived-collapse">
              Hide
            </button>
          )}
        </div>

        <div
          ref={setNodeRef}
          className="min-h-[200px] p-2"
        >
          <SortableContext id={status.key} items={estimates.map(e => e.id)} strategy={verticalListSortingStrategy}>
            {estimates.map(estimate => (
              <SortableEstimateCard
                key={estimate.id}
                estimate={estimate}
                projects={projects}
                returnPath={returnPath}
                revisionCount={revisionCountFor(estimate)}
              />
            ))}
          </SortableContext>
        </div>
      </div>
    </div>
  );
}

const BOARD_DOT: Record<string, string> = {
  neutral: "#898680",
  action: "#87749A",
  warning: "#C58B2E",
  info: "#4F7FA8",
  success: "#3B8160",
};

// Sortable Estimate Card Component for Kanban
function SortableEstimateCard({ estimate, projects, returnPath, revisionCount }: {
  estimate: Estimate;
  projects: Project[];
  returnPath: string;
  revisionCount: number;
}) {
  const [, setLocation] = useLocation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: estimate.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0 : 1,
  };

  const summary = useContext(EstimateSummariesContext)[estimate.id];

  const handleEstimateClick = (e: React.MouseEvent) => {
    if (isDragging) {
      e.preventDefault();
      return;
    }
    setLocation(`/projects/${estimate.projectId}/estimates/${estimate.id}?from=${encodeURIComponent(returnPath)}`);
  };

  // Round 6 §10: the estimate carries its project's name (see the list).
  const getProjectName = (projectId: string) => {
    const project = projects.find(p => p.id === projectId);
    return project?.name || (estimate as Estimate & { projectName?: string | null }).projectName || 'Unknown Project';
  };

  const formatCurrency = (amount: number) => {
    // Check if it's a whole number
    const isWholeNumber = amount % 1 === 0;
    
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: 'AUD',
      minimumFractionDigits: isWholeNumber ? 0 : 2,
      maximumFractionDigits: 2
    }).format(amount);
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      onClick={handleEstimateClick}
      className="bg-card rounded-lg px-2.5 py-2 mb-2 cursor-pointer hover:bg-white/80 dark:hover:bg-[#2C2825] group flex items-start gap-1"
      data-testid={`kanban-estimate-card-${estimate.id}`}
    >
      <div
        {...listeners}
        className="invisible group-hover:visible cursor-grab flex-shrink-0 mt-0.5"
        onClick={e => e.stopPropagation()}
      >
        <GripVertical className="h-4 w-4 text-muted-foreground/50" />
      </div>
      <div className="flex-1 min-w-0">
        {/* Project leads the card — it's how you find the job at a glance;
            the estimate/revision name is the qualifier underneath. */}
        <h4 className="font-medium text-[13px] text-[#2C2825] dark:text-foreground mb-0.5 line-clamp-2 break-words">
          {getProjectName(estimate.projectId)}
        </h4>
        <p className="text-[12px] text-[#6B6561] dark:text-muted-foreground mb-1.5 line-clamp-2 break-words">
          {estimate.name}
        </p>
        {/* No status chip: the column says the status. The lock isn't
            implied by the column, so it stays (§10). Total inc GST right. */}
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-medium text-[#898680]">Rev {revLetter(estimate.version)}</span>
          {isLockedEstimate(estimate) && <ListLockIcon id={estimate.id} testId={`kanban-card-locked-${estimate.id}`} />}
          <span className="flex-1" />
          <span className="text-[12.5px] font-semibold tabular-nums text-[#2C2825] dark:text-foreground" data-testid={`kanban-card-total-${estimate.id}`}>
            {summary ? formatCents(dollarsToCents(summary.total), { alwaysShowDecimals: true }) : '—'}
          </span>
        </div>
      </div>
    </div>
  );
}
/** The list's padlock (round 3 §10): 12px, #898680, "Locked". */
function ListLockIcon({ id, testId }: { id: string; testId?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0" data-testid={testId ?? `icon-locked-${id}`}>
          <Lock className="h-3 w-3 text-[#898680]" aria-label="Locked" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">Locked</TooltipContent>
    </Tooltip>
  );
}

/**
 * The Rev cell (round 3 §11): one chip with the current revision and a status
 * dot (green once contracted), a faint "+3" when there are earlier ones. The
 * "+N" opens every revision: letter · date · total inc GST · change vs the
 * one before, each a link, and Compare when there are two or more.
 * Revisions come from the records, never from the estimate's name.
 */
function RevCell({ estimate, family, totalOf, onOpen }: {
  estimate: Estimate;
  family: Estimate[];
  totalOf: (id: string) => number | null | undefined;
  onOpen: (id: string, projectId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [, setLocation] = useLocation();
  const others = family.length - 1;
  // Round 5 §18: a dot only once contracted (green) — on every row it was noise.
  const contracted = estimateLifecycle(estimate.status) === "contract";
  const chip = (
    <span className="inline-flex h-5 items-center gap-1.5 rounded-[5px] bg-[#F1EFEA] dark:bg-[#36332F] px-1.5 text-[11px] font-medium text-[#2C2825] dark:text-foreground whitespace-nowrap" data-testid={`chip-rev-${estimate.id}`}>
      {contracted && <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#3B8160]" data-testid={`chip-rev-dot-${estimate.id}`} />}
      Rev {revLetter(estimate.version)}
    </span>
  );
  if (others < 1) return <span data-testid={`cell-rev-${estimate.id}`}>{chip}</span>;
  const rows = revisionRows(family, totalOf, formatAuDate);
  const money = (c: number) => formatCents(c, { alwaysShowDecimals: true });
  return (
    <span className="inline-flex items-center gap-1" data-testid={`cell-rev-${estimate.id}`}>
      {chip}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="h-5 rounded px-1 text-[11px] font-medium text-[#898680] hover:bg-[#F1EFEA] hover:text-[#2C2825] dark:hover:bg-[#36332F]"
            // The trigger toggles it; this only keeps the row from opening.
            // (Hover-open plus a click toggle used to cancel each other out.)
            onClick={(ev) => ev.stopPropagation()}
            aria-label={`${others} earlier revision${others === 1 ? "" : "s"}`}
            data-testid={`button-rev-more-${estimate.id}`}
          >
            +{others}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[380px] p-1.5"
          onClick={(ev) => ev.stopPropagation()}
          data-testid={`popover-revisions-${estimate.id}`}
        >
          <div className="px-2 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wide text-[#898680]">Revisions</div>
          {rows.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => { setOpen(false); onOpen(r.id, r.projectId); }}
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-[#F9F6F1] dark:hover:bg-[#2C2825] ${r.id === estimate.id ? "bg-[#F9F6F1] dark:bg-[#2C2825]" : ""}`}
              data-testid={`revision-row-${r.id}`}
            >
              <span className="w-12 shrink-0 font-medium text-[#2C2825] dark:text-foreground">{r.rev}</span>
              <span className="w-[86px] shrink-0 text-[#6B6561] dark:text-muted-foreground">{r.date}</span>
              <span className="flex-1 text-right tabular-nums text-[#2C2825] dark:text-foreground">{r.totalCents === null ? "—" : money(r.totalCents)}</span>
              <span className={`w-[92px] shrink-0 text-right tabular-nums ${r.changeCents && r.changeCents < 0 ? "text-[#3B8160]" : "text-[#898680]"}`}>
                {formatChangeCents(r.changeCents, money)}
              </span>
            </button>
          ))}
          {rows.length >= 2 && (
            <div className="mt-1 border-t border-[#EFECE7] dark:border-[#36332F] px-1 pt-1.5">
              <button
                type="button"
                className="h-7 w-full rounded-md text-[12.5px] font-medium text-primary hover:bg-[#F9F6F1] dark:hover:bg-[#2C2825]"
                onClick={() => { setOpen(false); setLocation(`/projects/${estimate.projectId}/estimates/${estimate.id}/compare`); }}
                data-testid={`button-rev-compare-${estimate.id}`}
              >
                Compare revisions
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </span>
  );
}
