import { useMemo, useState } from "react";
import { useLocation, useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  MoradaDataTable,
  MoradaTableToolbar,
  MoradaViewTabs,
  ToolbarPrimaryButton,
  Dash,
  TonePill,
  InitialsAvatar,
  DataTableFilterBar,
  useMoradaTableState,
  type MoradaColumn,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/EmptyState";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useProject } from "@/contexts/ProjectContext";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { ProjectIcon } from "@/components/ProjectIcon";
import {
  Plus, FileText, Pencil, Trash2, CalendarDays, Clock, ArrowDownAZ, Link2, MapPin, FolderOpen, ClipboardList,
} from "lucide-react";
import type { Minute } from "@shared/schema";
import { attendeeNames } from "@shared/minuteAttendees";
import {
  formatAuDate, firstName, minuteSource, type MinuteActionCounts,
} from "@shared/minuteDisplay";
import { locationIcon, locationKind, locationShort, presetValue, ON_SITE } from "@/components/minutes/minuteLocation";
import { useMinutesCrumbs } from "@/components/minutes/useMinutesCrumbs";

type MinuteRow = Minute & { actionCounts?: MinuteActionCounts };

/** Where a minute opens: inside its project, or under Business. */
export function minutePath(m: { id: string; projectId?: string | null }): string {
  return m.projectId ? `/projects/${m.projectId}/minutes/${m.id}` : `/business/minutes/${m.id}`;
}

function monthKey(d: Date | string): string {
  const date = new Date(d);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return "No date";
  return new Date(y, m - 1, 1).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
}

/** "Jed Smith", "Jed Smith +1", or "Jed, Ailin, Tim, Josh". */
function attendeeSummary(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} +1`;
  return names.map(firstName).join(", ");
}

export default function Minutes({ embedded }: { embedded?: boolean } = {}) {
  const params = useParams<{ projectId?: string }>();
  const [location, navigate] = useLocation();
  const { currentProject } = useProject();
  const { toast } = useToast();
  const isMobile = useIsMobile();

  // Business → Minutes lists every minute the user may see (with a Project
  // column); inside a job, that job's. The old page used useParams().id —
  // never set on these routes — and so always fell back to whichever project
  // the sidebar happened to hold, even on the Business tab.
  const isBusiness = location.startsWith("/business");
  const projectId = isBusiness ? null : params.projectId || (embedded ? currentProject?.id : null) || currentProject?.id || null;

  useMinutesCrumbs(projectId);

  const [search, setSearch] = useState("");
  const [view, setView] = useState<"all" | "open">("all");
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);
  const [placeFilter, setPlaceFilter] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<MinuteRow | null>(null);

  const listKey = ["/api/minutes", projectId || "business"] as const;
  const { data: minutes = [], isLoading } = useQuery<MinuteRow[]>({
    queryKey: listKey,
    queryFn: async () => {
      const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      const r = await fetch(`/api/minutes${qs}`, { credentials: "include" });
      if (!r.ok) throw new Error("Failed to fetch minutes");
      return r.json();
    },
  });

  const { data: projects = [] } = useQuery<Array<{ id: string; name: string; icon?: string | null; color?: string | null; location?: string | null }>>({
    queryKey: ["/api/projects"],
  });
  const projectOf = (id: string | null | undefined) => (id ? projects.find((p) => p.id === id) : undefined);

  // "+ New Minutes" makes the minute and opens it: everything is edited in
  // place there, so a form dialog in front of it was a second place to type.
  const createMutation = useMutation({
    mutationFn: async () => {
      const project = projectOf(projectId);
      return apiRequest("/api/minutes", "POST", {
        title: "",
        meetingDate: new Date(),
        location: project?.location ? presetValue(ON_SITE, project.location) : "",
        attendees: [],
        projectId: projectId || null,
      }) as Promise<Minute>;
    },
    onSuccess: (m) => {
      queryClient.invalidateQueries({ queryKey: ["/api/minutes"] });
      navigate(minutePath(m));
    },
    onError: (e: any) => toast({ title: "Could not create the minutes", description: e?.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiRequest(`/api/minutes/${id}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/minutes"] });
      toast({ title: "Minutes deleted" });
    },
    onError: (e: any) => toast({ title: "Could not delete the minutes", description: e?.message, variant: "destructive" }),
  });

  const openCount = minutes.filter((m) => (m.actionCounts?.open ?? 0) > 0).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return minutes.filter((m) => {
      if (view === "open" && !((m.actionCounts?.open ?? 0) > 0)) return false;
      if (sourceFilter.length && !sourceFilter.includes(minuteSource(m).kind)) return false;
      if (placeFilter.length && !placeFilter.includes(locationKind(m.location))) return false;
      if (!q) return true;
      // Notes are searched too — "who said the dishwasher" is what people look for.
      return (
        (m.title || "").toLowerCase().includes(q) ||
        (m.location || "").toLowerCase().includes(q) ||
        (m.contentText || "").toLowerCase().includes(q) ||
        attendeeNames(m.attendees).some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [minutes, search, view, sourceFilter, placeFilter]);

  const columns = useMemo<MoradaColumn<MinuteRow>[]>(() => {
    const cols: MoradaColumn<MinuteRow>[] = [
      {
        id: "title",
        label: "Meeting",
        width: "flex",
        minWidth: 220,
        primary: true,
        sortValue: (m) => (m.title || "").toLowerCase(),
        cell: (m) => (
          <div className="flex items-center gap-2 min-w-0" data-testid={`cell-title-${m.id}`}>
            <FileText className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
            <span className={m.title ? "truncate font-medium" : "truncate text-muted-foreground"}>
              {m.title || "Untitled meeting"}
            </span>
          </div>
        ),
      },
    ];
    if (!projectId) {
      cols.push({
        id: "project",
        label: "Project",
        width: 170,
        groupedBy: "project",
        sortValue: (m) => projectOf(m.projectId)?.name ?? "",
        cell: (m) => {
          const p = projectOf(m.projectId);
          if (!m.projectId) return <span className="text-muted-foreground">Business</span>;
          if (!p) return <Dash />;
          return (
            <span className="flex items-center gap-1.5 min-w-0">
              <ProjectIcon icon={p.icon as any} color={p.color as any} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{p.name}</span>
            </span>
          );
        },
      });
    }
    cols.push(
      {
        id: "date",
        label: "Date",
        width: 130,
        sortValue: (m) => new Date(m.meetingDate).getTime(),
        cell: (m) => <span className="tabular-nums" data-testid={`cell-date-${m.id}`}>{formatAuDate(m.meetingDate)}</span>,
      },
      {
        id: "attendees",
        label: "Attendees",
        width: 210,
        cell: (m) => {
          const names = attendeeNames(m.attendees);
          if (!names.length) return <Dash />;
          return (
            <span className="flex items-center gap-1.5 min-w-0" title={names.join(", ")}>
              <InitialsAvatar name={names[0]} size={18} />
              <span className="truncate">{attendeeSummary(names)}</span>
            </span>
          );
        },
      },
      {
        id: "actions",
        label: "Action items",
        width: 130,
        sortValue: (m) => m.actionCounts?.open ?? 0,
        cell: (m) => {
          const c = m.actionCounts ?? { open: 0, total: 0 };
          if (c.open === 0) {
            return <span className="text-[hsl(var(--mdt-faint))]" data-testid={`cell-actions-${m.id}`}>{c.total ? `0 open / ${c.total}` : "0 open"}</span>;
          }
          return (
            <span
              className="inline-flex items-center gap-1 h-5 px-1.5 rounded text-[11px] font-medium bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))] dark:text-[hsl(270_30%_78%)]"
              data-testid={`cell-actions-${m.id}`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {c.open} open / {c.total}
            </span>
          );
        },
      },
      {
        id: "location",
        label: "Location",
        width: 130,
        groupedBy: "place",
        cell: (m) => {
          const short = locationShort(m.location);
          if (!short) return <Dash />;
          const Icon = locationIcon(locationKind(m.location));
          return (
            <span className="flex items-center gap-1.5 min-w-0" title={m.location ?? undefined}>
              <Icon className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
              <span className="truncate">{short}</span>
            </span>
          );
        },
      },
      {
        id: "source",
        label: "Source",
        width: 110,
        groupedBy: "source",
        cell: (m) => {
          const src = minuteSource(m);
          return (
            <span className="inline-flex items-center h-5 px-1.5 rounded border border-[hsl(var(--sheet-border))] text-[11px] text-foreground/80" data-testid={`cell-source-${m.id}`}>
              {src.kind === "granola" ? "Granola" : "Manual"}
            </span>
          );
        },
      },
    );
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, projects]);

  const groups = useMemo<MoradaGroupOption<MinuteRow>[]>(() => {
    const g: MoradaGroupOption<MinuteRow>[] = [
      { id: "month", label: "Month", icon: CalendarDays, key: (m) => monthKey(m.meetingDate), groupLabel: monthLabel },
      { id: "source", label: "Source", icon: Link2, key: (m) => minuteSource(m).kind, groupLabel: (k) => (k === "granola" ? "Granola" : "Manual") },
      { id: "place", label: "Location", icon: MapPin, key: (m) => locationShort(m.location) || "", groupLabel: (k) => k || "No location" },
    ];
    if (!projectId) {
      g.unshift({ id: "project", label: "Project", icon: FolderOpen, key: (m) => m.projectId || "", groupLabel: (k) => (k ? projectOf(k)?.name ?? "Unknown project" : "Business") });
    }
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, projects]);

  const sorts = useMemo<MoradaSortOption<MinuteRow>[]>(() => [
    { id: "newest", label: "Newest first", icon: Clock, descending: true, columnId: "date", compare: (a, b) => new Date(b.meetingDate).getTime() - new Date(a.meetingDate).getTime() },
    { id: "oldest", label: "Oldest first", icon: CalendarDays, columnId: "date", compare: (a, b) => new Date(a.meetingDate).getTime() - new Date(b.meetingDate).getTime() },
    { id: "title", label: "Meeting A–Z", icon: ArrowDownAZ, columnId: "title", compare: (a, b) => (a.title || "").localeCompare(b.title || "") },
  ], []);

  const state = useMoradaTableState({
    storageKey: projectId ? "project-minutes" : "business-minutes",
    viewKey: view,
    columns,
    defaultGroupBy: "none",
    defaultSortBy: "newest",
  });

  const sortLabel = state.sortBy === "newest" ? "sorted by date, newest first"
    : state.sortBy === "oldest" ? "sorted by date, oldest first"
    : state.sortBy === "title" ? "sorted by meeting name" : "";
  const create = () => { if (!createMutation.isPending) createMutation.mutate(); };

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-minutes">
      <MoradaTableToolbar
        state={state}
        columns={columns}
        groups={groups}
        sorts={sorts}
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search minutes..."
        testIdPrefix="minutes"
        filters={
          <DataTableFilterBar
            facets={[
              { key: "source", label: "Source", options: [{ value: "manual", label: "Manual" }, { value: "granola", label: "Granola" }], selected: sourceFilter, onChange: setSourceFilter },
              {
                key: "place", label: "Location",
                options: [
                  { value: "onsite", label: "On site" }, { value: "office", label: "Office" },
                  { value: "phone", label: "Phone" }, { value: "video", label: "Video" }, { value: "custom", label: "Other address" },
                ],
                selected: placeFilter, onChange: setPlaceFilter,
              },
            ]}
          />
        }
        left={
          <MoradaViewTabs
            tabs={[{ id: "all", label: "All", count: minutes.length }, { id: "open", label: "With open actions", count: openCount }]}
            active={view}
            onChange={(id) => setView(id as "all" | "open")}
          />
        }
        actions={
          <ToolbarPrimaryButton icon={Plus} onClick={create} disabled={createMutation.isPending} data-testid="button-create-minute">
            New Minutes
          </ToolbarPrimaryButton>
        }
      />
      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
        <MoradaDataTable
          rows={filtered}
          rowKey={(m) => m.id}
          columns={columns}
          state={state}
          groups={groups}
          sorts={sorts}
          testId="minutes-table"
          onRowClick={(m) => navigate(minutePath(m))}
          rowMenu={(m) => (
            <>
              <DropdownMenuItem onClick={() => navigate(minutePath(m))} data-testid={`menu-edit-${m.id}`}>
                <Pencil className="h-4 w-4 mr-2" />Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleteTarget(m)} data-testid={`menu-delete-${m.id}`}>
                <Trash2 className="h-4 w-4 mr-2" />Delete
              </DropdownMenuItem>
            </>
          )}
          onAdd={() => create()}
          addLabel="New minutes"
          mobileCard={{
            icon: () => <FileText className="h-4 w-4 text-muted-foreground" />,
            title: (m) => <span>{m.title || "Untitled meeting"}</span>,
            meta: (m) => (
              <span className="truncate">
                {[formatAuDate(m.meetingDate), locationShort(m.location), (m.actionCounts?.open ?? 0) > 0 ? `${m.actionCounts!.open} open` : null]
                  .filter(Boolean).join(" · ")}
              </span>
            ),
          }}
          emptyState={isLoading ? (
            <div className="space-y-2 p-3" data-testid="minutes-skeleton">
              {[0, 1, 2].map((i) => <div key={i} className="h-7 rounded bg-muted/60 animate-pulse" />)}
            </div>
          ) : search || view !== "all" || sourceFilter.length || placeFilter.length ? "No minutes match." : (
            <EmptyState
              variant="inline"
              icon={ClipboardList}
              title="No meeting minutes yet"
              description="Record site meetings, client walk-throughs and phone calls — with attendees and action items."
              action={{ label: "New Minutes", onClick: create, icon: Plus, "data-testid": "button-create-minute-empty" }}
              className="py-10"
            />
          )}
        />
        {!isMobile && minutes.length > 0 && (
          <div className="h-7 flex-shrink-0 flex items-center px-3 text-[11px] text-[hsl(var(--mdt-faint))] border-t border-[hsl(var(--sheet-border))]" data-testid="minutes-footer">
            {filtered.length} {filtered.length === 1 ? "minute" : "minutes"}{sortLabel ? ` · ${sortLabel}` : ""}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title="Delete these meeting minutes?"
        description={`"${deleteTarget?.title || "Untitled meeting"}" will be deleted. Its action items stay in To-Dos. This cannot be undone.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => { if (deleteTarget) deleteMutation.mutate(deleteTarget.id); setDeleteTarget(null); }}
      />
    </div>
  );
}
