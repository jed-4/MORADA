import { supplierRfqNumber } from "@shared/documentNumbers";
/**
 * One RFQ: the package, and the suppliers pricing it. Quotes come first,
 * because comparing them is what the page is for.
 */
import { NumberOverrideButton, NumberText } from "@/components/documents/DocumentNumber";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Bell, Check, ChevronDown, ChevronRight, Loader2, MoreHorizontal, Pencil, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { NumericInput } from "@/components/ui/numeric-input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DocumentPreviewModal } from "@/components/ui/DocumentPreviewModal";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { documentFileName } from "@shared/documentFileName";
import { cn } from "@/lib/utils";
import { centsToDollars, dollarsToCents, formatCents } from "@shared/money";
import { reminderDueAt } from "@shared/rfqReminders";
import { formatRfqDate, formatRfqMoment, type SupplierRfq } from "@shared/rfqSummary";
import type { AssignablePerson } from "@shared/assignable";
import type { Project, RfqReminderTemplate } from "@shared/schema";
import { AcceptQuoteDialog, type AcceptTarget } from "@/components/rfq/AcceptQuoteDialog";
import { ChaseDialog } from "@/components/rfq/ChaseDialog";
import { LogQuoteDialog, type LogQuoteTarget } from "@/components/rfq/LogQuoteDialog";
import { RfqActivityFeed } from "@/components/rfq/RfqActivityFeed";
import { RfqAttachments, rfqFileColumns, rfqFiles } from "@/components/rfq/RfqAttachments";
import { RfqRemindersDialog } from "@/components/rfq/RfqRemindersDialog";
import { RfqScopeTable } from "@/components/rfq/RfqScopeTable";
import { SendRFQDialog } from "@/components/rfq/SendRFQDialog";
import { SupplierPicker, type PickedSupplier } from "@/components/rfq/SupplierPicker";
import { barButton, Fact, QuoteFacts, RfqBar, RfqMissing, Section, textButton, useRfqCrumbs } from "@/components/rfq/RfqPageParts";
import {
  ACCEPT_FILL, canAccept, canChase, dueState, money, QUIET_FIELD, refreshRfqs, RfqDateField, rfqListPath, RfqNameField, rfqPath, RfqStatusDot,
  supplierRfqPath, SupplierStatusDot, useRfqBundle, useStageNames, useTradeNames, VsEstimate, vsText, vsTone, type RfqView,
} from "@/components/rfq/rfqUi";
import { plainText, rfqTerms, useRfqDocument } from "@/components/rfq/useRfqPdf";

