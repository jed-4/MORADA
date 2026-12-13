import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQueries, useQuery } from "@tanstack/react-query";
import { type ColumnDef } from "@tanstack/react-table";
import { AlertCircle, ArrowDownAZ, CircleDot, DollarSign, User } from "lucide-react";
import type { DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable,
  MoradaTableToolbar,
  Dash,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/formatters";
import type { ContractMetrics } from "@shared/projectMetrics";

interface Project {
  id: string;
  name: string;
  clientName?: string | null;
  projectStatus: string | null;
  projectSubStatus?: string | null;
  currentSystemPhase?: string | null;
  isBusiness?: boolean;
}

export interface ProjectInfoRow {
  id: string;
  name: string;
  clientName: string | null;
  projectStatus: string | null;
  projectSubStatus: string | null;
  currentSystemPhase: string | null;
  metrics: ContractMetrics | null;
  metricsLoading: boolean;
  metricsError: boolean;
}

// ── Column registry ─────────────────────────────────────────────────────────
// Add new columns here and they automatically become available in the table
// (visibility / order / widths saved by MoradaDataTable, under Properties).
type ProjectInfoColumn = ColumnDef<ProjectInfoRow, unknown> & {
  meta: DataTableColumnMeta;
};

const humanise = (s: string) =>
  s.replace(/_/g, " ").replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const moneyCell = (row: ProjectInfoRow, value: number | null | undefined) => {
  if (row.metricsLoading) {
    return <span className="text-muted-foreground/40 text-xs">…</span>;
  }
  if (row.metricsError) {
    return (
      <span className="inline-flex items-center gap-1 text-destructive text-xs" title="Failed to load">
        <AlertCircle className="h-3 w-3" /> error
      </span>
    );
  }
  return <span className="tabular-nums">{formatCurrency(value ?? null)}</span>;
};

export const PROJECT_INFO_COLUMN_REGISTRY: ProjectInfoColumn[] = [
  {
    id: "name",
    header: "Project",
    accessorFn: (r) => r.name,
    cell: ({ row }) => (
      // The whole row opens the project, so the name is plain text (a link inside a
      // clickable row nested <a> in <a>).
      <span className="font-medium truncate" data-testid={`link-project-${row.original.id}`}>
        {row.original.name}
      </span>
    ),
    size: 280,
    meta: { defaultWidth: 280, flex: true, headerLabel: "Project" },
  },
  {
    id: "client",
    header: "Client",
    accessorFn: (r) => r.clientName ?? "",
    cell: ({ row }) =>
      row.original.clientName ? (
        <span
          className="flex items-center gap-1.5 min-w-0"
          data-testid={`text-client-${row.original.id}`}
        >
          <User className="h-3 w-3 text-muted-foreground shrink-0" />
          <span className="truncate">{row.original.clientName}</span>
        </span>
      ) : (
        <Dash />
      ),
    size: 180,
    meta: { defaultWidth: 180, headerLabel: "Client" },
  },
  {
    id: "status",
    header: "Status",
    accessorFn: (r) => r.projectStatus ?? "",
    cell: ({ row }) =>
      row.original.projectStatus ? (
        <Badge variant="secondary" className="text-data">
          {humanise(row.original.projectStatus)}
        </Badge>
      ) : (
        <Dash />
      ),
    size: 150,
    meta: { defaultWidth: 150, headerLabel: "Status" },
  },
  {
    id: "phase",
    header: "Phase",
    accessorFn: (r) => r.currentSystemPhase ?? r.projectSubStatus ?? "",
    cell: ({ row }) => {
      const value = row.original.currentSystemPhase ?? row.original.projectSubStatus;
      return value ? (
        <Badge variant="outline" className="text-data">
          {humanise(value)}
        </Badge>
      ) : (
        <Dash />
      );
    },
    size: 170,
    meta: { defaultWidth: 170, headerLabel: "Phase / Sub-status" },
  },
  {
    id: "contractExGst",
    header: "Contract Price (ex GST)",
    accessorFn: (r) => r.metrics?.originalContractPriceExGstCents ?? 0,
    cell: ({ row }) => moneyCell(row.original, row.original.metrics?.originalContractPriceExGstCents),
    size: 170,
    meta: { defaultWidth: 170, align: "right", headerLabel: "Contract (ex GST)" },
  },
  {
    id: "contractIncGst",
    header: "Contract Price (inc GST)",
    accessorFn: (r) => r.metrics?.originalContractPriceIncGstCents ?? 0,
    cell: ({ row }) => moneyCell(row.original, row.original.metrics?.originalContractPriceIncGstCents),
    size: 170,
    meta: { defaultWidth: 170, align: "right", headerLabel: "Contract (inc GST)" },
  },
  {
    id: "revisedExGst",
    header: "Revised Contract (ex GST)",
    accessorFn: (r) => r.metrics?.revisedContractPriceExGstCents ?? 0,
    cell: ({ row }) => moneyCell(row.original, row.original.metrics?.revisedContractPriceExGstCents),
    size: 180,
    meta: { defaultWidth: 180, align: "right", headerLabel: "Revised (ex GST)" },
  },
  {
    id: "revisedIncGst",
    header: "Revised Contract (inc GST)",
    accessorFn: (r) => r.metrics?.revisedContractPriceIncGstCents ?? 0,
    cell: ({ row }) => moneyCell(row.original, row.original.metrics?.revisedContractPriceIncGstCents),
    size: 180,
    meta: { defaultWidth: 180, align: "right", headerLabel: "Revised (inc GST)" },
  },
];

// ── Tab ─────────────────────────────────────────────────────────────────────

export default function ProjectInfoTab() {
  const {
    data: projects = [],
    isLoading: projectsLoading,
    isError: projectsError,
    error: projectsErrorObj,
  } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
    queryFn: () =>
      fetch("/api/projects", { credentials: "include" }).then((r) => {
        if (!r.ok) throw new Error("Failed to load projects");
        return r.json();
      }),
  });

  const clientProjects = useMemo(
    () => projects.filter((p) => !p.isBusiness),
    [projects],
  );

  // One query per project for the centralised contract-metrics endpoint.
  // Cheap to fan out and benefits from per-project caching across pages.
  const metricsQueries = useQueries({
    queries: clientProjects.map((p) => ({
      queryKey: ["/api/projects", p.id, "contract-metrics"] as const,
      queryFn: () =>
        fetch(`/api/projects/${p.id}/contract-metrics`, { credentials: "include" }).then((r) => {
          if (!r.ok) throw new Error("Failed to load contract metrics");
          return r.json() as Promise<ContractMetrics>;
        }),
      staleTime: 60_000,
    })),
  });

  const rows = useMemo<ProjectInfoRow[]>(
    () =>
      clientProjects.map((p, idx) => {
        const q = metricsQueries[idx];
        return {
          id: p.id,
          name: p.name,
          clientName: p.clientName ?? null,
          projectStatus: p.projectStatus,
          projectSubStatus: p.projectSubStatus ?? null,
          currentSystemPhase: p.currentSystemPhase ?? null,
          metrics: q?.data ?? null,
          metricsLoading: q?.isLoading ?? false,
          metricsError: q?.isError ?? false,
        };
      }),
    [clientProjects, metricsQueries],
  );

  const [, navigate] = useLocation();
  const isMobile = useIsMobile();
  const [search, setSearch] = useState("");
  const tableColumns = useMemo(
    () => fromColumnDefs(PROJECT_INFO_COLUMN_REGISTRY).map((c) => (c.id === "status" ? { ...c, groupedBy: "status" } : c)),
    [],
  );
  const groups = useMemo<MoradaGroupOption<ProjectInfoRow>[]>(() => [
    { id: "status", label: "Status", icon: CircleDot, key: (r) => r.projectStatus || "__none__", groupLabel: (k) => (k === "__none__" ? "No status" : humanise(k)) },
    { id: "client", label: "Client", icon: User, key: (r) => r.clientName || "__none__", groupLabel: (k) => (k === "__none__" ? "No client" : k) },
  ], []);
  const sorts = useMemo<MoradaSortOption<ProjectInfoRow>[]>(() => [
    { id: "name", label: "Name A–Z", icon: ArrowDownAZ, compare: (a, b) => a.name.localeCompare(b.name), columnId: "name" },
    {
      id: "contract", label: "Biggest contract", icon: DollarSign, descending: true, columnId: "contractIncGst",
      compare: (a, b) => (b.metrics?.originalContractPriceIncGstCents ?? 0) - (a.metrics?.originalContractPriceIncGstCents ?? 0),
    },
  ], []);
  const state = useMoradaTableState({
    storageKey: "business-metrics-project-info",
    viewKey: "all",
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "name",
    legacyScope: "business-metrics-project-info",
  });
  const q = search.trim().toLowerCase();
  const shown = useMemo(
    () => (q ? rows.filter((r) => [r.name, r.clientName].some((v) => v?.toLowerCase().includes(q))) : rows),
    [rows, q],
  );

  if (projectsError) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div
          className="flex items-center gap-2 text-sm text-destructive"
          data-testid="error-project-info"
        >
          <AlertCircle className="h-4 w-4" />
          {projectsErrorObj instanceof Error
            ? projectsErrorObj.message
            : "Failed to load projects."}
        </div>
      </div>
    );
  }

  return (
    <div className="mdt-scope flex flex-col h-full min-h-0 bg-card">
      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search projects"
        testIdPrefix="project-info"
        className={isMobile ? "pt-3" : "px-8 pt-2"}
      />
      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"}>
        <MoradaDataTable
          rows={shown}
          rowKey={(r) => r.id}
          columns={tableColumns}
          state={state}
          groups={groups}
          sorts={sorts}
          testId="project-info-table"
          onRowClick={(r) => navigate(`/projects/${r.id}`)}
          mobileCard={{
            title: (r) => r.name,
            meta: (r) => (
              <span className="truncate">
                {[r.projectStatus ? humanise(r.projectStatus) : null, r.clientName,
                  r.metrics ? formatCurrency(r.metrics.originalContractPriceIncGstCents ?? null) : null]
                  .filter(Boolean).join(" · ")}
              </span>
            ),
          }}
          emptyState={projectsLoading ? "Loading projects…" : q ? "No projects match your search." : "No projects yet."}
        />
      </div>
    </div>
  );
}
