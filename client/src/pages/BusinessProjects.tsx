import { useState, useEffect, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Plus, Eye, Layers, Edit3, Columns3, EyeOff, BookOpen, User, FolderOpen, CircleDot, ArrowDownAZ, CalendarDays, Clock, ExternalLink } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { type Project, type FieldOption } from "@shared/schema";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ProjectBoard, type ViewPreferences } from "@/components/ProjectBoard";
import { ProjectIcon } from "@/components/ProjectIcon";
import { StatusBadge } from "@/components/StatusBadge";
import { useLocation } from "wouter";
import { type ColumnDef } from "@tanstack/react-table";
import type { DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable,
  MoradaTableToolbar,
  MoradaViewTabs,
  ToolbarButton,
  ToolbarPrimaryButton,
  Dash,
  HOVER_PILL,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import CreateProjectDialog from "@/components/CreateProjectDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const humanize = (s: string) => s.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

const DEFAULT_PREFERENCES: ViewPreferences = {
  groupBy: "phase",
  columnWidth: "medium",
  visibleFields: {
    client: true,
    budget: true,
    phase: true,
    dueDate: true,
    progress: true,
    foreman: true,
  },
  hideEmptyColumns: false,
};

// Reads parent project-status options and lists each stage with its long-form
// description in a Sheet. Read-only — descriptions are edited inline from each
// column's Info popover on the board.
function StageGuideButton() {
  const [open, setOpen] = useState(false);
  const { data: stages = [], isLoading } = useQuery<FieldOption[]>({
    queryKey: ["/api/field-categories/by-key/project.status/options-flat"],
    queryFn: async () => {
      const catRes = await fetch("/api/field-categories/by-key/project.status");
      if (!catRes.ok) return [];
      const cat = await catRes.json();
      const optsRes = await fetch(`/api/field-categories/${cat.id}/options`);
      if (!optsRes.ok) return [];
      const opts: FieldOption[] = await optsRes.json();
      return opts
        .filter((o) => !o.parentId)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    },
    enabled: open,
  });

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <ToolbarButton icon={BookOpen} label="Stage guide" data-testid="button-stage-guide" />
      </SheetTrigger>
      <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Project Stage Guide</SheetTitle>
          <SheetDescription>
            What each stage means and what happens when a project lands there.
            Edit any stage's description from the Info icon on its board column.
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-4">
          {isLoading && (
            <div className="text-sm text-muted-foreground">Loading…</div>
          )}
          {!isLoading && stages.length === 0 && (
            <div className="text-sm text-muted-foreground italic">
              No project stages have been configured yet.
            </div>
          )}
          {stages.map((s) => (
            <div
              key={s.id}
              className="rounded-md border border-border/60 p-3 space-y-1.5"
              data-testid={`stage-guide-item-${s.id}`}
            >
              <div className="flex items-center gap-2">
                <div
                  className="w-3 h-3 rounded-full flex-shrink-0"
                  style={{ backgroundColor: s.color || "#6b7280" }}
                />
                <h4 className="text-sm font-semibold text-foreground">
                  {s.name}
                </h4>
              </div>
              {(s as any).description && String((s as any).description).trim() ? (
                <p className="text-sm text-muted-foreground whitespace-pre-wrap leading-relaxed">
                  {(s as any).description}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground italic">
                  No description added yet.
                </p>
              )}
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export default function BusinessProjects() {
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState("board");
  const [isCreateProjectOpen, setIsCreateProjectOpen] = useState(false);
  const [cardFieldsDialogOpen, setCardFieldsDialogOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const isMobile = useIsMobile();

  // Manage preferences state at parent level
  const [preferences, setPreferences] = useState<ViewPreferences>(DEFAULT_PREFERENCES);

  // Load view preferences from database
  const { data: userPreferences, isError: preferencesError } = useQuery({
    queryKey: ["/api/user-view-preferences", "business_projects"],
    queryFn: async () => {
      const response = await fetch("/api/user-view-preferences/business_projects", {
        credentials: "include",
      });
      if (!response.ok) {
        if (response.status === 404) {
          return null;
        }
        throw new Error("Failed to fetch view preferences");
      }
      return response.json();
    },
  });

  // Apply loaded preferences
  useEffect(() => {
    if (userPreferences?.preferences) {
      setPreferences({
        ...DEFAULT_PREFERENCES,
        ...userPreferences.preferences,
        visibleFields: {
          ...DEFAULT_PREFERENCES.visibleFields,
          ...(userPreferences.preferences.visibleFields || {}),
        },
      });
      if (userPreferences.preferences.activeTab) {
        setActiveTab(userPreferences.preferences.activeTab);
      }
      setPreferencesLoaded(true);
    } else if (userPreferences === null || preferencesError) {
      setPreferencesLoaded(true);
    }
  }, [userPreferences, preferencesError]);

  // Save view preferences mutation
  const savePreferencesMutation = useMutation({
    mutationFn: async (prefs: ViewPreferences & { activeTab: string }) => {
      return await apiRequest("/api/user-view-preferences", "POST", {
        viewKey: "business_projects",
        preferences: prefs,
      });
    },
  });

  // Auto-save preferences when they change (after initial load)
  useEffect(() => {
    if (preferencesLoaded) {
      const timer = setTimeout(() => {
        savePreferencesMutation.mutate({ ...preferences, activeTab });
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [preferences, activeTab, preferencesLoaded]);

  // Handle preferences update from child or local changes - supports functional updates
  const handlePreferencesChange = (newPreferences: ViewPreferences | ((prev: ViewPreferences) => ViewPreferences)) => {
    setPreferences(prev => {
      const updated = typeof newPreferences === 'function' ? newPreferences(prev) : newPreferences;
      return updated;
    });
  };

  // Update single preference and persist
  const updatePreference = <K extends keyof ViewPreferences>(
    key: K,
    value: ViewPreferences[K]
  ) => {
    handlePreferencesChange({ ...preferences, [key]: value });
  };

  const { data: projects = [], isLoading } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  // Filter out archived projects and business projects
  const activeProjects = projects.filter(p => !p.isArchived && !p.isBusiness);

  const formatCurrency = (cents: number | null) => {
    if (!cents) return "$0";
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: 'AUD',
      minimumFractionDigits: 0,
    }).format(cents / 100);
  };

  const formatDate = (date: string | null) => {
    if (!date) return "—";
    return new Date(date).toLocaleDateString('en-AU', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const projectColumns = useMemo<ColumnDef<Project, unknown>[]>(() => [
    {
      id: "project",
      header: "Project",
      accessorFn: (p) => p.name || "",
      cell: ({ row }) => {
        const project = row.original;
        return (
          <div className="flex items-center gap-2 min-w-0" data-testid={`cell-project-${project.id}`}>
            <ProjectIcon
              icon={project.icon}
              color={project.color}
              className="w-5 h-5 flex-shrink-0"
            />
            <span className="font-medium truncate">{project.name}</span>
          </div>
        );
      },
      size: 300,
      meta: { defaultWidth: 300, flex: true, headerLabel: "Project" } satisfies DataTableColumnMeta,
    },
    {
      id: "description",
      header: "Description",
      accessorFn: (p) => p.description || "",
      cell: ({ row }) => (
        <span className="truncate text-muted-foreground" data-testid={`cell-description-${row.original.id}`}>
          {row.original.description || <Dash />}
        </span>
      ),
      // It used to sit under the name; now it's its own column, off until someone turns it on.
      meta: { defaultWidth: 260, headerLabel: "Description", defaultHidden: true } satisfies DataTableColumnMeta,
    },
    {
      id: "client",
      header: "Client",
      accessorFn: (p) => (p as Project & { clientName?: string | null }).clientName || "",
      cell: ({ row }) => {
        const clientName = (row.original as Project & { clientName?: string | null }).clientName;
        return clientName ? (
          <span className="flex items-center gap-1.5 min-w-0" data-testid={`cell-client-${row.original.id}`}>
            <User className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <span className="truncate">{clientName}</span>
          </span>
        ) : (
          <span data-testid={`cell-client-${row.original.id}`}><Dash /></span>
        );
      },
      size: 180,
      meta: { defaultWidth: 180, headerLabel: "Client" } satisfies DataTableColumnMeta,
    },
    {
      id: "location",
      header: "Location",
      accessorFn: (p) => p.location || "",
      cell: ({ row }) => (
        <span className="truncate text-muted-foreground" data-testid={`cell-location-${row.original.id}`}>
          {row.original.location || <Dash />}
        </span>
      ),
      size: 180,
      meta: { defaultWidth: 180, headerLabel: "Location" } satisfies DataTableColumnMeta,
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (p) => p.status || "active",
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.status || "active"}
          data-testid={`badge-status-${row.original.id}`}
        />
      ),
      size: 120,
      meta: { defaultWidth: 120, headerLabel: "Status" } satisfies DataTableColumnMeta,
    },
    {
      id: "startDate",
      header: "Start Date",
      accessorFn: (p) => (p.startDate ? new Date(p.startDate).getTime() : null),
      cell: ({ row }) => (
        <span className="text-muted-foreground tabular-nums" data-testid={`cell-start-${row.original.id}`}>
          {row.original.startDate ? formatDate(row.original.startDate) : <Dash />}
        </span>
      ),
      size: 120,
      meta: { defaultWidth: 120, headerLabel: "Start Date" } satisfies DataTableColumnMeta,
    },
    {
      id: "endDate",
      header: "End Date",
      accessorFn: (p) => (p.endDate ? new Date(p.endDate).getTime() : null),
      cell: ({ row }) => (
        <span className="text-muted-foreground tabular-nums" data-testid={`cell-end-${row.original.id}`}>
          {row.original.endDate ? formatDate(row.original.endDate) : <Dash />}
        </span>
      ),
      size: 120,
      meta: { defaultWidth: 120, headerLabel: "End Date" } satisfies DataTableColumnMeta,
    },
    {
      id: "budget",
      header: "Budget",
      accessorFn: (p) => p.budget ?? 0,
      cell: ({ row }) => (
        <span className="font-medium tabular-nums" data-testid={`cell-budget-${row.original.id}`}>
          {formatCurrency(row.original.budget)}
        </span>
      ),
      size: 140,
      meta: { defaultWidth: 140, align: "right", headerLabel: "Budget" } satisfies DataTableColumnMeta,
    },
  ], []);

  const tableColumns = useMemo(
    () => fromColumnDefs(projectColumns).map((c) => (c.id === "status" ? { ...c, groupedBy: "status" } : c)),
    [projectColumns],
  );
  const groups = useMemo<MoradaGroupOption<Project>[]>(() => [
    {
      id: "status",
      label: "Status",
      icon: CircleDot,
      key: (p) => p.status || "active",
      groupLabel: humanize,
    },
    {
      id: "client",
      label: "Client",
      icon: User,
      key: (p) => (p as Project & { clientName?: string | null }).clientName || "__none__",
      groupLabel: (k) => (k === "__none__" ? "No client" : k),
    },
  ], []);
  const sorts = useMemo<MoradaSortOption<Project>[]>(() => [
    { id: "name", label: "Name A–Z", icon: ArrowDownAZ, compare: (a, b) => (a.name || "").localeCompare(b.name || ""), columnId: "project" },
    {
      id: "start", label: "Start date", icon: CalendarDays, columnId: "startDate",
      // Undated projects last.
      compare: (a, b) => (a.startDate ? new Date(a.startDate).getTime() : Infinity) - (b.startDate ? new Date(b.startDate).getTime() : Infinity),
    },
    { id: "newest", label: "Newest first", icon: Clock, descending: true, compare: (a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime() },
  ], []);
  const state = useMoradaTableState({
    storageKey: "business-projects",
    viewKey: "list",
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "name",
    legacyScope: "business-projects",
    legacyConfigKey: "business-projects-column-config-v1",
  });

  const viewTabs = (
    <MoradaViewTabs
      tabs={[
        { id: "board", label: "Board" },
        { id: "list", label: "List", count: activeProjects.length },
      ]}
      active={activeTab}
      onChange={setActiveTab}
    />
  );
  const newProjectButton = (
    <ToolbarPrimaryButton icon={Plus} onClick={() => setIsCreateProjectOpen(true)} data-testid="button-create-project">
      New project
    </ToolbarPrimaryButton>
  );

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="business-projects">
      {activeTab === "list" ? (
        <MoradaTableToolbar
          state={state}
          columns={tableColumns}
          groups={groups}
          sorts={sorts}
          testIdPrefix="projects"
          className={isMobile ? "pt-3" : "px-8 pt-2"}
          left={viewTabs}
          actions={newProjectButton}
        />
      ) : (
        // The board has its own controls; the table's Group / Sort / Properties don't apply to it.
        <div className={isMobile ? "px-4 pt-3 flex-shrink-0" : "px-8 pt-2 flex items-end gap-2 border-b border-border flex-shrink-0"}>
          {!isMobile && viewTabs}
          <div className="flex-1" />
          <div className={isMobile ? "flex flex-wrap items-center gap-1" : "flex items-center gap-0.5 pb-1.5"}>
            <ToolbarButton icon={Eye} label="Card fields" active={cardFieldsDialogOpen} onClick={() => setCardFieldsDialogOpen(!cardFieldsDialogOpen)} data-testid="button-card-display" />
            <ToolbarButton
              icon={Layers}
              label={preferences.groupBy === "phase" ? "By phase" : "By status"}
              onClick={() => updatePreference("groupBy", preferences.groupBy === "phase" ? "status" : "phase")}
              data-testid="button-group-by"
            />
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <ToolbarButton icon={Columns3} label="Width" data-testid="button-column-width" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => updatePreference("columnWidth", "small")} data-testid="menu-item-column-small">Small</DropdownMenuItem>
                <DropdownMenuItem onClick={() => updatePreference("columnWidth", "medium")} data-testid="menu-item-column-medium">Medium</DropdownMenuItem>
                <DropdownMenuItem onClick={() => updatePreference("columnWidth", "wide")} data-testid="menu-item-column-wide">Wide</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <ToolbarButton
              icon={EyeOff}
              label="Hide empty"
              active={preferences.hideEmptyColumns}
              onClick={() => updatePreference("hideEmptyColumns", !preferences.hideEmptyColumns)}
              title={preferences.hideEmptyColumns ? "Showing only columns with projects" : "Showing all columns"}
              data-testid="button-hide-empty"
            />
            <ToolbarButton
              icon={Edit3}
              label="Edit mode"
              active={editMode}
              onClick={() => setEditMode(!editMode)}
              title={editMode ? "Edit Mode: ON - Drag projects to move" : "Edit Mode: OFF"}
              data-testid="button-edit-mode"
            />
            <StageGuideButton />
            <span className="ml-2">{newProjectButton}</span>
          </div>
          {isMobile && <div className="mt-3 border-b border-border">{viewTabs}</div>}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-hidden">
        {!isLoading && activeProjects.length === 0 ? (
          <div className="h-full p-6">
            <EmptyState
              icon={FolderOpen}
              title="No projects yet"
              description="Projects hold everything for a job — estimates, schedule, bills, timesheets and more. Create your first one to get started."
              action={{
                label: "Create Your First Project",
                onClick: () => setIsCreateProjectOpen(true),
                icon: Plus,
                "data-testid": "button-create-first-project",
              }}
              variant="card"
              className="h-full"
              data-testid="empty-state-projects"
            />
          </div>
        ) : activeTab === "board" ? (
          <div className={isMobile ? "h-full p-4" : "h-full px-8 py-4"}>
            <ProjectBoard
              projects={activeProjects}
              isLoading={isLoading}
              cardFieldsDialogOpen={cardFieldsDialogOpen}
              onCardFieldsDialogChange={setCardFieldsDialogOpen}
              editMode={editMode}
              preferences={preferences}
              onPreferencesChange={handlePreferencesChange}
            />
          </div>
        ) : (
          <div className={isMobile ? "h-full overflow-y-auto px-4 pt-3 pb-24" : "h-full flex flex-col px-8 pt-4 pb-6"}>
            {isLoading ? (
              <div className="text-center py-8 text-muted-foreground text-sm">Loading projects...</div>
            ) : (
              <MoradaDataTable
                rows={activeProjects}
                rowKey={(p) => p.id}
                columns={tableColumns}
                state={state}
                groups={groups}
                sorts={sorts}
                testId="projects-table"
                onRowClick={(p) => navigate(`/projects/${p.id}`)}
                hoverActions={(p) => (
                  <button type="button" className={HOVER_PILL} onClick={() => navigate(`/projects/${p.id}`)} data-testid={`button-open-${p.id}`}>
                    <ExternalLink className="h-3 w-3" />Open
                  </button>
                )}
                onAdd={() => setIsCreateProjectOpen(true)}
                addLabel="New project"
                mobileCard={{
                  icon: (p) => <ProjectIcon icon={p.icon} color={p.color} className="w-5 h-5" />,
                  title: (p) => p.name,
                  meta: (p) => (
                    <span className="truncate">
                      {[humanize(p.status || "active"), (p as Project & { clientName?: string | null }).clientName, p.location]
                        .filter(Boolean).join(" · ")}
                    </span>
                  ),
                }}
                emptyState="No projects found"
              />
            )}
          </div>
        )}
      </div>

      {/* Create Project Dialog */}
      <CreateProjectDialog
        open={isCreateProjectOpen}
        onOpenChange={setIsCreateProjectOpen}
      />
    </div>
  );
}
