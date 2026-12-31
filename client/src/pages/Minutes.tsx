import { SearchableSelect } from "@/components/ui/searchable-select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { format } from "date-fns";
import { NameFirstDialog } from "@/components/documents/NameFirstDialog";
import { NewDocumentNumber, NumberText } from "@/components/documents/DocumentNumber";
import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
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
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { ProjectIcon } from "@/components/ProjectIcon";
import {
  Plus, FileText, Pencil, Trash2, CalendarDays, Clock, ArrowDownAZ, Link2, MapPin, FolderOpen, ClipboardList,
} from "lucide-react";
import type { Minute } from "@shared/schema";
import { attendeeNames, attendeeSummary } from "@shared/minuteAttendees";
import { minuteRowPreview } from "@shared/notePreview";
import {
  formatAuDate, minuteSource, type MinuteActionCounts,
} from "@shared/minuteDisplay";
import { locationIcon, presetValue, resolveLocation, ON_SITE } from "@/components/minutes/minuteLocation";
import {
  MINUTES_FEATURE, scopeItemPath, scopeKey, scopeNewItemProjectId, scopeQuery, scopeShowsProject,
  useFeatureScope, useScopeCrumbs, type FeatureScope,
} from "@/lib/featureScope";

type MinuteRow = Minute & { actionCounts?: MinuteActionCounts };

/**
 * Where a minute opens from a list in this scope: inside its project, under
 * Business, or — from All Items — under /minutes, so the breadcrumb leads back
 * to the list you came from.
 */