function Stats({ view }: { view: RfqView }) {
  const { figures: f, rfq } = view;
  const due = dueState(rfq);
  const stats = [
    { label: "QUOTES", value: `${f.quoted} / ${f.total}`, sub: "supplier RFQs quoted" },
    { label: "LOWEST EX GST", value: f.lowest ? money(f.lowestExGst!) : "—", sub: f.lowest ? `${f.lowest.name} · ${money(f.lowest.incGst!)} inc GST` : "No quotes yet" },
    {
      label: "VS ESTIMATE", value: f.vsEstimate === null ? "—" : vsText(f.vsEstimate), tone: f.vsEstimate === null ? "" : vsTone(f.vsEstimate),
      sub: f.estimate === null ? "No estimate yet" : `Estimate ${money(f.estimate)} ex GST`,
    },
    {
      label: "DUE", value: formatRfqDate(rfq.dueDate) || "—", tone: due === "overdue" ? "text-[hsl(var(--mdt-danger))]" : "",
      sub: rfq.dueDate ? `Response due · ${due}` : "No response date set",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-4 rounded-lg bg-[hsl(var(--sheet-tint))] px-[18px] py-3 sm:grid-cols-4" data-testid="rfq-stats">
      {stats.map((s) => (
        <div key={s.label} className="min-w-0">
          <p className="text-[11px] font-medium leading-4 text-muted-foreground">{s.label}</p>
          <p className={cn("mt-0.5 break-words text-lg font-semibold leading-[26px] tabular-nums sm:text-xl", s.tone)}>{s.value}</p>
          <p className="break-words text-xs text-muted-foreground">{s.sub}</p>
        </div>
      ))}
    </div>
  );
}

const QUOTE_COLS = "sm:grid-cols-[minmax(0,1fr)_120px_110px_124px_92px]";

function QuoteRow({ row, view, open, onToggle, onOpen, onAccept, onLog }: {
  row: SupplierRfq; view: RfqView; open: boolean; onToggle: () => void; onOpen: () => void; onAccept: () => void; onLog: () => void;
}) {
  const f = view.figures;
  const isLowest = row === f.lowest;
  const diff = row.exGst !== null && f.estimate !== null ? row.exGst - f.estimate : null;
  const Chevron = open ? ChevronDown : ChevronRight;
  const quiet = "hover:bg-[hsl(var(--sheet-band))]";
  const action = canAccept(row, f) ? (
    <button
      type="button" onClick={onAccept} data-testid={`button-accept-${row.key}`}
      className={cn("rounded-md px-3 py-1.5 text-[13px] font-medium", isLowest ? ACCEPT_FILL : quiet)}
    >
      Accept
    </button>
  ) : !row.quote && !f.awarded ? (
    <button type="button" onClick={onLog} data-testid={`button-log-${row.key}`} className={cn("whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] text-muted-foreground hover:text-foreground", quiet)}>
      Log quote
    </button>
  ) : null;

  return (
    <div className="border-b border-[hsl(var(--sheet-border))]" data-testid={`quote-row-${row.key}`}>
      <div className={cn("items-center gap-2 py-2.5 sm:grid", QUOTE_COLS)}>
        {/* On a phone the button is the whole row; from sm up its cells join the grid. */}
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-2 text-left sm:contents" data-testid={`quote-toggle-${row.key}`}>
          <span className="flex min-w-0 flex-1 items-start gap-1.5 text-left">
            <Chevron className="mt-[3px] h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
                <span className="min-w-0 break-words">{row.name}</span>
                {row.recipient?.letter && <span className="whitespace-nowrap text-xs font-normal tabular-nums text-muted-foreground">{supplierRfqNumber(view.rfq.rfqNumber, row.recipient.letter)}</span>}
                {isLowest && f.quoted > 1 && <span className="whitespace-nowrap text-xs font-normal text-[hsl(var(--mdt-on))]">Lowest</span>}
              </span>
              <SupplierStatusDot status={row.status} className="mt-0.5 text-xs text-muted-foreground sm:hidden" />
            </span>
          </span>
          <span className="flex-shrink-0 text-right">
            {row.exGst === null ? <span className="text-muted-foreground">—</span> : <span className="text-base font-semibold tabular-nums">{money(row.exGst)}</span>}
            {row.exGst !== null && <span className="block text-xs text-muted-foreground sm:hidden">ex GST{diff !== null && <> · <VsEstimate diff={diff} /></>}</span>}
          </span>
          <span className="hidden text-right text-[13px] sm:block"><VsEstimate diff={diff} /></span>
          <span className="hidden pl-4 text-left text-[13px] sm:block"><SupplierStatusDot status={row.status} /></span>
        </button>
        <span className="hidden text-right sm:block">{action}</span>
      </div>
      {open && (
        <div className="pb-4 pl-5 sm:pr-24" data-testid={`quote-details-${row.key}`}>
          <QuoteFacts row={row} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={onOpen} className="text-xs font-medium hover:underline" data-testid={`link-supplier-${row.key}`}>Open supplier RFQ ↗</button>
            <span className="sm:hidden">{action}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** Shows a figure; click to type one, or go back to the lines' total. */
function EstimateField({ view, onSave }: { view: RfqView; onSave: (cents: number | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<number | null>(null);
  const { estimate } = view.figures;
  const start = estimate === null ? null : centsToDollars(estimate);
  if (editing) return (
    <NumericInput
      autoFocus value={value} onCommit={setValue} min={0} decimals={2} className="h-7 w-28 rounded border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring" aria-label="Estimate ex GST" data-testid="input-estimate"
      onBlur={() => { setEditing(false); if (value !== start) onSave(value === null ? null : dollarsToCents(value)); }}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
    />
  );
  return (
    <>
      <button type="button" className={QUIET_FIELD} onClick={() => { setValue(start); setEditing(true); }} data-testid="field-estimate">
        {estimate === null ? <span className="text-muted-foreground">Add estimate</span> : <span className="tabular-nums">{money(estimate)}</span>}
      </button>
      {view.rfq.estimateExGst !== null && view.itemsTotal > 0 && view.itemsTotal !== estimate && (
        <button type="button" className="block text-left text-xs text-muted-foreground hover:text-foreground" onClick={() => onSave(null)}>Use scope total, {formatCents(view.itemsTotal)}</button>
      )}
    </>
  );
}

/** Text that saves when you leave it, and never loses what you're typing to a refresh. */
function useBlurSave(saved: string, save: (v: string, reset: () => void) => void) {
  const [value, setValue] = useState(saved);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setValue(saved); }, [saved]);
  return {
    value,
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setValue(e.target.value),
    onFocus: () => { focused.current = true; },
    onBlur: () => { focused.current = false; if (value.trim() !== saved.trim()) save(value.trim(), () => setValue(saved)); },
  };
}

export default function RFQDetail() {
  const { id, projectId } = useParams<{ id: string; projectId?: string }>();
  const { view, isLoading } = useRfqBundle(id);
  useRfqCrumbs(projectId, view?.rfq);
  if (!view) return <RfqMissing loading={isLoading} back={rfqListPath(projectId)} />;
  return <RfqPage key={view.rfq.id} view={view} inProject={projectId} />;
}

type DialogId = "send" | "preview" | "reminders" | "terms" | "delete" | "chase";

function RfqPage({ view, inProject }: { view: RfqView; inProject?: string }) {
  const { rfq, items, rows, figures } = view;
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { render, settings, project, ready } = useRfqDocument(rfq.projectId);
  const trades = useTradeNames();
  const stages = useStageNames(rfq.projectId);
  const { data: team = [] } = useQuery<AssignablePerson[]>({ queryKey: ["/api/users/assignable"] });
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const { data: reminders = [] } = useQuery<RfqReminderTemplate[]>({ queryKey: ["/api/rfq-reminder-templates"] });

  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [accepting, setAccepting] = useState<AcceptTarget | null>(null);
  const [logging, setLogging] = useState<LogQuoteTarget | null>(null);
  const [dialog, setDialog] = useState<DialogId | null>(null);
  const showing = (d: DialogId) => ({ open: dialog === d, onOpenChange: (o: boolean) => setDialog(o ? d : null) });
  const [previewFor, setPreviewFor] = useState("");
  const [building, setBuilding] = useState(false);
  const [termsDraft, setTermsDraft] = useState("");

  const failed = (title: string) => (e: any) => { toast({ title, description: e?.message, variant: "destructive" }); };
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiRequest(`/api/rfqs/${rfq.id}`, "PATCH", body),
    onSettled: refreshRfqs, onError: failed("Couldn't save"),
  });
  const save = (body: Record<string, unknown>) => patch.mutate(body);
  // An RFQ needs a title, so clearing it puts the old one back.
  const title = useBlurSave(rfq.title, (v, reset) => (v ? save({ title: v }) : reset()));
  const notes = useBlurSave(rfq.internalNotes ?? "", (v) => save({ internalNotes: v || null }));

  const addSupplier = useMutation({
    mutationFn: (s: PickedSupplier) => apiRequest("/api/rfq-recipients", "POST", {
      rfqId: rfq.id, supplierId: s.supplierId, supplierName: s.supplierName, supplierEmail: s.supplierEmail, isExternal: rfq.isExternal || !s.supplierEmail,
    }),
    onSuccess: (_r, s) => { toast({ title: `${s.supplierName} added` }); },
    onSettled: refreshRfqs, onError: failed("Couldn't add the supplier"),
  });
  // Moves the suppliers nothing has happened with yet; the rest stay as they are.
  const trackOnly = useMutation({
    mutationFn: async (on: boolean) => {
      await apiRequest(`/api/rfqs/${rfq.id}`, "PATCH", { isExternal: on });
      const move = rows.filter((r) => r.recipient && !r.quote && !r.recipient.sentAt && r.recipient.status === "not_sent" && r.recipient.isExternal !== on && (on || r.recipient.supplierEmail));
      await Promise.all(move.map((r) => apiRequest(`/api/rfq-recipients/${r.recipient!.id}`, "PATCH", { isExternal: on })));
    },
    onSettled: refreshRfqs, onError: failed("Couldn't change how it's sent"),
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) => apiRequest("/api/rfqs/archive", "POST", { ids: [rfq.id], archived }),
    onSuccess: (_r, archived) => { toast({ title: archived ? "RFQ archived" : "RFQ restored" }); },
    onSettled: refreshRfqs, onError: failed("Couldn't archive"),
  });
  const remove = useMutation({
    mutationFn: () => apiRequest(`/api/rfqs/${rfq.id}`, "DELETE"),
    onSuccess: () => { navigate(rfqListPath(inProject)); refreshRfqs(); toast({ title: "RFQ deleted" }); },
    onError: failed("Couldn't delete"),
  });

  const accept = (row: SupplierRfq) => setAccepting({ rfq, row, estimate: figures.estimate, projectName: project?.name });
  const log = (key?: string) => setLogging({ rfqs: [{ id: rfq.id, number: rfq.rfqNumber, title: rfq.title, rows }], key });
  const toggle = (key: string) => setOpened((s) => {
    const next = new Set(s);
    next.has(key) ? next.delete(key) : next.add(key);
    return next;
  });
  const edit = () => navigate(`${rfqPath(rfq.id, inProject)}/edit`);

  // Cheapest first, then whoever hasn't priced it.
  const price = (r: SupplierRfq) => r.exGst ?? Number.MAX_SAFE_INTEGER;
  const sorted = [...rows].sort((a, b) => price(a) - price(b) || a.name.localeCompare(b.name));
  const lowest = figures.lowest && canAccept(figures.lowest, figures) ? figures.lowest : null;
  const waiting = rows.filter(canChase);
  const terms = rfqTerms(rfq, settings);
  const templates = settings?.termsTemplates ?? [];

  const nextChase = (() => {
    if (!waiting.length) return "Nobody to chase";
    if (!rfq.followUpEnabled) return "Off";
    const now = Date.now();
    const next = reminders.filter((t) => t.enabled)
      .flatMap((t) => waiting.map((r) => reminderDueAt(t, { sentAt: r.recipient!.sentAt, dueDate: rfq.dueDate })))
      .filter((d): d is Date => !!d && d.getTime() > now)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    return next ? `Next chase ${formatRfqMoment(next)}` : "No more chases scheduled";
  })();

  // ── document ──
  const copies = rows.filter((r) => r.recipient);
  const copy = copies.find((r) => r.key === previewFor) ?? copies[0];
  const token = copy?.recipient && !copy.recipient.portalTokenRevoked ? copy.recipient.portalToken : null;
  const document_ = () => render(rfq, items, copy?.recipient, token ? `${window.location.origin}/portal/rfq/${token}` : null);
  const pdfName = documentFileName({ project: project?.name, number: rfq.rfqNumber, type: "RFQ" });
  const downloadPdf = async () => {
    setBuilding(true);
    try {
      const { pdf } = await import("@react-pdf/renderer");
      const url = URL.createObjectURL(await pdf(document_()).toBlob());
      const a = document.createElement("a");
      a.href = url;
      a.download = pdfName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      failed("Couldn't make the PDF")(e);
    } finally {
      setBuilding(false);
    }
  };

  const ArchiveIcon = rfq.archivedAt ? ArchiveRestore : Archive;
  const taken = new Set(rows.map((r) => r.recipient?.supplierId).filter((x): x is string => !!x));

  return (
    <div className="mdt-scope flex h-full min-h-0 flex-col" data-testid="page-rfq-detail">
      <RfqBar back={rfqListPath(inProject)} label={<>
        <NumberText>{rfq.rfqNumber}</NumberText>
        {rfq.status === "draft" && <NumberOverrideButton type="rfq" id={rfq.id} number={rfq.rfqNumber} invalidate={[["/api/rfqs"]]} />}
      </>}>
        <button type="button" className={barButton} disabled={!ready} onClick={() => setDialog("preview")} data-testid="button-preview-pdf">Preview</button>
        <button type="button" className={barButton} disabled={!ready || building} onClick={downloadPdf} data-testid="button-download-pdf">
          {building ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Making the PDF" /> : "PDF"}
        </button>
        <button type="button" className={cn(barButton, "hidden sm:block")} onClick={() => setDialog("send")} data-testid="button-send-rfq">Send</button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" className={barButton} aria-label="More" data-testid="button-more"><MoreHorizontal className="h-4 w-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={edit}><Pencil className="mr-2 h-4 w-4" />Edit RFQ</DropdownMenuItem>
            {rfq.isDraft && <DropdownMenuItem onClick={() => save({ isDraft: false })} data-testid="menu-mark-out"><Check className="mr-2 h-4 w-4" />Mark as out for quote</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => setDialog("chase")}><Send className="mr-2 h-4 w-4" />Send chase</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDialog("reminders")}><Bell className="mr-2 h-4 w-4" />Chase settings</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => archive.mutate(!rfq.archivedAt)}><ArchiveIcon className="mr-2 h-4 w-4" />{rfq.archivedAt ? "Restore" : "Archive"}</DropdownMenuItem>
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDialog("delete")}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </RfqBar>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="lg:flex lg:min-h-full">
          <main className="min-w-0 flex-1 space-y-8 px-4 py-5 sm:px-9 sm:py-8">
            <div className="space-y-4">
              <AutoTextarea
                {...title} minRows={1} maxRows={4} aria-label="Title" data-testid="input-title"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
                className="min-h-0 resize-none rounded-none border-0 bg-transparent p-0 text-xl font-bold leading-7 shadow-none focus-visible:ring-0 sm:text-[26px] sm:leading-[34px] md:text-[26px]"
              />
              <Stats view={view} />
            </div>

            <Section
              title="Quotes" testId="section-quotes"
              actions={!figures.awarded && (
                <>
                  <button type="button" className={textButton} onClick={() => log()} data-testid="button-log-quote">+ Log quote</button>
                  <SupplierPicker trade={rfq.trade} taken={taken} onPick={(s) => addSupplier.mutate(s)} trigger={<button type="button" className={textButton} data-testid="button-add-supplier">+ Add supplier</button>} />
                </>
              )}
            >
              {rows.length === 0 ? (
                <p className="border-y border-[hsl(var(--sheet-border))] py-6 text-[13px] text-muted-foreground">No suppliers yet. Add the ones you want to price this, or log a quote you already have.</p>
              ) : (
                <>
                  <div className={cn("hidden gap-2 border-b border-[hsl(var(--sheet-border))] pb-2 text-xs text-muted-foreground sm:grid", QUOTE_COLS)}>
                    <span className="pl-5">Supplier</span><span className="text-right">Quote ex GST</span><span className="text-right">vs estimate</span><span className="pl-4">Status</span><span />
                  </div>
                  {sorted.map((row) => (
                    <QuoteRow
                      key={row.key} row={row} view={view} open={opened.has(row.key)} onToggle={() => toggle(row.key)}
                      onOpen={() => navigate(supplierRfqPath(rfq.id, row.key, inProject))} onAccept={() => accept(row)} onLog={() => log(row.key)}
                    />
                  ))}
                </>
              )}
            </Section>

            <Section title="Scope of work" testId="section-scope" actions={<button type="button" className={textButton} onClick={edit} data-testid="button-edit-scope">Edit</button>}>
              {[rfq.description, rfq.scope].map(plainText).filter(Boolean).map((t, i) => <p key={i} className="mb-3 whitespace-pre-wrap break-words text-[13px]">{t}</p>)}
              {items.length > 0 ? <RfqScopeTable items={items} /> : (
                <p className="text-[13px] text-muted-foreground">No line items yet. <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={edit}>Add some</button></p>
              )}
            </Section>
          </main>

          <aside className="space-y-7 border-[hsl(var(--sheet-border))] px-4 pb-10 pt-2 sm:px-9 lg:w-[300px] lg:flex-shrink-0 lg:border-l lg:px-6 lg:py-7">
            <Section small title="Details" testId="section-details">
              <Fact label="Status"><RfqStatusDot status={rfq.status} />{rfq.archivedAt && <span className="text-muted-foreground"> · Archived</span>}</Fact>
              {!rfq.projectId && (
                <Fact label="Project">
                  <Select onValueChange={(v) => { if (v) save({ projectId: v }); }}>
                    <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="Add to a project" /></SelectTrigger>
                    <SelectContent>{projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                  </Select>
                </Fact>
              )}
              <Fact label="Trade"><RfqNameField className={QUIET_FIELD} value={rfq.trade} options={trades} placeholder="Add trade" onChange={(trade) => save({ trade })} testId="field-trade" /></Fact>
              <Fact label="Stage"><RfqNameField className={QUIET_FIELD} value={rfq.stage} options={stages} placeholder="Add stage" onChange={(stage) => save({ stage })} testId="field-stage" /></Fact>
              <Fact label="Due"><RfqDateField className={QUIET_FIELD} value={rfq.dueDate} onChange={(d) => save({ dueDate: d?.toISOString() ?? null })} testId="field-due" /></Fact>
              <Fact label="Work deadline"><RfqDateField className={QUIET_FIELD} value={rfq.deadline} onChange={(d) => save({ deadline: d?.toISOString() ?? null })} testId="field-deadline" /></Fact>
              <Fact label="Estimate ex GST"><EstimateField view={view} onSave={(estimateExGst) => save({ estimateExGst })} /></Fact>
              <Fact label="Owner">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><button type="button" className={QUIET_FIELD} data-testid="field-owner">{rfq.ownerName || <span className="text-muted-foreground">Add owner</span>}</button></DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
                    {team.map((p) => <DropdownMenuItem key={p.id} onClick={() => save({ ownerId: p.id, ownerName: p.displayName })}>{p.displayName}</DropdownMenuItem>)}
                  </DropdownMenuContent>
                </DropdownMenu>
              </Fact>
              <Fact label="Chasing">{nextChase}</Fact>
              <div className="mt-2 space-y-2.5 text-xs">
                <label className="flex items-start justify-between gap-3 font-normal">
                  <span>Track only — sent outside Morada</span>
                  <Switch checked={rfq.isExternal} disabled={trackOnly.isPending} onCheckedChange={(v) => trackOnly.mutate(v)} data-testid="switch-track-only" />
                </label>
                <label className="flex items-start justify-between gap-3 font-normal">
                  <span>Chase suppliers who go quiet</span>
                  <Switch checked={rfq.followUpEnabled} disabled={patch.isPending} onCheckedChange={(v) => save({ followUpEnabled: v })} data-testid="switch-chase" />
                </label>
                <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setDialog("reminders")} data-testid="button-chase-settings">Chase settings</button>
              </div>
            </Section>

            <Section small title="Terms & attachments" testId="section-terms">
              <button type="button" onClick={() => { setTermsDraft(terms?.text ?? ""); setDialog("terms"); }} className="mb-2.5 block w-full text-left text-xs hover:underline" data-testid="button-terms">
                {terms ? <>{terms.name}<span className="mt-0.5 line-clamp-2 text-muted-foreground">{terms.text}</span></> : <span className="text-muted-foreground">Add terms and conditions</span>}
              </button>
              <RfqAttachments files={rfqFiles(rfq)} onChange={(f) => save(rfqFileColumns(f))} />
            </Section>

            <Section small title="Notes" testId="section-notes">
              <AutoTextarea
                {...notes} minRows={2} maxRows={14} placeholder="Add a note…" aria-label="Internal notes" data-testid="textarea-notes"
                className="resize-none rounded-md border-0 bg-[hsl(var(--sheet-tint))] px-2.5 py-2 text-xs shadow-none focus-visible:ring-1 focus-visible:ring-primary/40 md:text-xs"
              />
              <p className="mt-1.5 text-xs text-muted-foreground">Only your team sees these</p>
            </Section>

            <Section small title="Activity" testId="section-activity"><RfqActivityFeed rfq={rfq} rows={rows} /></Section>
          </aside>
        </div>
      </div>

      <div className="flex flex-shrink-0 items-center justify-between gap-3 border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] px-4 py-2.5 sm:hidden" data-testid="rfq-phone-bar">
        <button type="button" className="px-2 py-2 text-[13px]" onClick={() => setDialog("send")} data-testid="button-send-phone">Send</button>
        {lowest && <Button className={cn("h-9 text-[13px]", ACCEPT_FILL)} onClick={() => accept(lowest)} data-testid="button-accept-lowest">Accept lowest · {formatCents(lowest.exGst!)} ex GST</Button>}
      </div>

      <AcceptQuoteDialog target={accepting} onClose={() => setAccepting(null)} />
      <LogQuoteDialog target={logging} onClose={() => setLogging(null)} />
      <SendRFQDialog {...showing("send")} view={view} />
      <ChaseDialog rows={dialog === "chase" ? rows.map((row) => ({ number: rfq.rfqNumber, row })) : null} onClose={() => setDialog(null)} />
      <RfqRemindersDialog {...showing("reminders")} rfq={rfq} />
      {dialog === "preview" && (
        <DocumentPreviewModal
          {...showing("preview")} audience="supplier" document={document_()} documentKey={copy?.key ?? "none"} filename={pdfName}
          sidebar={copies.length > 1 ? (
            <div className="space-y-1 p-3 text-[13px]">
              <p className="px-2 pb-1 text-xs text-muted-foreground">Copy for</p>
              {copies.map((r) => (
                <button key={r.key} type="button" onClick={() => setPreviewFor(r.key)} className={cn("block w-full rounded px-2 py-1.5 text-left", r === copy ? "bg-muted font-medium" : "hover:bg-muted/60")}>{r.name}</button>
              ))}
            </div>
          ) : undefined}
        />
      )}
      <Dialog {...showing("terms")}>
        <DialogContent className="max-w-xl">
          <DialogHeader className="text-left">
            <DialogTitle>Terms and conditions</DialogTitle>
            <DialogDescription>Printed on the PDF each supplier gets.</DialogDescription>
          </DialogHeader>
          {templates.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {templates.map((t) => <Button key={t.id} type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setTermsDraft(plainText(t.content))}>Use {t.name}</Button>)}
            </div>
          )}
          <Textarea value={termsDraft} onChange={(e) => setTermsDraft(e.target.value)} className="min-h-[260px] text-[13px]" aria-label="Terms" data-testid="textarea-terms" />
          <DialogFooter className="flex-row justify-end gap-2 sm:space-x-0">
            <Button variant="ghost" onClick={() => setDialog(null)}>Cancel</Button>
            <Button
              data-testid="button-save-terms"
              onClick={() => {
                const text = termsDraft.trim();
                save({ customTerms: text || null, termsTemplateId: templates.find((t) => plainText(t.content) === text)?.id ?? null });
                setDialog(null);
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        {...showing("delete")} title={`Delete ${rfq.rfqNumber}?`} destructive confirmLabel="Delete"
        description="Its suppliers and quotes are deleted too. This can't be undone. Archive it instead to keep the record." onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
