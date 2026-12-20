/**
 * The invoices, scope items and purchase orders tied to a schedule item, as
 * chips that open the record, and a way to tie more on. A new item has no id to
 * tie to yet, so its choices wait in `pending` until it's saved.
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileText, Layers, Plus, Receipt, X, type LucideIcon } from "lucide-react";
import { scheduleInvoiceLinksKey, useScheduleInvoiceLinks, invoiceLinkText } from "@/components/schedule/ScheduleInvoiceBadge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePermission } from "@/hooks/use-permission";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

export type LinkKind = "scope" | "invoice" | "po";
export interface PendingLink { kind: LinkKind; id: string; label: string }
interface PO { id: string; poNumber: string; supplierName?: string | null; title?: string | null; status: string; scheduleItemId?: string | null }
interface ScopeRow { id: string; title?: string | null; name?: string | null; scheduleItemId?: string | null; poId?: string | null }

const KIND: Record<LinkKind, { label: string; icon: LucideIcon; chip: string }> = {
  invoice: { label: "Invoice", icon: Receipt, chip: "bg-[#F5F2F8] border-[#E2D9EB] text-[#5E4479] dark:bg-primary/20 dark:border-primary/40 dark:text-[#D5CAE0]" },
  scope: { label: "Scope", icon: Layers, chip: "bg-[#F1F8F4] border-[#CFE6D8] text-[#2F6F4E] dark:bg-[#5EA882]/15 dark:border-[#5EA882]/30 dark:text-[#8FD0AE]" },
  po: { label: "PO", icon: FileText, chip: "bg-[#FAF8F5] border-[#E5E2DC] text-[#2C2825] dark:bg-muted/30 dark:border-border dark:text-foreground" },
};

async function list<T>(url: string, pick?: (d: any) => T[]): Promise<T[]> {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(`Couldn't load (${r.status})`);
  const d = await r.json();
  const out = pick ? pick(d) : d;
  return Array.isArray(out) ? out : [];
}

/** The job's purchase orders, by the schedule item they're tied to. Empty for anyone who can't see POs. */
export function useSchedulePOs(projectId: string | undefined) {
  const canView = usePermission("financial.purchase_orders", "view");
  const { data: pos = [] } = useQuery<PO[]>({
    queryKey: ["/api/purchase-orders", { projectId }],
    queryFn: () => list<PO>(`/api/purchase-orders?projectId=${projectId}`, (d) => (Array.isArray(d) ? d : d.purchaseOrders)),
    enabled: !!projectId && canView,
  });
  const byItem = useMemo(() => {
    const map = new Map<string, PO[]>();
    for (const po of pos) if (po.scheduleItemId) map.set(po.scheduleItemId, [...(map.get(po.scheduleItemId) ?? []), po]);
    return map;
  }, [pos]);
  return { pos, byItem, canView };
}

/** Ties one record to a schedule item, or (null) unties it. */
export async function linkRecord(kind: LinkKind, id: string, scheduleItemId: string | null, projectId: string | undefined) {
  if (kind === "scope") await apiRequest(`/api/scope/${id}`, "PATCH", { scheduleItemId });
  if (kind === "invoice") await apiRequest(`/api/client-invoices/${id}`, "PATCH", { scheduleItemId });
  if (kind === "po") await apiRequest(`/api/purchase-orders/${id}/schedule-item`, "PATCH", { scheduleItemId });
  await queryClient.invalidateQueries({
    predicate: ({ queryKey: [first] }) =>
      typeof first === "string" && (
        kind === "scope" ? first.startsWith(`/api/projects/${projectId}/scope`)
        : kind === "po" ? first.startsWith("/api/purchase-orders")
        : first === scheduleInvoiceLinksKey(projectId)[0] || first.startsWith("/api/client-invoices") || first.startsWith("/api/cashflow")
      ),
  });
}

