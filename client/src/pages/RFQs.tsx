/**
 * The RFQ register: one row per package, opening to the suppliers asked to
 * price it. Inside a project it lists that job; at /rfqs, the whole company.
 */
import { supplierRfqNumber } from "@shared/documentNumbers";
import { useCallback, useMemo, useState } from "react";
import { useLocation, useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Archive, ArchiveRestore, Check, ChevronDown, ChevronRight, ClipboardList, Download, FileText, Pencil, Plus, Send, SlidersHorizontal, Trash2,
} from "lucide-react";
import {
  InitialsAvatar, MoradaDataTable, useMoradaTableState,
  type MoradaBulkAction, type MoradaColumn, type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { StatusPills } from "@/components/layout/StatusPills";
import { PageTabs, PageToolbar, ToolbarPrimaryButton, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/EmptyState";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { formatCents, type Cents } from "@shared/money";
import { SUPPLIER_STATUS_LABEL, type RfqFigures, type SupplierRfq } from "@shared/rfqSummary";
import { RFQ_STATUS_LABEL } from "@shared/rfqStatus";
import type { Project, Rfq } from "@shared/schema";
import { AcceptQuoteDialog, type AcceptTarget } from "@/components/rfq/AcceptQuoteDialog";
import { LogQuoteDialog, type LogQuoteTarget } from "@/components/rfq/LogQuoteDialog";
import { ChaseDialog } from "@/components/rfq/ChaseDialog";
import { RfqPhoneList } from "@/components/rfq/RfqPhoneList";
import {
  chasing, childRows, parentOf, receivedOn, registerCsv, registerRows, sentText, time,
  type ChildRow, type ParentRow, type Register, type RegisterRow,
} from "@/components/rfq/rfqRegister";
import {
  ACCEPT_FILL, canAccept, DueText, FileChip, money, quoteFiles, refreshRfqs, rfqListPath, rfqPath, RfqStatusDot, supplierRfqPath, SupplierStatusDot,
  useStageNames, VsEstimate,
} from "@/components/rfq/rfqUi";

type TabId = "all" | "draft" | "sent" | "quoted" | "accepted" | "declined" | "expired" | "archived";
const TABS: { id: TabId; label: string }[] = [
  { id: "all", label: "All" }, { id: "draft", label: "Draft" }, { id: "sent", label: "Out for quote" }, { id: "quoted", label: "Quoted" },
  { id: "accepted", label: "Awarded" }, { id: "declined", label: "Declined" }, { id: "expired", label: "Expired" },
];
// "Confirmed" is an old status that reads the same as Out for quote.
const tabOf = (r: Rfq): TabId => (r.status === "confirmed" ? "sent" : (r.status as TabId));

type View = "rfq" | "supplier";
const VIEWS: { id: View; label: string }[] = [{ id: "rfq", label: "By RFQ" }, { id: "supplier", label: "By supplier" }];

const none = <span className="text-[hsl(var(--mdt-faint))]">—</span>;
const whole = (c: Cents) => formatCents(Math.round(c / 100) * 100);

function LowestCell({ figures }: { figures: RfqFigures }) {
  const { lowestExGst: low, highestExGst: high, estimate } = figures;
  const sub = low !== null && high !== null && high !== low ? `${whole(low)} – ${whole(high)} ex GST`
    : estimate !== null ? `Est ${formatCents(estimate)} ex GST`
    : low !== null ? "ex GST" : null;
  return (
    <span className="block leading-[18px]">
      <span className={low !== null ? "font-semibold" : "text-[hsl(var(--mdt-faint))]"}>{low !== null ? money(low) : "—"}</span>
      {sub && <span className="block whitespace-nowrap text-xs text-muted-foreground">{sub}</span>}
    </span>
  );
}

function download(csv: string) {
  // The mark at the start tells Excel the file is UTF-8.
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "rfqs.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function RFQs() {
  const { projectId } = useParams<{ projectId?: string }>();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const isMobile = useIsMobile();

  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<TabId>("all");
  const [view, setViewState] = useState<View>(() => (localStorage.getItem("rfqs_view") === "supplier" ? "supplier" : "rfq"));
  const setView = (v: View) => { setViewState(v); localStorage.setItem("rfqs_view", v); };
  const [accepting, setAccepting] = useState<AcceptTarget | null>(null);
  const [logging, setLogging] = useState<LogQuoteTarget | null>(null);
  const [chase, setChase] = useState<{ number: string; row: SupplierRfq }[] | null>(null);
  const [deleting, setDeleting] = useState<Rfq | null>(null);

  const { data, isError, refetch } = useQuery<Register>({
    queryKey: ["/api/rfqs", "register", projectId ?? "all"],
    queryFn: () => apiRequest(`/api/rfqs/register${projectId ? `?projectId=${projectId}` : ""}`, "GET"),
  });
  const { data: projects } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const stages = useStageNames(projectId);

  const all = useMemo(() => (data ? registerRows(data, projects ?? []) : []), [data, projects]);
  const live = useMemo(() => all.filter((p) => !p.rfq.archivedAt), [all]);
  const archived = useMemo(() => all.filter((p) => p.rfq.archivedAt), [all]);
  const childrenOf = useMemo(() => new Map(all.map((p) => [p.key, childRows(p)])), [all]);

  const tabs = useMemo(() => {
    const count = (list: ParentRow[]) => (!data ? undefined : view === "rfq" ? list.length : list.reduce((n, p) => n + p.suppliers.length, 0));
    const out = TABS.map((t) => ({ ...t, count: count(t.id === "all" ? live : live.filter((p) => tabOf(p.rfq) === t.id)) }));
    return archived.length ? [...out, { id: "archived" as const, label: "Archived", count: count(archived) }] : out;
  }, [data, live, archived, view]);

  const rows = useMemo<RegisterRow[]>(() => {
    const q = search.trim().toLowerCase();
    const base = tab === "archived" ? archived : tab === "all" ? live : live.filter((p) => tabOf(p.rfq) === tab);
    const hit = (...text: (string | null | undefined)[]) => !q || text.some((t) => t?.toLowerCase().includes(q));
    // "30 G-RFQ-007" still finds 30G-RFQ-007.
    const own = (p: ParentRow) => p.rfq.rfqNumber.toLowerCase().includes(q.replace(/\s+/g, "")) || hit( p.rfq.title, p.rfq.trade, p.rfq.stage, p.project);
    if (view === "rfq") return base.filter((p) => own(p) || p.suppliers.some((s) => hit(s.name)));
    return base.flatMap((p) => childrenOf.get(p.key)!.filter((c) => own(p) || hit(c.row.name)));
  }, [tab, live, archived, view, search, childrenOf]);

  // ── actions ─────────────────────────────────────────────────────────────
  const open = useCallback(
    (r: RegisterRow) => navigate(r.kind === "rfq" ? rfqPath(r.key, projectId) : supplierRfqPath(r.parent.key, r.row.key, projectId)),
    [navigate, projectId],
  );
  const accept = useCallback(
    (c: ChildRow) => setAccepting({ rfq: c.parent.rfq, row: c.row, estimate: c.parent.figures.estimate, projectName: c.parent.project }), [],
  );
  const log = useCallback((list: ParentRow[], key?: string) => {
    const rfqs = list.filter((p) => !p.figures.awarded).map((p) => ({ id: p.key, number: p.rfq.rfqNumber, title: p.rfq.title, rows: p.suppliers }));
    if (rfqs.length) setLogging({ rfqs, key });
    else toast({ title: "Already awarded", description: "A quote can't be added once one has been accepted." });
  }, [toast]);

  const archive = useMutation({
    mutationFn: (v: { ids: string[]; archived: boolean }) => apiRequest("/api/rfqs/archive", "POST", v),
    onSuccess: (r: any, v) => {
      refreshRfqs();
      if (!v.archived) setTab("all");
      toast({ title: `${r.count} RFQ${r.count === 1 ? "" : "s"} ${v.archived ? "archived" : "restored"}` });
    },
    onError: (e: any) => toast({ title: "Couldn't archive", description: e?.message, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/rfqs/${id}`, "DELETE"),
    onSuccess: () => { refreshRfqs(); toast({ title: "RFQ deleted" }); },
    onError: (e: any) => toast({ title: "Couldn't delete", description: e?.message, variant: "destructive" }),
  });

  const bulk: MoradaBulkAction<RegisterRow>[] = [
    {
      id: "log", label: "Log quote", icon: FileText,
      run: (list) => log(
        Array.from(new Map(list.map((r) => [parentOf(r).key, parentOf(r)])).values()),
        list.length === 1 && list[0].kind === "supplier" ? list[0].row.key : undefined,
      ),
    },
    {
      id: "chase", label: "Send chase", icon: Send,
      run: (list) => setChase(list.flatMap((r) => (r.kind === "rfq" ? r.suppliers : [r.row]).map((row) => ({ number: parentOf(r).rfq.rfqNumber, row })))),
    },
    { id: "csv", label: "Export CSV", icon: Download, run: (list) => download(registerCsv(list)) },
    // One supplier can't be archived on its own; the whole RFQ is.
    ...(view === "rfq" ? [{
      id: "archive", label: tab === "archived" ? "Restore" : "Archive", icon: tab === "archived" ? ArchiveRestore : Archive,
      run: (list: RegisterRow[]) => archive.mutate({ ids: list.map((r) => r.key), archived: tab !== "archived" }),
    }] : []),
  ];

  const rowAction = useCallback((c: ChildRow) => {
    const style = "whitespace-nowrap rounded border px-2 py-0.5 text-xs";
    const quiet = "border-[hsl(var(--sheet-border))] hover:bg-[hsl(var(--mdt-group))]";
    if (canAccept(c.row, c.parent.figures)) return (
      <button
        type="button" data-testid={`accept-${c.row.key}`}
        className={cn(style, c.row === c.parent.figures.lowest ? ACCEPT_FILL : quiet)}
        onClick={(e) => { e.stopPropagation(); accept(c); }}
      >
        Accept
      </button>
    );
    if (!c.row.quote && !c.parent.figures.awarded) return (
      <button type="button" data-testid={`log-quote-${c.row.key}`} className={cn(style, quiet)} onClick={(e) => { e.stopPropagation(); log([c.parent], c.row.key); }}>
        Log quote
      </button>
    );
    return null;
  }, [accept, log]);

  // Room for the longest number, so none is cut off or wraps, even in a column someone has narrowed.
  const numberWidth = useMemo(() => Math.max(80, ...all.map((p) => Math.ceil(p.rfq.rfqNumber.length * 8.2))), [all]);

  // ── table ───────────────────────────────────────────────────────────────
  const columns = useMemo<MoradaColumn<RegisterRow>[]>(() => {
    const cell = (parent: ((p: ParentRow) => React.ReactNode) | null, child: ((c: ChildRow) => React.ReactNode) | null) =>
      (r: RegisterRow) => (r.kind === "rfq" ? parent?.(r) : child?.(r)) ?? null;
    const diff = (r: RegisterRow) => r.kind === "rfq" ? r.figures.vsEstimate
      : r.row.exGst !== null && r.parent.figures.estimate !== null ? r.row.exGst - r.parent.figures.estimate : null;
    const vs = (r: RegisterRow) => <VsEstimate diff={diff(r)} />;
    const quote = (c: ChildRow) => c.row.exGst === null ? none : (
      <span className="block leading-[18px]">
        <span className="font-semibold">{money(c.row.exGst)}</span>
        <span className="block whitespace-nowrap text-xs text-muted-foreground">{money(c.row.incGst!)} inc GST</span>
      </span>
    );
    const name = (c: ChildRow) => (
      <span className="flex min-w-0 items-center gap-2">
        <InitialsAvatar name={c.row.name} neutral />
        <span className="min-w-0 break-words">{c.row.name}</span>
        {c.row === c.parent.figures.lowest && c.parent.figures.quoted > 1 && <span className="flex-shrink-0 text-xs text-[hsl(var(--mdt-on))]">Lowest</span>}
        {view === "rfq" && c.row.recipient?.isExternal && c.row.status !== "tracked_only" && <span className="flex-shrink-0 text-xs text-muted-foreground">Tracked only</span>}
      </span>
    );
    const answer = (c: ChildRow) => {
      const file = quoteFiles(c.row.quote)[0];
      return file ? <FileChip {...file} /> : <span className="text-xs text-muted-foreground">{c.row.quote ? c.row.quote.quoteReference || "No PDF" : chasing(c.row)}</span>;
    };
    const project: MoradaColumn<RegisterRow>[] = projectId ? [] : [{
      id: "project", label: "Project", width: 120, groupedBy: "project", sortValue: (r) => parentOf(r).project,
      cell: view === "rfq" ? cell((p) => p.project ?? none, null) : (r) => parentOf(r).project ?? none,
    }];

    if (view === "supplier") return [
      { id: "supplier", label: "Supplier", width: "flex", minWidth: 160, primary: true, sortValue: (r) => (r.kind === "supplier" ? r.row.name : null), cell: cell(null, name) },
      { id: "number", label: "RFQ #", width: numberWidth + 32, minWidth: numberWidth + 32, sortValue: (r) => supplierRfqNumber(parentOf(r).rfq.rfqNumber, r.kind === "supplier" ? r.row.recipient?.letter : null), cell: (r) => <span className="whitespace-nowrap tabular-nums">{supplierRfqNumber(parentOf(r).rfq.rfqNumber, r.kind === "supplier" ? r.row.recipient?.letter : null)}</span> },
      { id: "title", label: "Package", width: 160, sortValue: (r) => parentOf(r).rfq.title, cell: (r) => parentOf(r).rfq.title },
      ...project,
      { id: "answer", label: "Quote / chasing", width: 126, cell: cell(null, answer) },
      { id: "due", label: "Due", width: 106, sortValue: (r) => time(parentOf(r).rfq.dueDate), cell: (r) => <DueText rfq={parentOf(r).rfq} /> },
      { id: "quote", label: "Quote (ex GST)", width: 122, align: "right", sortValue: (r) => (r.kind === "supplier" ? r.row.exGst : null), cell: cell(null, quote) },
      { id: "vs", label: "vs Estimate", width: 100, align: "right", sortValue: diff, cell: vs },
      { id: "status", label: "Status", width: 108, sortValue: (r) => (r.kind === "supplier" ? SUPPLIER_STATUS_LABEL[r.row.status] : null), cell: cell(null, (c) => <SupplierStatusDot status={c.row.status} />) },
      { id: "action", label: "", width: 98, resizable: false, cell: cell(null, rowAction) },
    ];

    return [
      // First, so the chevron sits ahead of the number.
      { id: "number", label: "RFQ #", width: numberWidth + 84, minWidth: numberWidth + 84, primary: true, sortValue: (r) => parentOf(r).rfq.rfqNumber, cell: cell((p) => <span className="whitespace-nowrap tabular-nums text-muted-foreground">{p.rfq.rfqNumber}</span>, (c) => c.row.recipient?.letter ? <span className="whitespace-nowrap tabular-nums text-xs text-muted-foreground">{supplierRfqNumber(c.parent.rfq.rfqNumber, c.row.recipient.letter)}</span> : null) },
      { id: "title", label: "Package / Title", width: "flex", minWidth: 160, sortValue: (r) => parentOf(r).rfq.title, cell: cell((p) => <span className="font-medium">{p.rfq.title}</span>, name) },
      ...project,
      { id: "trade", label: "Trade", width: 96, groupedBy: "trade", sortValue: (r) => parentOf(r).rfq.trade, cell: cell((p) => p.rfq.trade || none, null) },
      {
        id: "suppliers", label: "Suppliers", width: 134, sortValue: (r) => (r.kind === "rfq" ? r.figures.quoted : null),
        cell: cell((p) => !p.figures.total ? <span className="text-[hsl(var(--mdt-faint))]">None yet</span> : (
          <span className="block text-xs leading-[18px] text-muted-foreground">
            {p.figures.quoted}/{p.figures.total} quoted
            <span className="mt-0.5 block h-1 w-20 overflow-hidden rounded-full bg-[hsl(var(--sheet-band))]">
              <span className="block h-full rounded-full bg-[hsl(var(--mdt-on))]" style={{ width: `${(p.figures.quoted / p.figures.total) * 100}%` }} />
            </span>
          </span>
        ), answer),
      },
      {
        id: "due", label: "Due", width: 106, sortValue: (r) => time(parentOf(r).rfq.dueDate),
        cell: cell((p) => <DueText rfq={p.rfq} />, (c) => c.row.quote && <span className="whitespace-nowrap tabular-nums text-muted-foreground" title="Quote received">{receivedOn(c.row.quote)}</span>),
      },
      { id: "lowest", label: "Lowest quote (ex GST)", width: 164, align: "right", sortValue: (r) => (r.kind === "rfq" ? r.figures.lowestExGst : null), cell: cell((p) => <LowestCell figures={p.figures} />, quote) },
      { id: "vs", label: "vs Estimate", width: 100, align: "right", sortValue: diff, cell: vs },
      {
        id: "status", label: "Status", width: 112, sortValue: (r) => RFQ_STATUS_LABEL[parentOf(r).rfq.status as keyof typeof RFQ_STATUS_LABEL],
        cell: cell((p) => <RfqStatusDot status={p.rfq.status} />, (c) => <SupplierStatusDot status={c.row.status} />),
      },
      { id: "sent", label: "Sent", width: 106, sortValue: (r) => time(parentOf(r).rfq.sentAt), cell: cell((p) => <span className="whitespace-nowrap tabular-nums text-muted-foreground">{sentText(p)}</span>, rowAction) },
    ];
  }, [view, projectId, rowAction, numberWidth]);

  const groups = useMemo<MoradaGroupOption<RegisterRow>[]>(() => {
    const by = (id: string, label: string, pick: (p: ParentRow) => string | null | undefined, first: string[] = []): MoradaGroupOption<RegisterRow> => {
      const keyOf = (p: ParentRow) => pick(p)?.trim() || "";
      return {
        id, label, key: (r) => keyOf(parentOf(r)), groupLabel: (k) => k || `No ${label.toLowerCase()}`,
        allKeys: () => {
          const rest = Array.from(new Set(all.map(keyOf))).filter((k) => k && !first.includes(k)).sort((a, b) => a.localeCompare(b));
          return [...first, ...rest, ""];
        },
      };
    };
    return [
      by("stage", "Stage", (p) => p.rfq.stage, stages),
      by("trade", "Trade", (p) => p.rfq.trade),
      ...(projectId ? [] : [by("project", "Project", (p) => p.project)]),
    ];
  }, [all, stages, projectId]);

  const sorts = useMemo<MoradaSortOption<RegisterRow>[]>(() => [
    { id: "newest", label: "Newest first", descending: true, compare: (a, b) => time(parentOf(b).rfq.createdAt)! - time(parentOf(a).rfq.createdAt)! },
  ], []);

  const state = useMoradaTableState<RegisterRow>({
    storageKey: `rfqs-v4-${projectId ? "project" : "all"}`, viewKey: tab, columns, defaultGroupBy: "stage", defaultSortBy: "newest",
  });

  const groupItems = [...groups, { id: "none", label: "None" }].map((g) => (
    <DropdownMenuItem key={g.id} onClick={() => state.setGroupBy(g.id)} data-testid={`group-${g.id}`}>
      <span className="flex-1">{g.label}</span>{state.groupBy === g.id && <Check className="h-3.5 w-3.5" />}
    </DropdownMenuItem>
  ));
  const create = () => navigate(`${rfqListPath(projectId)}/new`);

  const empty = data ? (
    all.length ? "No RFQs match." : (
      <EmptyState
        variant="inline" icon={ClipboardList} title="No RFQs yet" className="py-10"
        description="Ask suppliers to price a package, or log quotes you've already been given."
        action={{ label: "Create RFQ", onClick: create, icon: Plus }}
      />
    )
  ) : isError ? (
    <div className="flex flex-col items-center gap-2 py-10">
      <p className="text-sm text-muted-foreground">Couldn't load the RFQs.</p>
      <Button size="sm" variant="outline" onClick={() => refetch()}>Try again</Button>
    </div>
  ) : (
    <div className="space-y-3 p-4" aria-busy="true" aria-label="Loading RFQs">
      {[60, 45, 55, 40].map((w) => <div key={w} className="h-4 animate-pulse rounded bg-muted/60" style={{ width: `${w}%` }} />)}
    </div>
  );

  const menu = (r: RegisterRow) => {
    const p = parentOf(r);
    const ArchiveIcon = p.rfq.archivedAt ? ArchiveRestore : Archive;
    return (
      <>
        <DropdownMenuItem onClick={() => open(r)}><ChevronRight className="mr-2 h-4 w-4" />Open</DropdownMenuItem>
        {!p.figures.awarded && (
          <DropdownMenuItem onClick={() => log([p], r.kind === "supplier" ? r.row.key : undefined)}><FileText className="mr-2 h-4 w-4" />Log quote</DropdownMenuItem>
        )}
        {r.kind === "rfq" && (
          <>
            <DropdownMenuItem onClick={() => navigate(`${rfqPath(p.key, projectId)}/edit`)}><Pencil className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
            <DropdownMenuItem onClick={() => archive.mutate({ ids: [p.key], archived: !p.rfq.archivedAt })}>
              <ArchiveIcon className="mr-2 h-4 w-4" />{p.rfq.archivedAt ? "Restore" : "Archive"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting(p.rfq)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
          </>
        )}
      </>
    );
  };

  return (
    <div className="mdt-scope flex h-full min-h-0 flex-col bg-card" data-testid="page-rfqs">
      <PageToolbar
        search={<ToolbarSearchInput value={search} onChange={setSearch} placeholder="Search RFQs…" testId="rfqs-search" />}
        tabs={isMobile
          ? <StatusPills tabs={tabs} active={tab} onChange={setTab} testId="rfq-status-pills" />
          : <PageTabs tabs={tabs} active={tab} onChange={setTab} />}
        right={isMobile ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="flex h-6 w-6 items-center justify-center text-muted-foreground" aria-label="View and grouping" data-testid="button-view-options"><SlidersHorizontal className="h-3.5 w-3.5" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {VIEWS.map((v) => <DropdownMenuItem key={v.id} onClick={() => setView(v.id)}><span className="flex-1">{v.label}</span>{view === v.id && <Check className="h-3.5 w-3.5" />}</DropdownMenuItem>)}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Group</DropdownMenuLabel>
              {groupItems}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <>
            <div className="flex h-6 items-center rounded-md bg-muted/60 p-0.5" role="group" aria-label="View">
              {VIEWS.map((v) => (
                <button
                  key={v.id} type="button" aria-pressed={view === v.id} onClick={() => setView(v.id)} data-testid={`view-${v.id}`}
                  className={cn("h-5 whitespace-nowrap rounded px-2 text-xs", view === v.id ? "bg-[hsl(var(--sheet))] font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="flex h-6 items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-xs text-muted-foreground hover:bg-[hsl(var(--mdt-hover))] hover:text-foreground" data-testid="button-group">
                  Group: {groups.find((g) => g.id === state.groupBy)?.label ?? "None"}<ChevronDown className="h-3 w-3" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">{groupItems}</DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        action={<ToolbarPrimaryButton icon={Plus} onClick={create} data-testid="button-create-rfq">{isMobile ? "RFQ" : "Create RFQ"}</ToolbarPrimaryButton>}
      />
      {isMobile ? (
        <RfqPhoneList rows={rows} group={groups.find((g) => g.id === state.groupBy)} childrenOf={childrenOf} onOpen={open} action={rowAction} empty={empty} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <MoradaDataTable
            key={view} testId="rfqs-table" rows={rows} rowKey={(r) => r.key} columns={columns} state={state} groups={groups} sorts={sorts}
            rowHeight="auto" rowAlign="center" tintedGroups ownProperties onRowClick={open} rowMenu={menu} bulkActions={bulk} emptyState={empty}
            subRows={view === "rfq" ? (r) => (r.kind === "rfq" ? childrenOf.get(r.key) : null) : undefined}
          />
        </div>
      )}
      <AcceptQuoteDialog target={accepting} onClose={() => setAccepting(null)} />
      <LogQuoteDialog target={logging} onClose={() => setLogging(null)} />
      <ChaseDialog rows={chase} onClose={() => setChase(null)} />
      <ConfirmDialog
        open={!!deleting} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={`Delete ${deleting?.rfqNumber}?`}
        description="Its suppliers and quotes are deleted too. This can't be undone. Archive it instead to keep the record."
        confirmLabel="Delete" destructive
        onConfirm={() => { if (deleting) remove.mutate(deleting.id); setDeleting(null); }}
      />
    </div>
  );
}