export function minutePath(m: { id: string; projectId?: string | null }, scope?: FeatureScope): string {
  if (scope) return scopeItemPath(scope, MINUTES_FEATURE, m);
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

export default function Minutes({ embedded }: { embedded?: boolean } = {}) {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const isMobile = useIsMobile();

  // One page for a job's minutes, the business's own minutes, and All Items →
  // Minutes. Which one comes from the URL only (shared/featureScope.ts): this
  // used to fall back to the project the sidebar last had open, so All Items
  // showed one job.
  const scope = useFeatureScope();
  const projectId = scopeNewItemProjectId(scope);
  const showProject = scopeShowsProject(scope);
  useScopeCrumbs(scope, MINUTES_FEATURE);
  void embedded;

  const [search, setSearch] = useState("");
  const [view, setView] = useState<"all" | "open">("all");
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);
  const [placeFilter, setPlaceFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<MinuteRow | null>(null);

  const listKey = ["/api/minutes", scopeKey(scope)] as const;
  const { data, isError, refetch } = useQuery<MinuteRow[]>({
    queryKey: listKey,
    queryFn: async () => {
      const r = await fetch(`/api/minutes?${scopeQuery(scope)}`, { credentials: "include" });
      if (!r.ok) throw new Error("Failed to fetch minutes");
      return r.json();
    },
  });
  const minutes = data ?? [];
  // Counts and the empty state wait for an answer: until the list has come
  // back (first load, a new scope, a failed fetch) nothing reads as "0".
  const loaded = data !== undefined;

  const { data: projects = [] } = useQuery<Array<{ id: string; name: string; icon?: string | null; color?: string | null; location?: string | null }>>({
    queryKey: ["/api/projects"],
  });
  const projectOf = (id: string | null | undefined) => (id ? projects.find((p) => p.id === id) : undefined);
  // Older minutes hold free text ("41 Boanyo Ave", "Onsite"); read them as
  // the presets they mean, against the minute's own project address.
  const placeOf = (m: MinuteRow) => resolveLocation(m.location, projectOf(m.projectId)?.location);

  // Nothing is saved, and no number is used, until Create. The notes are then
  // written on the minute's own page.
  const [adding, setAdding] = useState(false);
  const [newDate, setNewDate] = useState("");
  const [newProjectId, setNewProjectId] = useState("");
  const createMutation = useMutation({
    mutationFn: async (title: string) => {
      const forProject = projectId || newProjectId || null;
      const project = projectOf(forProject);
      return apiRequest("/api/minutes", "POST", {
        title,
        meetingDate: newDate ? new Date(newDate) : new Date(),
        location: project?.location ? presetValue(ON_SITE, project.location) : "",
        attendees: [],
        projectId: forProject,
      }) as Promise<Minute>;
    },
    onSuccess: (m) => {
      queryClient.invalidateQueries({ queryKey: ["/api/minutes"] });
      navigate(minutePath(m, scope));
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

  // All Items: projects that have minutes here, for the Project filter.
  const projectFacetOptions = useMemo(() => {
    const ids = Array.from(new Set(minutes.map((m) => m.projectId || "business")));
    return ids
      .map((id) => ({ value: id, label: id === "business" ? "Business" : projectOf(id)?.name ?? "Other project" }))
      .sort((a, b) => (a.value === "business" ? -1 : b.value === "business" ? 1 : a.label.localeCompare(b.label)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minutes, projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return minutes.filter((m) => {
      if (view === "open" && !((m.actionCounts?.open ?? 0) > 0)) return false;
      if (sourceFilter.length && !sourceFilter.includes(minuteSource(m).kind)) return false;
      if (placeFilter.length && !placeFilter.includes(placeOf(m).kind)) return false;
      if (projectFilter.length && !projectFilter.includes(m.projectId || "business")) return false;
      if (!q) return true;
      // Notes are searched too — "who said the dishwasher" is what people look for.
      return (
        (m.title || "").toLowerCase().includes(q) ||
        (m.location || "").toLowerCase().includes(q) ||
        (m.minuteNumber || "").toLowerCase().includes(q) ||
        (m.contentText || "").toLowerCase().includes(q) ||
        attendeeNames(m.attendees).some((a) => a.toLowerCase().includes(q))
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minutes, search, view, sourceFilter, placeFilter, projectFilter, projects]);

  const previews = useMemo(() => new Map(minutes.map((m) => [m.id, minuteRowPreview(m)])), [minutes]);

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
          <div className="flex items-start gap-2 min-w-0" data-testid={`cell-title-${m.id}`}>
            <FileText className="h-3.5 w-3.5 mt-[3px] text-muted-foreground flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <span className={m.title ? "block truncate font-medium" : "block truncate text-muted-foreground"}>
                {m.minuteNumber && <NumberText className="mr-2 text-xs font-normal text-muted-foreground">{m.minuteNumber}</NumberText>}
                {m.title || "Untitled meeting"}
              </span>
              {/* The summary, or the first line of the notes; no line when there's neither. */}
              {previews.get(m.id) && (
                <span className="block truncate whitespace-nowrap text-[12px] leading-4 text-[#898680]" title={previews.get(m.id)} data-testid={`cell-preview-${m.id}`}>
                  {previews.get(m.id)}
                </span>
              )}
            </div>
          </div>
        ),
      },
    ];
    if (showProject) {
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
            <span className="flex items-center gap-1.5 min-w-0" title={names.join(", ")} data-testid={`cell-attendees-${m.id}`}>
              <InitialsAvatar name={names[0]} size={18} />
              <span className="truncate">{attendeeSummary(m.attendees)}</span>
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
          const place = placeOf(m);
          if (!place.short) return null; // no record of where: blank, not a dash
          const Icon = locationIcon(place.kind);
          return (
            <span className="flex items-center gap-1.5 min-w-0" title={place.value || undefined} data-testid={`cell-location-${m.id}`}>
              <Icon className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
              <span className="truncate">{place.short}</span>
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
  }, [showProject, projects, previews, isMobile]);

  const groups = useMemo<MoradaGroupOption<MinuteRow>[]>(() => {
    const g: MoradaGroupOption<MinuteRow>[] = [
      { id: "month", label: "Month", icon: CalendarDays, key: (m) => monthKey(m.meetingDate), groupLabel: monthLabel },
      { id: "source", label: "Source", icon: Link2, key: (m) => minuteSource(m).kind, groupLabel: (k) => (k === "granola" ? "Granola" : "Manual") },
      { id: "place", label: "Location", icon: MapPin, key: (m) => placeOf(m).short || "", groupLabel: (k) => k || "No location" },
    ];
    if (showProject) {
      g.unshift({ id: "project", label: "Project", icon: FolderOpen, key: (m) => m.projectId || "", groupLabel: (k) => (k ? projectOf(k)?.name ?? "Unknown project" : "Business") });
    }
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showProject, projects]);

  const sorts = useMemo<MoradaSortOption<MinuteRow>[]>(() => [
    { id: "newest", label: "Newest first", icon: Clock, descending: true, columnId: "date", compare: (a, b) => new Date(b.meetingDate).getTime() - new Date(a.meetingDate).getTime() },
    { id: "oldest", label: "Oldest first", icon: CalendarDays, columnId: "date", compare: (a, b) => new Date(a.meetingDate).getTime() - new Date(b.meetingDate).getTime() },
    { id: "title", label: "Meeting A–Z", icon: ArrowDownAZ, columnId: "title", compare: (a, b) => (a.title || "").localeCompare(b.title || "") },
  ], []);

  const state = useMoradaTableState({
    storageKey: `${scope.kind}-minutes`,
    viewKey: view,
    columns,
    defaultGroupBy: "none",
    defaultSortBy: "newest",
  });

  const sortLabel = state.sortBy === "newest" ? "sorted by date, newest first"
    : state.sortBy === "oldest" ? "sorted by date, oldest first"
    : state.sortBy === "title" ? "sorted by meeting name" : "";
  const create = () => {
    setNewDate(format(new Date(), "yyyy-MM-dd'T'HH:mm"));
    setNewProjectId("");
    setAdding(true);
  };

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
              ...(showProject && projectFacetOptions.length > 1
                ? [{ key: "project", label: "Project", options: projectFacetOptions, selected: projectFilter, onChange: setProjectFilter }]
                : []),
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
            tabs={[{ id: "all", label: "All", count: loaded ? minutes.length : undefined }, { id: "open", label: "With open actions", count: loaded ? openCount : undefined }]}
            active={view}
            onChange={(id) => setView(id as "all" | "open")}
          />
        }
        actions={
          <ToolbarPrimaryButton icon={Plus} onClick={create} data-testid="button-create-minute">
            New Minutes
          </ToolbarPrimaryButton>
        }
      />
      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
        <MoradaDataTable
          rows={filtered}
          // Taller rows when a meeting carries a notes preview under its name.
          rowHeight={!isMobile && filtered.some((m) => previews.get(m.id)) ? "auto" : 34}
          rowKey={(m) => m.id}
          columns={columns}
          state={state}
          groups={groups}
          sorts={sorts}
          testId="minutes-table"
          onRowClick={(m) => navigate(minutePath(m, scope))}
          rowMenu={(m) => (
            <>
              <DropdownMenuItem onClick={() => navigate(minutePath(m, scope))} data-testid={`menu-edit-${m.id}`}>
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
            title: (m) => <span>{m.minuteNumber && <><NumberText>{m.minuteNumber}</NumberText> · </>}{m.title || "Untitled meeting"}</span>,
            meta: (m) => (
              <span className="flex flex-col min-w-0 w-full gap-0.5">
                {previews.get(m.id) && (
                  <span className="block truncate whitespace-nowrap text-[12px] leading-4 text-[#898680]" data-testid={`card-preview-${m.id}`}>
                    {previews.get(m.id)}
                  </span>
                )}
                <span className="truncate">
                  {[formatAuDate(m.meetingDate), showProject ? (projectOf(m.projectId)?.name ?? (m.projectId ? null : "Business")) : null, placeOf(m).short, (m.actionCounts?.open ?? 0) > 0 ? `${m.actionCounts!.open} open` : null]
                    .filter(Boolean).join(" · ")}
                </span>
              </span>
            ),
          }}
          emptyState={!loaded ? (
            isError ? (
              <div className="flex flex-col items-center gap-2" data-testid="minutes-load-error">
                <p className="text-sm text-muted-foreground">Couldn't load the minutes.</p>
                <Button size="sm" variant="outline" onClick={() => refetch()}>Try again</Button>
              </div>
            ) : (
              <div className="-my-16 text-left" data-testid="minutes-skeleton" aria-busy="true" aria-label="Loading minutes">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="flex items-center gap-4 h-[44px] px-3 border-b border-border/60">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="h-3 rounded bg-muted/70 animate-pulse" style={{ width: `${55 - (i % 3) * 10}%` }} />
                      <div className="h-2.5 rounded bg-muted/40 animate-pulse" style={{ width: `${70 - (i % 2) * 15}%` }} />
                    </div>
                    {!isMobile && [90, 70, 110].map((w, j) => <div key={j} className="h-3 rounded bg-muted/50 animate-pulse" style={{ width: w }} />)}
                  </div>
                ))}
              </div>
            )
          ) : search || view !== "all" || sourceFilter.length || placeFilter.length || projectFilter.length ? "No minutes match." : scope.kind === "business" ? (
            // Business lists the business's own minutes (no project) on
            // purpose: job minutes live under each job and all together in
            // All Items. Say so, so an empty list doesn't read as lost data.
            <div className="py-10 flex flex-col items-center gap-3 text-center" data-testid="minutes-empty-business">
              <ClipboardList className="h-8 w-8 text-muted-foreground/40" />
              <p className="text-sm text-muted-foreground">
                No business minutes yet. See{" "}
                <Link href="/minutes" className="text-primary underline underline-offset-2 hover:no-underline" data-testid="link-all-minutes">
                  All items
                </Link>{" "}
                for project minutes.
              </p>
              <Button size="sm" variant="outline" onClick={create} className="h-7" data-testid="button-create-minute-empty">
                <Plus className="h-3.5 w-3.5 mr-1" />New business minutes
              </Button>
            </div>
          ) : (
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
        {!isMobile && loaded && minutes.length > 0 && (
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
      <NameFirstDialog
        open={adding} onOpenChange={setAdding} title="New minutes" label="Meeting" placeholder="e.g. Site meeting"
        required={false} pending={createMutation.isPending} onCreate={(title) => createMutation.mutate(title)} testId="new-minutes"
      >
        <div className="space-y-1.5">
          <Label htmlFor="new-minutes-date">Date and time</Label>
          <Input id="new-minutes-date" type="datetime-local" value={newDate} onChange={(e) => setNewDate(e.target.value)} data-testid="input-new-minutes-date" />
        </div>
        {!projectId && scope.kind !== "business" && (
          <div className="space-y-1.5">
            <Label>Project</Label>
            <SearchableSelect
              value={newProjectId} onValueChange={setNewProjectId} placeholder="None (business)" allowClear
              options={projects.map((p) => ({ value: p.id, label: p.name }))} data-testid="select-new-minutes-project"
            />
          </div>
        )}
        <div className="space-y-1.5">
          <Label>Number</Label>
          <div><NewDocumentNumber type="minute" projectId={projectId || newProjectId || null} override={null} canOverride={false} /></div>
        </div>
      </NameFirstDialog>
    </div>
  );
}
