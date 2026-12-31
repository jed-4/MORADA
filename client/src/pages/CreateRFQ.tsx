/**
 * Writing an RFQ: the package once, and the suppliers to ask. The same page
 * edits one that already exists, where suppliers are managed on the RFQ itself.
 */
import { NewDocumentNumber } from "@/components/documents/DocumentNumber";
import { useMemo, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Loader2, X } from "lucide-react";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { centsToDollars, dollarsToCents } from "@shared/money";
import type { Project, RfqTemplate } from "@shared/schema";
import { AddFromEstimateDialog } from "@/components/rfq/AddFromEstimateDialog";
import { RfqAttachments, rfqFileColumns, rfqFiles, type AttachedFile } from "@/components/rfq/RfqAttachments";
import {
  isBlank, itemsFromSections, lineTotal, mergeSections, newLine, newSection, readRfqPrefill, sectionsFromItems, sumLines, type DraftLine, type DraftSection,
} from "@/components/rfq/rfqLines";
import { barButton, RfqBar, RfqMissing, Section, textButton, useRfqCrumbs } from "@/components/rfq/RfqPageParts";
import { SupplierPicker } from "@/components/rfq/SupplierPicker";
import {
  FIELD, money, refreshRfqs, RfqDateField, rfqListPath, RfqNameField, rfqPath, useRfqBundle, useStageNames, useTradeNames, type RfqBundle, type RfqView,
} from "@/components/rfq/rfqUi";
import { plainText, sendResultToast, sendRfq, useRfqDocument } from "@/components/rfq/useRfqPdf";

interface DraftSupplier { supplierId: string; supplierName: string; supplierEmail: string; contactName: string | null; delivery: "track" | "send" }

export default function CreateRFQ() {
  const { id, projectId } = useParams<{ id?: string; projectId?: string }>();
  const { view, isLoading } = useRfqBundle(id);
  if (id && !view) return <RfqMissing loading={isLoading} back={rfqListPath(projectId)} />;
  return <Editor key={id ?? "new"} view={view} inProject={projectId} />;
}

const hasEmail = (s: DraftSupplier) => !!s.supplierEmail.trim();
const willSend = (s: DraftSupplier) => s.delivery === "send" && hasEmail(s);
const CELL = "h-8 w-full min-w-0 rounded bg-transparent px-1.5 text-[13px] outline-none placeholder:text-[hsl(var(--mdt-faint))] hover:bg-[hsl(var(--mdt-hover))] focus:bg-[hsl(var(--sheet))] focus:ring-1 focus:ring-primary/50";
// On a phone the item takes a row of its own, with its figures under it.
const LINE_GRID = "grid grid-cols-[64px_72px_minmax(0,1fr)_28px] items-start gap-x-1.5 px-3 sm:grid-cols-[28px_minmax(0,1fr)_72px_72px_116px_116px_28px]";
const SUPPLIER_GRID = "sm:grid sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_132px_28px] sm:items-center sm:gap-x-3";

