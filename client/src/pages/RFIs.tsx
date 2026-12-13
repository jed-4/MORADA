import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable,
  MoradaPageHeader,
  MoradaTableToolbar,
  MoradaViewTabs,
  ToolbarPrimaryButton,
  Dash,
  HOVER_PILL,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/EmptyState";
import {
  Plus,
  HelpCircle,
  AlertCircle,
  Users,
  CircleDot,
  Flag,
  FolderOpen,
  Hash,
  CalendarClock,
  Clock,
  ExternalLink,
} from "lucide-react";
import { type Rfi, type Project } from "@shared/schema";
import { ProjectIcon } from "@/components/ProjectIcon";
import { format, isPast } from "date-fns";
import { useRfiStatusOptions } from "@/hooks/useRfiStatusOptions";

export default function RFIs({ embedded }: { embedded?: boolean } = {}) {
  const [, setLocation] = useLocation();
  const params = useParams<{ projectId?: string }>();
  const projectIdFromUrl = params.projectId || "";

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const { statusOptions, getStatusInfo } = useRfiStatusOptions();

  const queryParams: Record<string, string> = {};
  if (projectIdFromUrl) {
    queryParams.projectId = projectIdFromUrl;
  }

  const { data: rfis = [], isLoading } = useQuery<Rfi[]>({
    queryKey: ["/api/rfis", queryParams],
    queryFn: async () => {
      const params = new URLSearchParams(queryParams);
      const queryString = params.toString();
      const url = queryString ? `/api/rfis?${queryString}` : "/api/rfis";
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) {
        throw new Error(`${response.status}: ${response.statusText}`);
      }
      return response.json();
    },
  });

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });


  const getProject = (projectId: string) => {
    return projects.find((p) => p.id === projectId);
  };

  const currentProject = projectIdFromUrl ? getProject(projectIdFromUrl) : null;

  const getNavigationPath = (path: string) => {
    return projectIdFromUrl ? `/projects/${projectIdFromUrl}${path}` : path;
  };

  const filteredRFIs = useMemo(() => {
    return rfis.filter((rfi) => {
      const matchesSearch =
        searchQuery === "" ||
        rfi.subject.toLowerCase().includes(searchQuery.toLowerCase()) ||
        rfi.rfiNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
        rfi.directedToName?.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesStatus =
        statusFilter === "all" || rfi.status === statusFilter;

      return matchesSearch && matchesStatus;
    });
  }, [rfis, searchQuery, statusFilter]);

  // Status tabs — "all" hardcoded + every status returned by useRfiStatusOptions().
  const statusTabs = useMemo(() => {
    const tabs: { key: string; label: string }[] = [{ key: "all", label: "All" }];
    statusOptions.forEach((option) => {
      tabs.push({ key: option.key, label: option.name });
    });
    return tabs;
  }, [statusOptions]);

  // Per-status counts (memoised) — total in "all".
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: rfis.length };
    statusTabs.forEach((tab) => {
      if (tab.key === "all") return;
      counts[tab.key] = rfis.filter((r) => r.status === tab.key).length;
    });
    return counts;
  }, [rfis, statusTabs]);

  const handleRowClick = (rfiId: string) => {
    if (projectIdFromUrl) {
      setLocation(`/projects/${projectIdFromUrl}/rfis/${rfiId}`);
    } else {
      setLocation(`/rfis/${rfiId}`);
    }
  };

  const getPriorityBadge = (priority: string) => {
    const config: Record<string, { color: string; label: string }> = {
      low: { color: "bg-muted text-foreground", label: "Low" },
      normal: { color: "bg-status-info-bg text-status-info", label: "Normal" },
      high: { color: "bg-status-warning-bg text-status-warning", label: "High" },
      urgent: { color: "bg-status-danger-bg text-status-danger", label: "Urgent" },
    };
    const { color, label } = config[priority] || config.normal;
    return <Badge className={color}>{label}</Badge>;
  };

  // ── DataTable column defs ───────────────────────────────────────────────
  const rfiColumns = useMemo<ColumnDef<Rfi, unknown>[]>(() => {
    const cols: (ColumnDef<Rfi, unknown> & { meta?: DataTableColumnMeta })[] = [
      {
        id: "rfiNumber",
        header: "RFI Number",
        accessorFn: (r) => r.rfiNumber || "",
        cell: ({ row }) => (
          <div className="flex items-center gap-2 font-medium min-w-0" data-testid={`cell-number-${row.original.id}`}>
            <HelpCircle className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span className="truncate">{row.original.rfiNumber}</span>
          </div>
        ),
        size: 140,
        meta: { defaultWidth: 140, headerLabel: "RFI Number" },
      },
      {
        id: "subject",
        header: "Subject",
        accessorFn: (r) => r.subject || "",
        cell: ({ row }) => (
          <div className="flex items-center gap-2 min-w-0" data-testid={`cell-subject-${row.original.id}`}>
            <span className="font-medium truncate shrink-0 max-w-full">{row.original.subject}</span>
            {row.original.question && (
              <span className="text-muted-foreground truncate">{row.original.question}</span>
            )}
          </div>
        ),
        size: 260,
        meta: { defaultWidth: 320, flex: true, headerLabel: "Subject" },
      },
    ];

    if (!projectIdFromUrl) {
      cols.push({
        id: "project",
        header: "Project",
        accessorFn: (r) => getProject(r.projectId)?.name || "",
        cell: ({ row }) => {
          const project = getProject(row.original.projectId);
          if (!project) return <Dash />;
          return (
            <div className="flex items-center gap-2" data-testid={`cell-project-${row.original.id}`}>
              <ProjectIcon icon={project.icon} color={project.color} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{project.name}</span>
            </div>
          );
        },
        size: 160,
        meta: { defaultWidth: 160, headerLabel: "Project" },
      });
    }

    cols.push(
      {
        id: "directedTo",
        header: "Directed To",
        accessorFn: (r) => r.directedToName || "",
        cell: ({ row }) => (
          <div className="flex items-center gap-2" data-testid={`cell-directed-${row.original.id}`}>
            <Users className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="truncate">{row.original.directedToName || <Dash />}</span>
          </div>
        ),
        size: 160,
        meta: { defaultWidth: 160, headerLabel: "Directed To" },
      },
      {
        id: "dueDate",
        header: "Due Date",
        accessorFn: (r) => (r.dueDate ? new Date(r.dueDate).getTime() : 0),
        cell: ({ row }) => {
          const rfi = row.original;
          const isOverdue =
            rfi.dueDate &&
            isPast(new Date(rfi.dueDate)) &&
            rfi.status !== "closed" &&
            rfi.status !== "answered";
          if (!rfi.dueDate) {
            return <Dash />;
          }
          return (
            <div
              className={`flex items-center gap-1 ${isOverdue ? "text-destructive" : ""}`}
              data-testid={`cell-due-${rfi.id}`}
            >
              {isOverdue && <AlertCircle className="h-3.5 w-3.5" />}
              {format(new Date(rfi.dueDate), "MMM d, yyyy")}
            </div>
          );
        },
        size: 130,
        meta: { defaultWidth: 130, headerLabel: "Due Date" },
      },
      {
        id: "priority",
        header: "Priority",
        accessorFn: (r) => r.priority || "normal",
        cell: ({ row }) => (
          <span data-testid={`cell-priority-${row.original.id}`}>
            {getPriorityBadge(row.original.priority || "normal")}
          </span>
        ),
        size: 100,
        meta: { defaultWidth: 100, headerLabel: "Priority" },
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (r) => r.status || "",
        cell: ({ row }) => {
          const statusInfo = getStatusInfo(row.original.status);
          return (
            <Badge
              style={{ backgroundColor: statusInfo.color, color: "#fff" }}
              data-testid={`cell-status-${row.original.id}`}
            >
              {statusInfo.name}
            </Badge>
          );
        },
        size: 110,
        meta: { defaultWidth: 110, headerLabel: "Status" },
      },
      {
        id: "createdAt",
        header: "Created",
        accessorFn: (r) => (r.createdAt ? new Date(r.createdAt).getTime() : 0),
        cell: ({ row }) => (
          <span className="text-muted-foreground" data-testid={`cell-created-${row.original.id}`}>
            {format(new Date(row.original.createdAt), "MMM d, yyyy")}
          </span>
        ),
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Created" },
      },
    );

    return cols;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdFromUrl, projects, getStatusInfo]);

  const isMobile = useIsMobile();
  const tableColumns = useMemo(
    () => fromColumnDefs(rfiColumns).map((c) =>
      c.id === "status" ? { ...c, groupedBy: "status" } : c.id === "project" ? { ...c, groupedBy: "project" } : c),
    [rfiColumns],
  );
  const groups = useMemo<MoradaGroupOption<Rfi>[]>(() => {
    const g: MoradaGroupOption<Rfi>[] = [
      {
        id: "status", label: "Status", icon: CircleDot, key: (r) => r.status || "draft",
        groupLabel: (k) => getStatusInfo(k).name, allKeys: () => statusOptions.map((o) => o.key),
      },
      {
        id: "priority", label: "Priority", icon: Flag, key: (r) => r.priority || "normal",
        groupLabel: (k) => k.charAt(0).toUpperCase() + k.slice(1), allKeys: () => ["urgent", "high", "normal", "low"],
      },
      { id: "directedTo", label: "Directed to", icon: Users, key: (r) => r.directedToName || "", groupLabel: (k) => k || "Not directed" },
    ];
    if (!projectIdFromUrl) {
      g.splice(1, 0, { id: "project", label: "Project", icon: FolderOpen, key: (r) => r.projectId, groupLabel: (k) => getProject(k)?.name ?? "Unknown project" });
    }
    return g;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdFromUrl, projects, statusOptions, getStatusInfo]);
  const sorts = useMemo<MoradaSortOption<Rfi>[]>(() => [
    {
      id: "number", label: "RFI number", icon: Hash, columnId: "rfiNumber",
      compare: (a, b) => (a.rfiNumber || "").localeCompare(b.rfiNumber || "", undefined, { numeric: true }),
    },
    {
      id: "due", label: "Due soonest", icon: CalendarClock, columnId: "dueDate",
      // Undated RFIs last.
      compare: (a, b) => (a.dueDate ? new Date(a.dueDate).getTime() : Infinity) - (b.dueDate ? new Date(b.dueDate).getTime() : Infinity),
    },
    {
      id: "newest", label: "Newest first", icon: Clock, descending: true, columnId: "createdAt",
      compare: (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    },
  ], []);
  const state = useMoradaTableState({
    storageKey: "rfis",
    viewKey: statusFilter,
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "newest",
    legacyScope: "rfis",
    legacyConfigKey: "rfis-column-config-v1",
  });

  const viewTabs = statusTabs.map((t) => ({ id: t.key, label: t.label, count: statusCounts[t.key] ?? 0 }));
  const create = () => setLocation(getNavigationPath("/rfis/new"));

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-rfis">
      {!embedded && (
        <MoradaPageHeader
          crumbs={[projectIdFromUrl && currentProject
            ? { label: currentProject.name, href: `/projects/${projectIdFromUrl}` }
            : { label: "All projects" }]}
          title="RFIs"
          count={rfis.length}
          subtitle="Questions to architects, engineers and clients, and their answers."
        />
      )}
      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={searchQuery}
        onSearch={setSearchQuery}
        searchPlaceholder="Search RFIs"
        testIdPrefix="rfis"
        className={isMobile ? (embedded ? "pt-3" : undefined) : embedded ? "px-8 pt-2" : "px-8"}
        left={<MoradaViewTabs tabs={viewTabs} active={statusFilter} onChange={setStatusFilter} />}
        actions={
          <ToolbarPrimaryButton icon={Plus} onClick={create} data-testid="button-create-rfi">
            New RFI
          </ToolbarPrimaryButton>
        }
      />
      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"}>
        <MoradaDataTable
          rows={filteredRFIs}
          rowKey={(r) => r.id}
          columns={tableColumns}
          state={state}
          groups={groups}
          sorts={sorts}
          testId="rfis-table"
          onRowClick={(r) => handleRowClick(r.id)}
          hoverActions={(r) => (
            <button type="button" className={HOVER_PILL} onClick={() => handleRowClick(r.id)} data-testid={`button-open-rfi-${r.id}`}>
              <ExternalLink className="h-3 w-3" />Open
            </button>
          )}
          onAdd={create}
          addLabel="New RFI"
          mobileCard={{
            icon: () => <HelpCircle className="h-4 w-4 text-muted-foreground" />,
            title: (r) => <span>{r.rfiNumber} · {r.subject}</span>,
            meta: (r) => (
              <span className="truncate">
                {[getStatusInfo(r.status).name, r.directedToName, r.dueDate ? `Due ${format(new Date(r.dueDate), "d MMM")}` : null]
                  .filter(Boolean).join(" · ")}
              </span>
            ),
          }}
          emptyState={isLoading ? "Loading RFIs…" : searchQuery || statusFilter !== "all" ? "No RFIs match." : (
            <EmptyState
              variant="inline"
              icon={HelpCircle}
              title="No Requests for Information yet"
              description="Create RFIs to request clarification from architects, engineers, clients, or other stakeholders on your projects."
              action={{ label: "Create New RFI", onClick: create, icon: Plus, "data-testid": "button-create-rfi-empty" }}
              className="py-10"
            />
          )}
        />
      </div>
    </div>
  );
}