export function ScheduleLinks({ projectId, itemId, canEdit, pending, onPending }: {
  projectId: string;
  /** null while the item is being added. */
  itemId: string | null;
  canEdit: boolean;
  pending: PendingLink[];
  onPending: (links: PendingLink[]) => void;
}) {
  const { toast } = useToast();
  const { byItem, canView: seesInvoices } = useScheduleInvoiceLinks(projectId);
  const editsInvoices = usePermission("projects.invoices", "edit");
  const editsPOs = usePermission("financial.purchase_orders", "edit");
  const { pos, byItem: posByItem, canView: seesPOs } = useSchedulePOs(projectId);
  const { data: scope = [] } = useQuery<ScopeRow[]>({ queryKey: [`/api/projects/${projectId}/scope`] });
  const scopeName = (s: ScopeRow) => s.title || s.name || "Scope item";

  const change = useMutation({
    mutationFn: ({ kind, id, to }: { kind: LinkKind; id: string; to: string | null }) => linkRecord(kind, id, to, projectId),
    onError: (e: Error) => toast({ title: "Couldn't change the link", description: e.message.replace(/^\d+:\s*/, ""), variant: "destructive" }),
  });

  const chips: (PendingLink & { href: string; fixed?: boolean })[] = [];
  if (itemId) {
    for (const l of byItem.get(itemId) ?? []) chips.push({ kind: "invoice", id: l.invoiceId, label: invoiceLinkText(l), href: `/projects/${projectId}/client-invoices/${l.invoiceId}` });
    const tied = scope.filter((s) => s.scheduleItemId === itemId);
    for (const s of tied) chips.push({ kind: "scope", id: s.id, label: scopeName(s), href: `/projects/${projectId}/scope` });
    const direct = posByItem.get(itemId) ?? [];
    for (const po of direct) chips.push({ kind: "po", id: po.id, label: po.poNumber, href: `/projects/${projectId}/purchase-orders/${po.id}` });
    // A PO on a linked scope item belongs here too; it's untied on the scope item, not here.
    for (const po of pos) {
      if (direct.includes(po) || !tied.some((s) => s.poId === po.id)) continue;
      chips.push({ kind: "po", id: po.id, label: po.poNumber, href: `/projects/${projectId}/purchase-orders/${po.id}`, fixed: true });
    }
  } else {
    for (const l of pending) chips.push({ ...l, href: "" });
  }

  const mayEdit = (kind: LinkKind) => canEdit && (kind === "scope" || (kind === "invoice" ? seesInvoices && editsInvoices : seesPOs && editsPOs));
  const add = (kind: LinkKind, id: string, label: string) =>
    itemId ? change.mutate({ kind, id, to: itemId }) : onPending([...pending, { kind, id, label }]);
  const remove = (kind: LinkKind, id: string) =>
    itemId ? change.mutate({ kind, id, to: null }) : onPending(pending.filter((l) => l.kind !== kind || l.id !== id));
  const has = (kind: LinkKind, id: string) => chips.some((c) => c.kind === kind && c.id === id);

  const kinds = (["scope", "invoice", "po"] as const).filter(mayEdit);
  return (
    <div className="space-y-2" data-testid="schedule-item-links">
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => {
            const { icon: Icon, label, chip } = KIND[c.kind];
            const body = <><Icon className="h-3 w-3 flex-shrink-0" /><span className="opacity-70">{label}</span><span className="truncate font-medium">{c.label}</span></>;
            return (
              <span key={`${c.kind}-${c.id}`} className={cn("inline-flex h-[26px] max-w-full items-center rounded-[5px] border text-[11.5px]", chip)}>
                {c.href
                  ? <Link href={c.href} className="inline-flex h-full min-w-0 items-center gap-1.5 px-2 hover:underline" data-testid={`link-${c.kind}-${c.id}`}>{body}</Link>
                  : <span className="inline-flex min-w-0 items-center gap-1.5 px-2">{body}</span>}
                {mayEdit(c.kind) && !c.fixed && (
                  <button type="button" aria-label={`Unlink ${c.label}`} title="Unlink" onClick={() => remove(c.kind, c.id)} className="flex h-full items-center pr-1.5 opacity-60 hover:opacity-100" data-testid={`button-unlink-${c.kind}-${c.id}`}><X className="h-3 w-3" /></button>
                )}
              </span>
            );
          })}
        </div>
      )}
      {!chips.length && !kinds.length && <p className="text-xs text-muted-foreground">Nothing linked</p>}
      {kinds.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {kinds.includes("scope") && <Picker kind="scope" rows={scope.filter((s) => !has("scope", s.id)).map((s) => ({ id: s.id, label: scopeName(s), note: s.scheduleItemId ? "linked to another item" : "" }))} onPick={add} />}
          {kinds.includes("invoice") && <InvoicePicker projectId={projectId} skip={(id) => has("invoice", id)} onPick={add} />}
          {kinds.includes("po") && <Picker kind="po" rows={pos.filter((po) => po.status !== "cancelled" && !has("po", po.id)).map((po) => ({ id: po.id, label: po.poNumber, note: [po.supplierName || po.title, po.scheduleItemId ? "linked to another item" : ""].filter(Boolean).join(" · ") }))} onPick={add} />}
        </div>
      )}
    </div>
  );
}

interface Row { id: string; label: string; note?: string }

function InvoicePicker({ projectId, skip, onPick }: { projectId: string; skip: (id: string) => boolean; onPick: (kind: LinkKind, id: string, label: string) => void }) {
  const { data = [] } = useQuery<{ id: string; name: string; invoiceNumber: string | null; status: string; totalAmount: number; scheduleItemId?: string | null }[]>({
    queryKey: ["/api/client-invoices", { projectId }],
    queryFn: () => list(`/api/client-invoices?projectId=${projectId}`),
  });
  const rows = data
    .filter((i) => i.status !== "cancelled" && !skip(i.id))
    .map((i) => ({ id: i.id, label: invoiceLinkText(i), note: [i.name, i.scheduleItemId ? "linked to another item" : ""].filter(Boolean).join(" · ") }));
  return <Picker kind="invoice" rows={rows} onPick={onPick} />;
}

function Picker({ kind, rows, onPick }: { kind: LinkKind; rows: Row[]; onPick: (kind: LinkKind, id: string, label: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const found = rows.filter((r) => `${r.label} ${r.note ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); setQ(""); }}>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex h-[26px] items-center gap-1 rounded-[5px] border border-[hsl(var(--sheet-border))] bg-[#FAF8F5] px-2.5 text-[11.5px] font-medium hover:bg-[hsl(var(--mdt-hover))] dark:bg-muted/30" data-testid={`button-link-${kind}`}>
          <Plus className="h-3 w-3" />Link {KIND[kind].label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] max-w-[calc(100vw-24px)] p-1">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search..." aria-label={`Search ${KIND[kind].label}`} className="h-8 w-full border-b border-border bg-transparent px-2 text-base outline-none md:text-xs" />
        <div className="max-h-60 overflow-y-auto pt-1">
          {found.map((r) => (
            <button key={r.id} type="button" onClick={() => { setOpen(false); onPick(kind, r.id, r.label); }} className="block w-full rounded px-2 py-1.5 text-left hover:bg-[hsl(var(--mdt-hover))]" data-testid={`option-link-${kind}-${r.id}`}>
              <span className="block truncate text-xs font-medium">{r.label}</span>
              {r.note && <span className="block truncate text-[11px] text-muted-foreground">{r.note}</span>}
            </button>
          ))}
          {!found.length && <p className="px-2 py-2 text-xs text-muted-foreground">{rows.length ? "None found" : "None on this job yet"}</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
