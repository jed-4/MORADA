import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { type ColumnDef } from "@tanstack/react-table";
import { AlarmClock, Archive, ArrowDownAZ, CircleDot, ExternalLink, Loader2, Plus, Truck, User } from "lucide-react";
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
import { AssetDetail } from "@/components/assets/AssetDetail";
import { AssetDialog } from "@/components/assets/AssetDialogs";
import {
  ASSETS_KEY,
  ASSIGNABLE_USERS_KEY,
  DueChip,
  meter,
  relativeDays,
  shortDate,
  type AssignableUser,
} from "@/components/assets/assetsShared";
import { Badge } from "@/components/ui/badge";
import { usePermission } from "@/hooks/use-permission";
import type { AssetListRow } from "@shared/schema";
import {
  ASSET_GROUPS,
  ASSET_STATUS_LABELS,
  ASSET_TYPE_LABELS,
  assetDueSummary,
  isHeavyVehicle,
  todayKey,
  METER_UNIT,
  type MeterType,
  type AssetDueSummary,
  type AssetStatus,
  type AssetGroupId,
  type AssetType,
} from "@shared/assets";

type Row = AssetListRow & { due: AssetDueSummary };
type TypeFilter = "all" | AssetGroupId;

const GROUP_BY = {
  key: (r: Row) => groupOf(r.assetType),
  order: ASSET_GROUPS.map((g) => g.id) as string[],
  label: (id: string) => ASSET_GROUPS.find((g) => g.id === id)?.label ?? id,
};

const groupOf = (type: string) => ASSET_GROUPS.find((g) => (g.types as readonly string[]).includes(type))?.id ?? "equipment";

const INACTIVE: string[] = ["archived", "sold"];

export default function BusinessAssets() {
  const [location, navigate] = useLocation();
  const detailId = location.match(/^\/business\/assets\/([^/]+)/)?.[1];
  if (detailId) return <AssetDetail assetId={detailId} />;
  return <AssetRegister onOpen={(id) => navigate(`/business/assets/${id}`)} />;
}

