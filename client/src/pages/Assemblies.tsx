import { NameFirstDialog } from "@/components/documents/NameFirstDialog";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Layers, Plus } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDate } from "@/lib/formatters";
import { PageToolbar, ToolbarSearchInput, ToolbarPrimaryButton } from "@/components/layout/PageToolbar";
import {
  MoradaDataTable, MoradaSwitch, useMoradaTableState,
  type MoradaColumn, type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { assemblyRateText, useCostCodeLabels } from "@/components/assemblies/assemblyLabels";
import type { AssemblyWithComponents } from "@shared/schema";

/**
 * Assemblies — company recipes that drop into an estimate as one line with
 * their components underneath (shared/assemblies.ts). Lives under Templates.
 * Assemblies r1 (frame C): PageToolbar + a borderless MoradaDataTable.
 */
export default function Assemblies() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const costCodeLabels = useCostCodeLabels();

  // Same key as the estimate's search (includeArchived false), so the list and
  // the typeahead share one copy.
  const { data: assemblies = [], isLoading } = useQuery<AssemblyWithComponents[]>({
    queryKey: ["/api/assemblies", { includeArchived: showArchived }],
    queryFn: () => apiRequest(`/api/assemblies${showArchived ? "?includeArchived=true" : ""}`, "GET"),
  });

  const [adding, setAdding] = useState(false);
  const create = useMutation({
    // No unit sent: the server starts it on the company's first estimate unit.
    mutationFn: (name: string) => apiRequest("/api/assemblies", "POST", { name, components: [] }) as Promise<AssemblyWithComponents>,
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["/api/assemblies"] });
      navigate(`/assemblies/${created.id}?edit=1`);
    },
    onError: (e: Error) => toast({ title: "Couldn't create the assembly", description: e.message, variant: "destructive" }),
  });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return assemblies;
    return assemblies.filter((a) =>
      a.name.toLowerCase().includes(q) ||
      (a.description ?? "").toLowerCase().includes(q) ||
      a.components.some((c) => c.name.toLowerCase().includes(q)),
    );
  }, [assemblies, search]);

  const columns = useMemo<MoradaColumn<AssemblyWithComponents>[]>(() => [
    {
      id: "name",
      label: "Assembly",
      width: "flex",
      minWidth: 220,
      primary: true,
      sortValue: (a) => a.name.toLowerCase(),
      cell: (a) => (
        <span className="flex min-w-0 items-center gap-1.5">
          <Layers className="h-3.5 w-3.5 flex-shrink-0 text-[#898680]" />
          <span className="truncate font-medium text-foreground" data-testid={`text-assembly-name-${a.id}`}>{a.name}</span>
          <span className="flex-shrink-0 rounded bg-[#F6F3EE] px-1 text-[10px] leading-[16px] text-[#6B6561] dark:bg-[#24221F] dark:text-[#A39E98]">v{a.version}</span>
          {a.isArchived && (
            <span className="flex-shrink-0 rounded bg-muted px-1 text-[10px] leading-[16px] text-muted-foreground">Archived</span>
          )}
        </span>
      ),
    },
    { id: "unit", label: "Unit", width: 80, sortValue: (a) => a.unitType, cell: (a) => <span className="text-muted-foreground">{a.unitType}</span> },
    {
      id: "components", label: "Components", width: 110, align: "right",
      sortValue: (a) => a.components.length,
      cell: (a) => <span className="tabular-nums">{a.components.length}</span>,
    },
    {
      id: "rate", label: "Rate", width: 250, align: "right",
      cell: (a) => {
        const { rate, fixed } = assemblyRateText(a.components, a.inputs, a.unitType);
        return (
          <span className="tabular-nums" data-testid={`text-assembly-rate-${a.id}`}>
            {rate}{fixed && <span className="text-muted-foreground"> {fixed}</span>}
          </span>
        );
      },
    },
    {
      id: "costCode", label: "Default cost code", width: 200,
      cell: (a) => {
        const label = a.costCodeId ? costCodeLabels.get(a.costCodeId) : null;
        return label ? <span className="truncate">{label}</span> : <span className="text-[#898680]">—</span>;
      },
    },
    {
      id: "updated", label: "Updated", width: 120,
      sortValue: (a) => (a.updatedAt ? new Date(a.updatedAt) : null),
      cell: (a) => <span className="text-muted-foreground">{formatDate(a.updatedAt)}</span>,
    },
  ], [costCodeLabels]);

  const groups = useMemo<MoradaGroupOption<AssemblyWithComponents>[]>(() => [], []);
  const sorts = useMemo<MoradaSortOption<AssemblyWithComponents>[]>(() => [
    { id: "name", label: "Name A–Z", compare: (a, b) => a.name.localeCompare(b.name), columnId: "name" },
  ], []);
  const state = useMoradaTableState({
    storageKey: "assemblies",
    viewKey: showArchived ? "archived" : "active",
    columns,
    defaultGroupBy: "none",
    defaultSortBy: "name",
  });

  const empty = assemblies.length === 0;
  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="page-assemblies">
      <PageToolbar
        search={
          <ToolbarSearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search assemblies…"
            testId="input-search-assemblies"
          />
        }
        right={
          <label className="flex items-center gap-1.5 whitespace-nowrap px-1 text-xs text-muted-foreground">
            <MoradaSwitch checked={showArchived} onChange={setShowArchived} label="Show archived" testId="button-toggle-archived" />
            {!isMobile && "Archived"}
          </label>
        }
        action={
          <ToolbarPrimaryButton icon={Plus} onClick={() => setAdding(true)} data-testid="button-new-assembly">
            {isMobile ? "New" : "New assembly"}
          </ToolbarPrimaryButton>
        }
      />

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
        {isLoading ? (
          <div className="space-y-2 p-3" data-testid="assemblies-loading">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 w-full" />)}
          </div>
        ) : (
          <MoradaDataTable
            rows={rows}
            rowKey={(a) => a.id}
            columns={columns}
            state={state}
            groups={groups}
            sorts={sorts}
            testId="assemblies-table"
            rowMuted={(a) => a.isArchived}
            onRowClick={(a) => navigate(`/assemblies/${a.id}`)}
            mobileCard={{
              icon: () => <Layers className="h-4 w-4 text-[#898680]" />,
              title: (a) => a.name,
              meta: (a) => (
                <span className="truncate">
                  {assemblyRateText(a.components, a.inputs, a.unitType).rate} · {a.components.length} component{a.components.length === 1 ? "" : "s"}
                </span>
              ),
              trailing: (a) => <span className="text-[11px] text-muted-foreground">v{a.version}</span>,
            }}
            emptyState={
              <div className="mx-auto flex max-w-md flex-col items-center px-6 py-12 text-center" data-testid="assemblies-empty">
                <Layers className="mb-3 h-9 w-9 text-[#898680]/60" />
                <div className="text-sm font-medium text-foreground">
                  {empty ? (showArchived ? "No assemblies" : "No assemblies yet") : "Nothing matches"}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {empty
                    ? "An assembly is one estimate line — a stud wall per lm, a slab per m² — that brings its materials, labour and hire with it. Set its quantity and they all follow."
                    : "Try a different search."}
                </p>
                {empty && !showArchived && (
                  <ToolbarPrimaryButton icon={Plus} className="mt-4" onClick={() => setAdding(true)} data-testid="button-new-assembly-empty">
                    New assembly
                  </ToolbarPrimaryButton>
                )}
              </div>
            }
          />
        )}
      </div>
      <NameFirstDialog
        open={adding} onOpenChange={setAdding} title="New assembly" placeholder="e.g. 90mm stud wall"
        pending={create.isPending} onCreate={(name) => create.mutate(name)} testId="new-assembly"
      />
    </div>
  );
}