function Editor({ view, inProject }: { view: RfqView | null; inProject?: string }) {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const editing = view?.rfq;
  useRfqCrumbs(inProject, editing, editing ? "Edit" : "New RFQ");

  const [form, setForm] = useState(() => ({
    title: editing?.title ?? "", projectId: editing?.projectId ?? inProject ?? null,
    trade: editing?.trade ?? null, stage: editing?.stage ?? null,
    dueDate: editing?.dueDate ? new Date(editing.dueDate) : null as Date | null,
    deadline: editing?.deadline ? new Date(editing.deadline) : null as Date | null,
    // Null follows the lines.
    estimate: editing?.estimateExGst ?? null as number | null,
    scope: plainText(editing?.scope), terms: plainText(editing?.customTerms), notes: editing?.internalNotes ?? "",
  }));
  const [files, setFiles] = useState<AttachedFile[]>(() => (editing ? rfqFiles(editing) : []));
  const [sections, setSections] = useState<DraftSection[]>(() => {
    if (view) return sectionsFromItems(view.items);
    const prefill = new URLSearchParams(window.location.search).get("from") === "estimate" ? readRfqPrefill() : [];
    return prefill.length ? prefill : [newSection("", [newLine()])];
  });
  const [suppliers, setSuppliers] = useState<DraftSupplier[]>([]);
  const [dirty, setDirty] = useState(false);
  const [dialog, setDialog] = useState<"lines" | "discard" | null>(null);
  const [saving, setSaving] = useState<"draft" | "go" | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  const set = (patch: Partial<typeof form>) => { setForm((f) => ({ ...f, ...patch })); setDirty(true); };
  const editSections = (fn: (s: DraftSection[]) => DraftSection[]) => { setSections(fn); setDirty(true); };
  const editSection = (uid: string, patch: Partial<DraftSection>) => editSections((all) => all.map((s) => (s.uid === uid ? { ...s, ...patch } : s)));
  const editLine = (uid: string, patch: Partial<DraftLine>) => editSections((all) => all.map((s) => ({ ...s, lines: s.lines.map((l) => (l.uid === uid ? { ...l, ...patch } : l)) })));
  const editSupplier = (id: string, patch: Partial<DraftSupplier>) => { setSuppliers((all) => all.map((s) => (s.supplierId === id ? { ...s, ...patch } : s))); setDirty(true); };

  const trades = useTradeNames();
  const stages = useStageNames(form.projectId);
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const [numberOverride, setNumberOverride] = useState<string | null>(null);
  const { data: templates = [] } = useQuery<RfqTemplate[]>({ queryKey: ["/api/rfq-templates"] });
  const { render, settings, project: rfqProject, ready } = useRfqDocument(form.projectId);

  const total = sections.reduce((n, s) => n + sumLines(s.lines), 0);
  const estimate = form.estimate ?? (total > 0 ? total : null);
  const usedEstimateItems = useMemo(() => new Set(sections.flatMap((s) => s.lines.map((l) => l.estimateItemId)).filter((x): x is string => !!x)), [sections]);
  const sending = suppliers.filter(willSend).length;
  const standardTerms = settings?.termsTemplates?.find((t) => t.defaultFor?.includes("rfqs"));
  const termChoices = [
    ...(settings?.termsTemplates ?? []).map((t) => ({ id: t.id, name: t.name, text: plainText(t.content) })),
    ...templates.filter((t) => t.termsAndConditions && !t.isArchived).map((t) => ({ id: t.id, name: t.name, text: plainText(t.termsAndConditions) })),
  ];

  const leave = () => navigate(editing ? rfqPath(editing.id, inProject) : rfqListPath(inProject));

  const save = async (mode: "draft" | "go") => {
    if (!form.title.trim()) {
      toast({ title: "Give the RFQ a title first", variant: "destructive" });
      titleRef.current?.focus();
      return;
    }
    if (sections.some((s) => s.lines.some((l) => !isBlank(l) && !l.description.trim()))) {
      toast({ title: "A line has no description", description: "Describe it or remove it.", variant: "destructive" });
      return;
    }
    setSaving(mode);
    const items = itemsFromSections(sections);
    const terms = form.terms.trim();
    const body = {
      title: form.title.trim(), projectId: form.projectId, trade: form.trade, stage: form.stage,
      dueDate: form.dueDate?.toISOString() ?? null, deadline: form.deadline?.toISOString() ?? null,
      estimateExGst: form.estimate, scope: form.scope.trim() || null, internalNotes: form.notes.trim() || null,
      ...rfqFileColumns(files),
    };
    try {
      if (editing) {
        // The lines first: if they're refused, nothing else has moved.
        await apiRequest(`/api/rfqs/${editing.id}/items`, "PUT", { items });
        await apiRequest(`/api/rfqs/${editing.id}`, "PATCH", { ...body, customTerms: terms || null });
        refreshRfqs();
        navigate(rfqPath(editing.id, inProject));
        return;
      }
      const recipients = suppliers.map((s) => ({
        supplierId: s.supplierId, supplierName: s.supplierName, supplierEmail: s.supplierEmail.trim() || null, isExternal: !willSend(s),
      }));
      const rfq = await apiRequest("/api/rfqs", "POST", {
        ...body, numberOverride: numberOverride?.trim() || undefined, ...(terms ? { customTerms: terms } : {}), items, recipients,
        isExternal: suppliers.length > 0 && !sending,
        // If the emails fail, the unsent suppliers still read as a draft on their own.
        isDraft: mode === "draft",
      });
      if (mode === "go" && sending > 0) {
        try {
          const saved: RfqBundle = await apiRequest(`/api/rfqs/${rfq.id}/bundle`, "GET");
          toast(sendResultToast(await sendRfq({
            rfq: saved.rfq, items: saved.items, render, projectName: rfqProject?.name, recipients: saved.recipients.filter((r) => !r.isExternal && r.supplierEmail),
          })));
        } catch (e: any) {
          toast({ title: "Saved, but not sent", description: `${e?.message ?? "The email didn't go."} Try Send again from here.`, variant: "destructive" });
        }
      } else toast({ title: `${rfq.rfqNumber} ${mode === "draft" ? "saved as a draft" : "created"}` });
      refreshRfqs();
      navigate(rfqPath(rfq.id, inProject));
    } catch (e: any) {
      toast({ title: "Couldn't save the RFQ", description: e?.message, variant: "destructive" });
      setSaving(null);
    }
  };

  const spinner = <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />;
  let n = 0;

  return (
    <div className="mdt-scope flex h-full min-h-0 flex-col" data-testid="page-create-rfq">
      <RfqBar back={editing ? rfqPath(editing.id, inProject) : rfqListPath(inProject)} label={editing ? `Edit ${editing.rfqNumber}` : "New Parent RFQ"} onBack={dirty ? () => setDialog("discard") : undefined}>
        <button type="button" className={cn(barButton, "hidden sm:block")} disabled={!!saving} onClick={() => (dirty ? setDialog("discard") : leave())} data-testid="button-cancel">Cancel</button>
        {!editing && <button type="button" className={barButton} disabled={!!saving} onClick={() => save("draft")} data-testid="button-save-draft">{saving === "draft" ? spinner : <><span className="sm:hidden">Draft</span><span className="hidden sm:inline">Save as draft</span></>}</button>}
        <Button size="sm" className="h-7 px-3 text-[13px]" disabled={!!saving || (sending > 0 && !ready)} onClick={() => save("go")} data-testid="button-create-rfq">
          {saving === "go" && spinner}{editing ? "Save" : sending ? `Create & send (${sending})` : "Create RFQ"}
        </Button>
      </RfqBar>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1120px] space-y-8 px-4 pb-16 pt-5 sm:px-9 sm:pt-8">
          <div className="space-y-4">
            <AutoTextarea
              ref={titleRef} autoFocus={!editing} minRows={1} maxRows={4} value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="What do you want priced?" aria-label="Title" data-testid="input-title"
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
              className="min-h-0 resize-none rounded-none border-0 bg-transparent p-0 text-xl font-bold leading-7 shadow-none focus-visible:ring-0 sm:text-[26px] sm:leading-[34px] md:text-[26px]"
            />
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
              {!inProject && !editing?.projectId && (
                <Labelled label="Project">
                  <Select value={form.projectId ?? undefined} onValueChange={(v) => { if (v) set({ projectId: v, stage: null }); }}>
                    <SelectTrigger className="h-[34px] text-[13px]" data-testid="select-project"><SelectValue placeholder="No project" /></SelectTrigger>
                    <SelectContent>{projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                  </Select>
                </Labelled>
              )}
              {!editing && <Labelled label="Number"><span className="flex min-h-[34px] items-center"><NewDocumentNumber type="rfq" projectId={form.projectId} override={numberOverride} onOverride={setNumberOverride} className="text-[13px]" /></span></Labelled>}
              <Labelled label="Trade"><RfqNameField value={form.trade} options={trades} placeholder="Pick a trade" onChange={(trade) => set({ trade })} testId="field-trade" /></Labelled>
              <Labelled label="Stage"><RfqNameField value={form.stage} options={stages} placeholder="Pick a stage" onChange={(stage) => set({ stage })} testId="field-stage" /></Labelled>
              <Labelled label="Response due"><RfqDateField value={form.dueDate} onChange={(dueDate) => set({ dueDate })} testId="field-due" /></Labelled>
              <Labelled label="Work deadline"><RfqDateField value={form.deadline} onChange={(deadline) => set({ deadline })} testId="field-deadline" /></Labelled>
              <Labelled label="Estimate ex GST" hint={form.estimate !== null && total > 0 && form.estimate !== total ? <button type="button" className="hover:text-foreground" onClick={() => set({ estimate: null })}>Use lines, {money(total)}</button> : null}>
                <span className="relative block">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-muted-foreground">$</span>
                  <NumericInput
                    value={estimate === null ? null : centsToDollars(estimate)} decimals={2} min={0} placeholder="From the lines" className={cn(FIELD, "pl-6")} data-testid="input-estimate"
                    onCommit={(v) => { const cents = v === null ? null : dollarsToCents(v); if (cents !== estimate) set({ estimate: cents }); }}
                  />
                </span>
              </Labelled>
            </div>
          </div>

          <Section title="Line items" hint="Prices are for you. Suppliers only see the item, quantity and unit." testId="section-lines">
            <div className="overflow-hidden rounded-lg border border-[hsl(var(--sheet-border))]" data-testid="rfq-lines">
              <div className={cn(LINE_GRID, "bg-[hsl(var(--sheet-tint))] py-2 text-xs text-muted-foreground")}>
                <span className="hidden sm:block">#</span><span className="col-span-4 pl-1.5 sm:col-span-1">Item / description</span><span className="pr-1.5 text-right">Qty</span><span className="pl-1.5">Unit</span>
                <span className="pr-1.5 text-right">Estimate ex GST</span><span className="hidden text-right sm:block">Total ex GST</span><span />
              </div>
              {sections.map((s, index) => (
                <div key={s.uid} data-testid={`section-${index}`}>
                  {(s.name || index > 0) && (
                    <div className="flex items-center gap-1.5 border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-band))] px-3 py-1">
                      <input
                        value={s.name} autoFocus={!s.name} onChange={(e) => editSection(s.uid, { name: e.target.value })} placeholder="Section name" aria-label="Section name"
                        className={cn(CELL, "flex-1 font-semibold sm:ml-[34px]")} data-testid={`input-section-${index}`}
                      />
                      <span className="flex-shrink-0 text-[13px] font-semibold tabular-nums">{money(sumLines(s.lines))}</span>
                      <RemoveButton label={`Remove section ${s.name}`} onClick={() => editSections((all) => { const rest = all.filter((x) => x.uid !== s.uid); return rest.length ? rest : [newSection("", [newLine()])]; })} />
                    </div>
                  )}
                  {s.lines.map((l) => {
                    const sum = lineTotal(l);
                    return (
                      <div key={l.uid} className={cn(LINE_GRID, "border-t border-[hsl(var(--sheet-border))] py-1")} data-testid="rfq-line">
                        <span className="hidden pt-1.5 text-[13px] tabular-nums text-muted-foreground sm:block">{++n}</span>
                        <AutoTextarea
                          minRows={1} maxRows={8} value={l.description} onChange={(e) => editLine(l.uid, { description: e.target.value })} placeholder="Describe the item" aria-label="Description"
                          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); const at = s.lines.indexOf(l); editSection(s.uid, { lines: [...s.lines.slice(0, at + 1), newLine(), ...s.lines.slice(at + 1)] }); } }}
                          autoFocus={dirty && !l.description && !l.id} className={cn(CELL, "col-span-4 h-auto min-h-8 resize-none border-0 py-1.5 leading-5 shadow-none focus-visible:ring-1 focus-visible:ring-primary/50 sm:col-span-1 md:text-[13px]")} data-testid="line-description"
                        />
                        <NumericInput value={l.quantity} min={0} onCommit={(quantity) => { if (quantity !== l.quantity) editLine(l.uid, { quantity, lineTotal: null }); }} aria-label="Quantity" className={cn(CELL, "text-right")} data-testid="line-quantity" />
                        <input value={l.unit} onChange={(e) => editLine(l.uid, { unit: e.target.value })} aria-label="Unit" placeholder="each" className={CELL} data-testid="line-unit" />
                        <NumericInput
                          value={l.unitPrice === null ? null : centsToDollars(l.unitPrice)} decimals={2} aria-label="Estimate ex GST" placeholder="0.00" className={cn(CELL, "text-right")} data-testid="line-price"
                          onCommit={(v) => { const unitPrice = v === null ? null : dollarsToCents(v); if (unitPrice !== l.unitPrice) editLine(l.uid, { unitPrice, lineTotal: null }); }}
                        />
                        <span className="hidden pt-1.5 text-right text-[13px] tabular-nums sm:block">{sum === null ? <span className="text-[hsl(var(--mdt-faint))]">—</span> : money(sum)}</span>
                        <RemoveButton label="Remove line" onClick={() => editSection(s.uid, { lines: s.lines.filter((x) => x.uid !== l.uid) })} />
                      </div>
                    );
                  })}
                  <div className="border-t border-[hsl(var(--sheet-border))] px-3 py-1.5 sm:pl-[52px]">
                    <button type="button" className={cn(textButton, "text-xs")} onClick={() => editSection(s.uid, { lines: [...s.lines, newLine()] })} data-testid={`button-add-line-${index}`}>+ Add line</button>
                  </div>
                </div>
              ))}
              <div className="flex justify-between gap-3 border-t border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-tint))] px-3 py-2.5 text-[13px] font-semibold">
                <span className="sm:pl-10">Estimate total <span className="font-normal text-muted-foreground">ex GST</span></span>
                <span className="tabular-nums sm:pr-[34px]" data-testid="lines-total">{money(total)}</span>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
              <button type="button" className={textButton} onClick={() => editSections((all) => [...all, newSection("", [newLine()])])} data-testid="button-add-section">+ Add section</button>
              <button type="button" className={cn(textButton, "disabled:opacity-50")} disabled={!form.projectId} title={form.projectId ? undefined : "Pick a project first"} onClick={() => setDialog("lines")} data-testid="button-add-from-estimate">+ Add from estimate / scope</button>
            </div>
          </Section>

          {!editing && (
            <Section
              title="Suppliers" testId="section-suppliers"
              hint={suppliers.length ? `${suppliers.length} supplier RFQ${suppliers.length === 1 ? "" : "s"} · ${sending} to send, ${suppliers.length - sending} tracked only` : undefined}
            >
              {suppliers.length > 0 && (
                <div className="mb-3 rounded-lg border border-[hsl(var(--sheet-border))] text-[13px]">
                  <div className={cn(SUPPLIER_GRID, "hidden rounded-t-lg bg-[hsl(var(--sheet-tint))] px-3 py-2 text-xs text-muted-foreground")}><span>Supplier</span><span>Email</span><span>Contact</span><span>Delivery</span><span /></div>
                  {suppliers.map((s) => (
                    <div key={s.supplierId} className={cn(SUPPLIER_GRID, "relative space-y-1.5 border-t border-[hsl(var(--sheet-border))] px-3 py-2 first:border-t-0 sm:space-y-0")} data-testid={`supplier-row-${s.supplierId}`}>
                      <span className="block break-words pr-8 font-medium sm:pr-0">{s.supplierName}</span>
                      <span className="block min-w-0">
                        <input
                          type="email" value={s.supplierEmail} onChange={(e) => editSupplier(s.supplierId, { supplierEmail: e.target.value })} placeholder="Add an email" aria-label={`Email for ${s.supplierName}`}
                          className={cn(CELL, "-ml-1.5")} data-testid={`supplier-email-${s.supplierId}`}
                        />
                        {!hasEmail(s) && <span className="block text-xs text-[hsl(var(--mdt-danger))]">No email — stays Track only</span>}
                      </span>
                      <span className="block break-words text-muted-foreground">{s.contactName || <span className="hidden sm:inline">—</span>}</span>
                      <Select value={willSend(s) ? "send" : "track"} disabled={!hasEmail(s)} onValueChange={(v) => { if (v) editSupplier(s.supplierId, { delivery: v as DraftSupplier["delivery"] }); }}>
                        <SelectTrigger className="h-8 w-[132px] text-[13px]" data-testid={`supplier-delivery-${s.supplierId}`}><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="track">Track only</SelectItem><SelectItem value="send">Send</SelectItem></SelectContent>
                      </Select>
                      <span className="absolute right-3 top-0.5 !mt-0 sm:static"><RemoveButton label={`Remove ${s.supplierName}`} onClick={() => { setSuppliers((all) => all.filter((x) => x !== s)); setDirty(true); }} /></span>
                    </div>
                  ))}
                </div>
              )}
              <SupplierPicker
                align="start" trade={form.trade} taken={new Set(suppliers.map((s) => s.supplierId))}
                onPick={(s) => { setSuppliers((all) => [...all, { ...s, supplierEmail: s.supplierEmail ?? "", delivery: s.supplierEmail ? "send" : "track" }]); setDirty(true); }}
                trigger={<button type="button" className={textButton} data-testid="button-add-supplier">+ Add supplier</button>}
              />
            </Section>
          )}

          <Section title="Scope notes" hint="Suppliers see these" testId="section-scope-notes">
            <AutoTextarea minRows={3} maxRows={20} value={form.scope} onChange={(e) => set({ scope: e.target.value })} placeholder="Anything the lines don't cover: access, finishes, what to allow for." aria-label="Scope notes" className="text-[13px] md:text-[13px]" data-testid="textarea-scope" />
          </Section>
          <Section title="Attachments" hint="Plans and specs sent to every supplier" testId="section-attachments">
            <RfqAttachments files={files} onChange={(f) => { setFiles(f); setDirty(true); }} />
          </Section>
          <Section
            title="Terms" testId="section-terms"
            actions={termChoices.length > 0 && (
              <Select value="" onValueChange={(v) => { const t = termChoices.find((c) => c.id === v); if (t) set({ terms: t.text }); }}>
                <SelectTrigger className="h-7 w-44 text-xs" data-testid="select-terms"><SelectValue placeholder="Use saved terms" /></SelectTrigger>
                <SelectContent>{termChoices.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
              </Select>
            )}
          >
            <AutoTextarea minRows={3} maxRows={14} value={form.terms} onChange={(e) => set({ terms: e.target.value })} placeholder={standardTerms ? `Leave empty to use ${standardTerms.name}` : "Payment, insurance, site rules…"} aria-label="Terms" className="text-[13px] md:text-[13px]" data-testid="textarea-terms" />
          </Section>
          <Section title="Internal notes" hint="Only your team sees these" testId="section-notes">
            <AutoTextarea minRows={2} maxRows={14} value={form.notes} onChange={(e) => set({ notes: e.target.value })} aria-label="Internal notes" className="text-[13px] md:text-[13px]" data-testid="textarea-notes" />
          </Section>
        </div>
      </div>

      {form.projectId && (
        <AddFromEstimateDialog
          open={dialog === "lines"} onOpenChange={(o) => setDialog(o ? "lines" : null)} projectId={form.projectId} usedEstimateItems={usedEstimateItems}
          onAdd={(added) => editSections((all) => mergeSections(all, added))}
        />
      )}
      <ConfirmDialog
        open={dialog === "discard"} onOpenChange={(o) => setDialog(o ? "discard" : null)} title={editing ? "Leave without saving?" : "Discard this RFQ?"} destructive
        confirmLabel={editing ? "Leave" : "Discard"} cancelLabel="Keep editing" description="What you've changed here will be lost." onConfirm={leave}
      />
    </div>
  );
}

function Labelled({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return <div className="min-w-0"><p className="mb-1 text-xs text-muted-foreground">{label}</p>{children}{hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}</div>;
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" aria-label={label} onClick={onClick} className="flex h-8 w-7 flex-shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>;
}