function AssetRegister({ onOpen }: { onOpen: (id: string) => void }) {
  const canAdd = usePermission("business.assets", "add");
  const isMobile = useIsMobile();
  const { data: assets = [], isLoading, error } = useQuery<AssetListRow[]>({ queryKey: ASSETS_KEY });
  const { data: people = [] } = useQuery<AssignableUser[]>({ queryKey: ASSIGNABLE_USERS_KEY });
  const [adding, setAdding] = useState(false);

  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [showInactive, setShowInactive] = useState(false);
  const [search, setSearch] = useState("");

  const today = todayKey();
  const nameOf = (id: string | null) => (id ? people.find((p) => p.id === id)?.displayName ?? "Former team member" : null);

  const withDue = useMemo<Row[]>(
    () =>
      assets.map((a) => ({
        ...a,
        // An archived or sold asset has nothing due, whatever its rows say.
        due: INACTIVE.includes(a.status)
          ? { state: "ok", overdue: 0, dueSoon: 0, next: null }
          : assetDueSummary(a, a.complianceItems, a.serviceSchedules, today),
      })),
    [assets, today],
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return withDue
      .filter((a) => showInactive || !INACTIVE.includes(a.status))
      .filter((a) => typeFilter === "all" || groupOf(a.assetType) === typeFilter)
      .filter((a) => !q || [a.name, a.rego, a.make, a.model, a.vin, nameOf(a.assignedUserId)].some((v) => v?.toLowerCase().includes(q)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withDue, showInactive, typeFilter, search, people]);

  const groupCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const a of withDue) if (showInactive || !INACTIVE.includes(a.status)) c[groupOf(a.assetType)] = (c[groupOf(a.assetType)] ?? 0) + 1;
    return c;
  }, [withDue, showInactive]);


  const columns = useMemo<ColumnDef<Row, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Asset",
        accessorFn: (r) => r.name,
        cell: ({ row }) => {
          const a = row.original;
          const sub = [a.year, a.make, a.model].filter(Boolean).join(" ");
          return (
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-medium truncate">{a.name}</span>
              {sub && sub !== a.name && <span className="text-muted-foreground truncate">{sub}</span>}
            </div>
          );
        },
        size: 240,
        meta: { defaultWidth: 240, headerLabel: "Asset", flex: true } satisfies DataTableColumnMeta,
      },
      {
        id: "rego",
        header: "Rego",
        accessorFn: (r) => r.rego ?? "",
        cell: ({ row }) => (
          <span className="font-mono">
            {row.original.rego ?? <Dash />}
          </span>
        ),
        size: 110,
        meta: { defaultWidth: 110, headerLabel: "Rego" } satisfies DataTableColumnMeta,
      },
      {
        id: "group",
        header: "Group",
        accessorFn: (r) => GROUP_BY.label(groupOf(r.assetType)),
        cell: ({ row }) => <span className="truncate">{GROUP_BY.label(groupOf(row.original.assetType))}</span>,
        meta: { defaultWidth: 130, headerLabel: "Group" } satisfies DataTableColumnMeta,
      },
      {
        id: "type",
        header: "Type",
        accessorFn: (r) => r.assetType,
        cell: ({ row }) => (
          <span className="truncate">
            {ASSET_TYPE_LABELS[row.original.assetType as AssetType] ?? row.original.assetType}
            {isHeavyVehicle(row.original.gvmKg) && <span className="text-muted-foreground"> · heavy</span>}
          </span>
        ),
        size: 110,
        meta: { defaultWidth: 110, headerLabel: "Type" } satisfies DataTableColumnMeta,
      },
      {
        id: "assigned",
        header: "Assigned to",
        accessorFn: (r) => nameOf(r.assignedUserId) ?? "",
        cell: ({ row }) => <span className="truncate">{nameOf(row.original.assignedUserId) ?? <span className="text-muted-foreground">Pool</span>}</span>,
        size: 150,
        meta: { defaultWidth: 150, headerLabel: "Assigned to" } satisfies DataTableColumnMeta,
      },
      {
        id: "meter",
        header: "Meter",
        accessorFn: (r) => r.currentMeter ?? -1,
        cell: ({ row }) => <span className="tabular-nums">{meter(row.original.currentMeter, row.original.meterType)}</span>,
        size: 110,
        meta: { defaultWidth: 110, align: "right", headerLabel: "Meter" } satisfies DataTableColumnMeta,
      },
      {
        id: "due",
        header: "Next due",
        enableSorting: false,
        cell: ({ row }) => {
          const n = row.original.due.next;
          if (!n) return <span className="text-muted-foreground">Nothing set</span>;
          return (
            <div className="flex items-center gap-2 h-full min-w-0">
              <DueChip state={n.state}>{n.state === "ok" ? "OK" : n.state === "overdue" ? "Overdue" : "Due soon"}</DueChip>
              <span className="truncate">
                {n.label}
                <span className="text-muted-foreground">
                  {" "}
                  {n.drivenBy === "meter" && n.meterLeft != null
                    ? n.meterLeft < 0
                      ? `${(-n.meterLeft).toLocaleString("en-AU")} ${METER_UNIT[row.original.meterType as MeterType] ?? ""} over`
                      : `${n.meterLeft.toLocaleString("en-AU")} ${METER_UNIT[row.original.meterType as MeterType] ?? ""} to go`
                    : n.daysLeft != null
                      ? `${relativeDays(n.daysLeft)} · ${shortDate(n.dueDate)}`
                      : ""}
                </span>
              </span>
            </div>
          );
        },
        size: 280,
        meta: { defaultWidth: 280, headerLabel: "Next due" } satisfies DataTableColumnMeta,
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (r) => r.status,
        cell: ({ row }) => (
          <Badge variant={row.original.status === "off_road" ? "destructive" : "secondary"} className="text-[11px] no-default-active-elevate">
            {ASSET_STATUS_LABELS[row.original.status as AssetStatus] ?? row.original.status}
          </Badge>
        ),
        size: 100,
        meta: { defaultWidth: 100, headerLabel: "Status" } satisfies DataTableColumnMeta,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [people],
  );

  const tableColumns = useMemo(
    () => fromColumnDefs(columns).map((c) => (c.id === "group" ? { ...c, groupedBy: "group" } : c.id === "status" ? { ...c, groupedBy: "status" } : c)),
    [columns],
  );
  const groups = useMemo<MoradaGroupOption<Row>[]>(() => [
    // One list, with Vehicles (and trailers), Plant, Equipment sections — as it always was.
    { id: "group", label: "Group", icon: Truck, key: GROUP_BY.key, groupLabel: GROUP_BY.label, allKeys: () => GROUP_BY.order },
    {
      id: "status", label: "Status", icon: CircleDot, key: (r) => r.status,
      groupLabel: (k) => ASSET_STATUS_LABELS[k as AssetStatus] ?? k,
    },
    {
      id: "assigned", label: "Assigned to", icon: User, key: (r) => r.assignedUserId ?? "__pool__",
      groupLabel: (k) => (k === "__pool__" ? "Pool" : nameOf(k) ?? "Former team member"),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [people]);
  const sorts = useMemo<MoradaSortOption<Row>[]>(() => {
    const rank = { overdue: 0, due_soon: 1, ok: 2 } as const;
    return [
      // Overdue first, then due soon, then A–Z.
      { id: "due", label: "Due first", icon: AlarmClock, compare: (a, b) => rank[a.due.state] - rank[b.due.state] || a.name.localeCompare(b.name) },
      { id: "name", label: "Name A–Z", icon: ArrowDownAZ, compare: (a, b) => a.name.localeCompare(b.name), columnId: "name" },
    ];
  }, []);
  const state = useMoradaTableState({
    storageKey: "business-assets",
    viewKey: typeFilter,
    columns: tableColumns,
    defaultGroupBy: "group",
    defaultSortBy: "due",
    legacyScope: "business-assets",
  });

  if (isLoading) {
    return <div className="flex items-center justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
  }
  if (error) return <p className="py-16 text-center text-sm text-muted-foreground">Couldn't load the asset register.</p>;

  const typeTabs = [
    { id: "all", label: "All", count: ASSET_GROUPS.reduce((n, g) => n + (groupCounts[g.id] ?? 0), 0) },
    ...ASSET_GROUPS.filter((g) => groupCounts[g.id] || typeFilter === g.id).map((g) => ({ id: g.id as string, label: g.label, count: groupCounts[g.id] ?? 0 })),
  ];

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-business-assets">
      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={assets.length > 0 ? search : undefined}
        onSearch={assets.length > 0 ? setSearch : undefined}
        searchPlaceholder="Search name, rego or driver"
        testIdPrefix="assets"
        className={isMobile ? "pt-3" : "px-8 pt-2"}
        left={<MoradaViewTabs tabs={typeTabs} active={typeFilter} onChange={(id) => setTypeFilter(id as TypeFilter)} />}
        filters={
          <ToolbarButton
            icon={Archive}
            label={isMobile ? undefined : "Archived & sold"}
            bordered={isMobile}
            active={showInactive}
            aria-pressed={showInactive}
            aria-label="Show archived and sold"
            onClick={() => setShowInactive(!showInactive)}
            data-testid="switch-asset-inactive"
          />
        }
        actions={canAdd ? (
          <ToolbarPrimaryButton icon={Plus} onClick={() => setAdding(true)} data-testid="button-add-asset">
            New asset
          </ToolbarPrimaryButton>
        ) : undefined}
      />

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"} data-testid="card-asset-register">
        <MoradaDataTable
          rows={rows}
          rowKey={(r) => r.id}
          columns={tableColumns}
          state={state}
          groups={groups}
          sorts={sorts}
          testId="assets-table"
          rowMuted={(r) => INACTIVE.includes(r.status)}
          onRowClick={(r) => onOpen(r.id)}
          hoverActions={(r) => (
            <button type="button" className={HOVER_PILL} onClick={() => onOpen(r.id)} data-testid={`button-open-${r.id}`}>
              <ExternalLink className="h-3 w-3" />Open
            </button>
          )}
          onAdd={canAdd ? () => setAdding(true) : undefined}
          addLabel="New asset"
          mobileCard={{
            title: (r) => <span>{r.name}{r.rego ? <span className="ml-1.5 font-mono text-muted-foreground">{r.rego}</span> : null}</span>,
            meta: (r) => {
              const n = r.due.next;
              return (
                <span className="flex items-center gap-1.5 min-w-0">
                  {n && n.state !== "ok" && <DueChip state={n.state}>{n.state === "overdue" ? "Overdue" : "Due soon"}</DueChip>}
                  <span className="truncate">{[nameOf(r.assignedUserId) ?? "Pool", n?.label].filter(Boolean).join(" · ")}</span>
                </span>
              );
            },
          }}
          emptyState={assets.length === 0 ? (
            <div className="flex flex-col items-center gap-2">
              <Truck className="w-8 h-8 text-muted-foreground/40" />
              <p>No assets yet.</p>
              <p className="text-xs max-w-sm">
                Add your utes, trucks and trailers, then their rego and service intervals. Morada flags what's coming due.
              </p>
            </div>
          ) : "Nothing matches."}
        />
      </div>

      <AssetDialog open={adding} asset={null} onClose={() => setAdding(false)} onCreated={(a) => onOpen(a.id)} />
    </div>
  );
}
