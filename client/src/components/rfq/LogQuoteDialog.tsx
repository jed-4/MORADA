import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Paperclip, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/ui/numeric-input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useUpload } from "@/hooks/use-upload";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { centsToDollars, dollarsToCents, exGstFromInc, incGstFromEx } from "@shared/money";
import type { SupplierRfq } from "@shared/rfqSummary";
import { money, quoteFiles, refreshRfqs, RfqDateField } from "./rfqUi";

export interface LogQuoteTarget {
  /** The RFQs a quote can be logged against, each with its suppliers. */
  rfqs: { id: string; number: string; title: string; rows: SupplierRfq[] }[];
  /** Start on this supplier. */
  key?: string;
  /** Change the quote that's there instead of logging a newer one. */
  edit?: boolean;
}

const BOX = "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring";
const OTHER = "__other__";
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const blank = {
  supplier: "", otherName: "", basis: "ex" as "ex" | "inc", amount: null as number | null, reference: "",
  received: null as Date | null, validUntil: null as Date | null, leadTime: "", inclusions: "", exclusions: "", notes: "",
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0 space-y-1 font-normal"><span className="text-xs text-muted-foreground">{label}</span>{children}</label>;
}

export function LogQuoteDialog({ target, onClose }: { target: LogQuoteTarget | null; onClose: () => void }) {
  const { toast } = useToast();
  const { uploadFile } = useUpload();
  const picker = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(target);
  const [form, setForm] = useState(blank);
  const [kept, setKept] = useState<{ name: string; url: string }[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const set = (patch: Partial<typeof blank>) => setForm((f) => ({ ...f, ...patch }));

  const all = (shown?.rfqs ?? []).flatMap((rfq) => rfq.rows.map((row) => ({ rfq, row })));
  const many = (shown?.rfqs.length ?? 0) > 1;

  useEffect(() => {
    if (!target) return;
    setShown(target);
    const rows = target.rfqs.flatMap((r) => r.rows);
    const start = rows.find((r) => r.key === target.key) ?? (rows.length === 1 ? rows[0] : undefined);
    const q = target.edit ? start?.quote : null;
    setFiles([]);
    setKept(quoteFiles(q ?? null));
    setForm(q ? {
      ...blank, supplier: start!.key, amount: centsToDollars(start!.exGst!), reference: q.quoteReference ?? "",
      received: new Date(q.receivedAt ?? q.submittedAt ?? q.createdAt), validUntil: q.validUntil ? new Date(q.validUntil) : null,
      leadTime: q.leadTime ?? "", inclusions: q.inclusions ?? "", exclusions: q.exclusions ?? "", notes: q.notes ?? "",
    } : { ...blank, supplier: start?.key ?? (rows.length ? "" : OTHER), received: today() });
  }, [target]);

  const chosen = all.find((o) => o.row.key === form.supplier);
  const cents = form.amount === null ? 0 : dollarsToCents(form.amount);
  const inc = form.basis === "ex" ? incGstFromEx(cents) : cents;

  const save = useMutation({
    mutationFn: async () => {
      const attachments: { name: string; url: string; size?: number }[] = [...kept];
      for (const file of files) {
        const up = await uploadFile(file);
        if (!up) throw new Error(`Couldn't upload ${file.name}`);
        attachments.push({ name: file.name, url: up.objectPath, size: file.size });
      }
      const text = (s: string) => s.trim() || null;
      const body = {
        totalAmount: inc, quoteReference: text(form.reference), receivedAt: form.received?.toISOString() ?? null,
        validUntil: form.validUntil?.toISOString() ?? null, leadTime: text(form.leadTime),
        inclusions: text(form.inclusions), exclusions: text(form.exclusions), notes: text(form.notes), attachments,
      };
      if (shown!.edit) return apiRequest(`/api/rfq-quotes/${chosen!.row.quote!.id}`, "PATCH", body);
      return apiRequest("/api/rfq-quotes", "POST", {
        ...body, status: "pending", rfqId: chosen?.rfq.id ?? shown!.rfqs[0].id,
        supplierName: chosen?.row.name ?? form.otherName.trim(),
        supplierId: chosen?.row.recipient?.supplierId ?? null, recipientId: chosen?.row.recipient?.id,
      });
    },
    onSuccess: () => {
      refreshRfqs();
      toast({ title: shown!.edit ? "Quote updated" : `${chosen?.row.name ?? form.otherName.trim()} quote logged` });
      onClose();
    },
    onError: (e: any) => toast({ title: "Couldn't save the quote", description: e?.message, variant: "destructive" }),
  });

  if (!shown) return null;
  const ok = cents > 0 && (chosen || (form.supplier === OTHER && form.otherName.trim()));

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o && !save.isPending) onClose(); }}>
      <DialogContent className="max-w-lg" data-testid="dialog-log-quote">
        <DialogHeader className="text-left">
          <DialogTitle>{shown.edit ? "Edit quote" : "Log quote"}</DialogTitle>
          <DialogDescription>{many ? `${shown.rfqs.length} RFQs selected` : `${shown.rfqs[0].number} · ${shown.rfqs[0].title}`}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-[13px]">
          <Field label="Supplier">
            <Select value={form.supplier || undefined} onValueChange={(v) => { if (v) set({ supplier: v }); }} disabled={shown.edit}>
              <SelectTrigger data-testid="select-supplier"><SelectValue placeholder="Who quoted?" /></SelectTrigger>
              <SelectContent>
                {all.map(({ rfq, row }) => <SelectItem key={row.key} value={row.key}>{row.name}{many ? ` · ${rfq.number}` : ""}{row.quote && !shown.edit ? " · replaces their quote" : ""}</SelectItem>)}
                {!many && <SelectItem value={OTHER}>Someone else</SelectItem>}
              </SelectContent>
            </Select>
          </Field>
          {form.supplier === OTHER && (
            <Field label="Supplier name"><Input value={form.otherName} onChange={(e) => set({ otherName: e.target.value })} data-testid="input-other-supplier" /></Field>
          )}
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field label="Quote amount">
              <span className="relative block">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
                <NumericInput value={form.amount} onCommit={(amount) => set({ amount })} min={0} decimals={2} placeholder="0.00" className={`${BOX} pl-7 tabular-nums`} data-testid="input-quote-amount" />
              </span>
            </Field>
            <div className="flex h-9 rounded-md border p-0.5" role="radiogroup" aria-label="GST">
              {(["ex", "inc"] as const).map((b) => (
                <button key={b} type="button" role="radio" aria-checked={form.basis === b} onClick={() => set({ basis: b })}
                  className={cn("rounded px-2.5 text-xs", form.basis === b ? "bg-muted font-medium" : "text-muted-foreground")} data-testid={`basis-${b}`}>
                  {b} GST
                </button>
              ))}
            </div>
          </div>
          {cents > 0 && <p className="text-xs tabular-nums text-muted-foreground" data-testid="text-gst-split">{money(exGstFromInc(inc))} ex GST · {money(inc - exGstFromInc(inc))} GST · {money(inc)} inc GST</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Received"><RfqDateField value={form.received} onChange={(received) => set({ received })} testId="field-received" /></Field>
            <Field label="Valid until"><RfqDateField value={form.validUntil} onChange={(validUntil) => set({ validUntil })} testId="field-valid-until" /></Field>
            <Field label="Their quote number"><Input value={form.reference} onChange={(e) => set({ reference: e.target.value })} data-testid="input-quote-reference" /></Field>
            <Field label="Lead time"><Input value={form.leadTime} onChange={(e) => set({ leadTime: e.target.value })} placeholder="e.g. 2 weeks" /></Field>
          </div>
          <Field label="Inclusions"><Textarea rows={2} value={form.inclusions} onChange={(e) => set({ inclusions: e.target.value })} className="min-h-[56px] text-[13px]" data-testid="textarea-inclusions" /></Field>
          <Field label="Exclusions"><Textarea rows={2} value={form.exclusions} onChange={(e) => set({ exclusions: e.target.value })} className="min-h-[56px] text-[13px]" data-testid="textarea-exclusions" /></Field>
          <Field label="Notes (only your team sees these)"><Textarea rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} className="min-h-[56px] text-[13px]" /></Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => picker.current?.click()}><Paperclip className="mr-1.5 h-3.5 w-3.5" />Attach quote PDF</Button>
            <input ref={picker} type="file" multiple hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png" data-testid="input-quote-files"
              onChange={(e) => { const picked = Array.from(e.target.files ?? []); setFiles((f) => [...f, ...picked]); e.target.value = ""; }} />
            {[...kept.map((f, i) => ({ name: f.name, drop: () => setKept((k) => k.filter((_, j) => j !== i)) })), ...files.map((f, i) => ({ name: f.name, drop: () => setFiles((k) => k.filter((_, j) => j !== i)) }))].map((f, i) => (
              <span key={i} className="inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-xs">
                <span className="truncate">{f.name}</span>
                <button type="button" onClick={f.drop} aria-label={`Remove ${f.name}`}><X className="h-3 w-3 text-muted-foreground" /></button>
              </span>
            ))}
          </div>
        </div>
        <DialogFooter className="flex-row justify-end gap-2 sm:space-x-0">
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!ok || save.isPending} data-testid="button-save-quote">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{shown.edit ? "Save" : "Log quote"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
