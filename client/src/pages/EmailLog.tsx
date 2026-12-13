import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { type ColumnDef } from "@tanstack/react-table";
import { format, isThisYear, isToday } from "date-fns";
import { CircleDot, Clock, ExternalLink, Filter, FolderOpen, Loader2, Mail, Paperclip, Tag, X } from "lucide-react";
import type { DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable,
  MoradaPageHeader,
  MoradaTableToolbar,
  MoradaViewTabs,
  ToolbarButton,
  HOVER_PILL,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { cn } from "@/lib/utils";
import { getApiBaseUrl } from "@/lib/queryClient";
import { EmailStatusChip } from "@/components/email-log/EmailStatusChip";
import { EmailDetailSheet } from "@/components/email-log/EmailDetailSheet";
import {
  EMAIL_TYPE_OPTIONS,
  emailTypeLabel,
  type EmailLogListResponse,
  type EmailLogRow,
} from "@shared/emailLog";

type StatusTab = "all" | "attention" | "delivered" | "opened";

function sentLabel(iso: string) {
  const d = new Date(iso);
  if (isToday(d)) return format(d, "h:mm a");
  return format(d, isThisYear(d) ? "d MMM, h:mm a" : "d MMM yyyy");
}

/**
 * Every email Morada has sent for the company — and, more to the point, which
 * ones did not arrive. Opens on "Needs attention" when there is something in
 * it, because that is the reason anyone comes here.
 */
export default function EmailLog() {
  const [, navigate] = useLocation();
  const search = useSearch();
  const selectedId = useMemo(() => new URLSearchParams(search).get("id"), [search]);

  const [tab, setTab] = useState<StatusTab>("all");
  // ?q= lets another screen (a contact's email history) link straight to a search.
  const initialQ = useMemo(() => new URLSearchParams(search).get("q") ?? "", []); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [type, setType] = useState("");
  const [projectId, setProjectId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const isMobile = useIsMobile();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (tab !== "all") p.set("status", tab);
    if (debouncedQ) p.set("q", debouncedQ);
    if (type) p.set("type", type);
    if (projectId) p.set("projectId", projectId);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (from || to) p.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone);
    return p.toString();
  }, [tab, debouncedQ, type, projectId, from, to]);

  const list = useInfiniteQuery<EmailLogListResponse>({
    queryKey: ["/api/email-deliveries", "list", params],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const p = new URLSearchParams(params);
      if (pageParam) p.set("cursor", pageParam as string);
      const res = await fetch(`${getApiBaseUrl()}/api/email-deliveries?${p}`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Failed to load the email log");
      return res.json();
    },
    getNextPageParam: (last) => last.nextCursor,
    // A log is only useful if it is current — the global default never refetches.
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  const first = list.data?.pages[0];
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.rows) ?? [], [list.data]);
  const trackingEnabled = first?.trackingEnabled ?? true;
  const summary = first?.summary;

  // Land on the problems when there are any — once, on first load only.
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (landed || !summary) return;
    setLanded(true);
    if (summary.attention > 0 && !selectedId && !initialQ) setTab("attention");
  }, [summary, landed, selectedId, initialQ]);

  const { data: projects = [] } = useQuery<Array<{ id: string; name: string }>>({ queryKey: ["/api/projects"] });
  const projectOptions = useMemo(
    () => projects.map((p) => ({ value: p.id, label: p.name })).sort((a, b) => a.label.localeCompare(b.label)),
    [projects],
  );

  const activeFilters = [type, projectId, from || to].filter(Boolean).length;

  const openEmail = (id: string | null) => {
    navigate(id ? `/emails?id=${id}` : "/emails", { replace: !!selectedId && !!id });
  };

  const columns = useMemo<ColumnDef<EmailLogRow, unknown>[]>(() => {
    const cols: (ColumnDef<EmailLogRow, unknown> & { meta?: DataTableColumnMeta })[] = [
      {
        id: "sentAt",
        header: "Sent",
        accessorFn: (r) => r.sentAt,
        cell: ({ row }) => (
          <span className="text-muted-foreground whitespace-nowrap tabular-nums" title={format(new Date(row.original.sentAt), "d MMM yyyy, h:mm:ss a")}>
            {sentLabel(row.original.sentAt)}
          </span>
        ),
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Sent" },
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (r) => r.status,
        cell: ({ row }) => <EmailStatusChip row={row.original} trackingEnabled={trackingEnabled} />,
        size: 140,
        meta: { defaultWidth: 140, headerLabel: "Status" },
      },
      {
        id: "to",
        header: "To",
        accessorFn: (r) => r.toAddresses.join(", "),
        cell: ({ row }) => (
          <span className="truncate block" title={row.original.toAddresses.join(", ")}>
            {row.original.toAddresses[0] ?? "—"}
            {row.original.toAddresses.length > 1 && (
              <span className="text-muted-foreground"> +{row.original.toAddresses.length - 1}</span>
            )}
          </span>
        ),
        size: 220,
        meta: { defaultWidth: 220, headerLabel: "To" },
      },
      {
        id: "subject",
        header: "Subject",
        accessorFn: (r) => r.subject ?? "",
        cell: ({ row }) => (
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="truncate">{row.original.subject || "(no subject)"}</span>
            {row.original.attachmentCount > 0 && (
              <Paperclip className="h-3 w-3 text-muted-foreground flex-shrink-0" aria-label="Has attachments" />
            )}
          </span>
        ),
        size: 340,
        meta: { defaultWidth: 340, headerLabel: "Subject", flex: true },
      },
      {
        id: "type",
        header: "About",
        accessorFn: (r) => emailTypeLabel(r.contextType),
        cell: ({ row }) => (
          <span className="truncate block">
            <span className="text-muted-foreground">{emailTypeLabel(row.original.contextType)}</span>
            {row.original.contextRef && <span className="ml-1">{row.original.contextRef}</span>}
          </span>
        ),
        size: 180,
        meta: { defaultWidth: 180, headerLabel: "About" },
      },
      {
        id: "project",
        header: "Project",
        accessorFn: (r) => r.projectName ?? "",
        cell: ({ row }) => (
          <span className="truncate block text-muted-foreground">{row.original.projectName ?? "—"}</span>
        ),
        size: 180,
        meta: { defaultWidth: 180, headerLabel: "Project" },
      },
      {
        id: "sender",
        header: "Sent by",
        accessorFn: (r) => r.senderName ?? "",
        cell: ({ row }) => (
          <span className="truncate block text-muted-foreground">{row.original.senderName ?? "Automatic"}</span>
        ),
        size: 140,
        meta: { defaultWidth: 140, headerLabel: "Sent by" },
      },
    ];
    return cols;
  }, [trackingEnabled]);

  const tabs: Array<{ id: StatusTab; label: string; count?: number; alert?: boolean }> = [
    { id: "all", label: "All" },
    { id: "attention", label: "Needs attention", count: summary?.attention, alert: (summary?.attention ?? 0) > 0 },
    { id: "delivered", label: "Delivered" },
    { id: "opened", label: "Opened" },
  ];

  const clearFilters = () => {
    setType("");
    setProjectId("");
    setFrom("");
    setTo("");
  };

  const tableColumns = useMemo(() => {
    const cols = fromColumnDefs(columns, { primary: "subject" });
    // Subject is the row's title, so it leads; the rest keep their order.
    const subject = cols.find((c) => c.id === "subject")!;
    return [subject, ...cols.filter((c) => c.id !== "subject")]
      .map((c) => (c.id === "type" ? { ...c, groupedBy: "type" } : c.id === "project" ? { ...c, groupedBy: "project" } : c));
  }, [columns]);
  const groups = useMemo<MoradaGroupOption<EmailLogRow>[]>(() => [
    { id: "type", label: "About", icon: Tag, key: (r) => r.contextType || "__none__", groupLabel: (k) => (k === "__none__" ? "Other" : emailTypeLabel(k)) },
    { id: "project", label: "Project", icon: FolderOpen, key: (r) => r.projectName || "__none__", groupLabel: (k) => (k === "__none__" ? "No project" : k) },
    { id: "status", label: "Status", icon: CircleDot, key: (r) => r.status || "__none__", groupLabel: (k) => (k === "__none__" ? "Unknown" : k.charAt(0).toUpperCase() + k.slice(1)) },
  ], []);
  const sorts = useMemo<MoradaSortOption<EmailLogRow>[]>(() => [
    { id: "newest", label: "Newest first", icon: Clock, compare: (a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime(), columnId: "sentAt", descending: true },
    { id: "oldest", label: "Oldest first", icon: Clock, compare: (a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime(), columnId: "sentAt" },
  ], []);
  const state = useMoradaTableState({
    storageKey: "email-log",
    viewKey: tab,
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "newest",
    legacyScope: "email-log",
  });

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-email-log">
      <MoradaPageHeader
        crumbs={[{ label: "Resources" }]}
        title="Emails"
        subtitle={first && !first.scopeAll
          ? "Emails you've sent from Morada, and whether they arrived."
          : "Every email Morada has sent for your company, and whether it arrived."}
      />

      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={q}
        onSearch={setQ}
        searchPlaceholder="Search address or subject"
        testIdPrefix="emails"
        className={isMobile ? undefined : "px-8"}
        left={
          <MoradaViewTabs
            tabs={tabs.map((t) => ({ id: t.id, label: t.label, count: t.count || undefined }))}
            active={tab}
            onChange={(id) => setTab(id as StatusTab)}
          />
        }
        filters={
          <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
            <PopoverTrigger asChild>
              <ToolbarButton
                icon={Filter}
                label={isMobile ? undefined : "Filter"}
                active={activeFilters > 0}
                badge={activeFilters}
                aria-label="Filters"
                bordered={isMobile}
                data-testid="button-email-filters"
              />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">About</Label>
                <SearchableSelect
                  value={type}
                  onValueChange={setType}
                  options={EMAIL_TYPE_OPTIONS}
                  placeholder="Any kind of email"
                  allowClear
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Project</Label>
                <SearchableSelect
                  value={projectId}
                  onValueChange={setProjectId}
                  options={projectOptions}
                  placeholder="Any project"
                  allowClear
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">From</Label>
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="input-email-from" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">To</Label>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} data-testid="input-email-to" />
                </div>
              </div>
              {activeFilters > 0 && (
                <button type="button" onClick={clearFilters} className="text-xs text-primary hover:underline flex items-center gap-1">
                  <X className="h-3 w-3" /> Clear filters
                </button>
              )}
            </PopoverContent>
          </Popover>
        }
      />

      {!trackingEnabled && (
        <div className={cn("mt-3 px-3 py-1.5 rounded-md bg-status-warning-bg/40 text-xs text-status-warning", isMobile ? "mx-4" : "mx-8")} data-testid="banner-tracking-off">
          Delivery tracking isn't switched on yet, so emails show as Sent with no way to tell whether they arrived. Bounces will
          appear here once the Resend webhook is connected.
        </div>
      )}

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"}>
        {list.isLoading ? (
          <div className="flex items-center justify-center h-32 text-muted-foreground text-sm gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading emails…
          </div>
        ) : list.error ? (
          <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
            {(list.error as Error).message}
          </div>
        ) : (
          <>
            <MoradaDataTable
              rows={rows}
              rowKey={(r) => r.id}
              columns={tableColumns}
              state={state}
              groups={groups}
              sorts={sorts}
              testId="emails-table"
              onRowClick={(r) => openEmail(r.id)}
              hoverActions={(r) => (
                <button type="button" className={HOVER_PILL} onClick={() => openEmail(r.id)} data-testid={`button-open-${r.id}`}>
                  <ExternalLink className="h-3 w-3" />Open
                </button>
              )}
              mobileCard={{
                title: (r) => r.subject || "(no subject)",
                meta: (r) => (
                  <span className="flex items-center gap-1.5 min-w-0">
                    <EmailStatusChip row={r} trackingEnabled={trackingEnabled} />
                    <span className="truncate">{r.toAddresses[0] ?? "—"} · {sentLabel(r.sentAt)}</span>
                  </span>
                ),
              }}
              emptyState={
                <div className="flex flex-col items-center justify-center">
                  <Mail className="h-10 w-10 mb-3 text-muted-foreground/40" />
                  <p>{tab === "attention" ? "Nothing needs attention — every recent email arrived." : "No emails match"}</p>
                </div>
              }
            />
            {list.hasNextPage && (
              <div className="flex justify-center pt-3 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => list.fetchNextPage()}
                  disabled={list.isFetchingNextPage}
                  className="h-7 px-2.5 text-xs border border-border rounded-md text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))] flex items-center gap-1"
                  data-testid="button-email-load-more"
                >
                  {list.isFetchingNextPage && <Loader2 className="h-3 w-3 animate-spin" />}
                  Load older emails
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <EmailDetailSheet
        id={selectedId}
        trackingEnabled={trackingEnabled}
        onClose={() => openEmail(null)}
        onOpenEmail={(id) => openEmail(id)}
      />
    </div>
  );
}
