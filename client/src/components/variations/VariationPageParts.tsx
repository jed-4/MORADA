/** The pieces of the variation page: its bar, the four figures, and the right rail. */
import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowLeft, ArrowUpRight, ChevronRight, Download, Loader2, X } from "lucide-react";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { useAuth } from "@/hooks/use-auth";
import { usePermission } from "@/hooks/use-permission";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import type { VariationNote } from "@shared/schema";
import { variationDate } from "./variationUi";

const LINE = "border-[hsl(var(--sheet-border))]";

export const barButton =
  "inline-flex h-7 flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] border border-[hsl(var(--sheet-border))] bg-card px-2.5 text-xs font-medium text-foreground hover:bg-[hsl(var(--mdt-hover))] disabled:opacity-50";
export const smallButton =
  "inline-flex h-6 flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-tint))] px-2 text-[11px] font-medium text-foreground hover:bg-[hsl(var(--sheet-band))] disabled:opacity-50";

export function VariationBar({ label, status, onBack, children }: { label: string; status?: ReactNode; onBack: () => void; children?: ReactNode }) {
  return (
    <div className={cn("flex h-11 flex-shrink-0 items-center gap-2 border-b px-3 md:px-5", LINE)} data-testid="header-variation">
      <button type="button" onClick={onBack} aria-label="Back to variations" className="-ml-1 flex h-7 min-w-0 items-center gap-1.5 rounded-md pr-1.5 hover:bg-[hsl(var(--mdt-hover))]" data-testid="button-back">
        <ArrowLeft className="ml-1 h-4 w-4 flex-shrink-0" />
        <span className="whitespace-nowrap text-[13px] font-semibold tabular-nums">{label}</span>
      </button>
      {status}
      <span className="flex-1" />
      <div className="flex flex-shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

export interface VariationStat { label: string; value: string; sub: string; accent?: boolean; testId: string }

/** 2×2 on a phone, one band above. */
export function VariationStats({ stats }: { stats: VariationStat[] }) {
  return (
    <div
      className={cn("grid grid-cols-2 gap-1.5 md:grid-cols-4 md:gap-0 md:rounded-lg md:border md:bg-[hsl(var(--sheet-tint))] md:px-4 md:py-3 md:divide-x md:divide-[hsl(var(--sheet-border))]", LINE)}
      data-testid="variation-stats"
    >
      {stats.map((s) => (
        <div key={s.testId} className={cn("min-w-0 rounded-[7px] border bg-[hsl(var(--sheet-tint))] px-2.5 py-2 md:rounded-none md:border-y-0 md:border-r-0 md:bg-transparent md:px-4 md:py-0 md:first:border-l-0 md:first:pl-0", LINE)} data-testid={s.testId}>
          <p className="text-[10px] font-semibold uppercase tracking-[0.03em] text-[hsl(var(--mdt-faint))]">{s.label}</p>
          <p className={cn("mt-0.5 text-sm font-bold tabular-nums md:text-lg md:leading-6", s.accent && "text-primary dark:text-[hsl(270_30%_78%)]")}>{s.value}</p>
          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{s.sub}</p>
        </div>
      ))}
    </div>
  );
}

export function SectionTitle({ children, hint, actions }: { children: ReactNode; hint?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.03em] text-muted-foreground">
        {children}
        {hint && <span className="ml-2 font-normal normal-case tracking-normal tabular-nums">{hint}</span>}
      </h2>
      {actions}
    </div>
  );
}

/** One line that opens. <details>, not a button: the locked page's fieldset
 *  disables buttons, and a sent variation still has to be readable. */
export function FoldRow({ title, hint, open, tone, children, testId }: {
  title: ReactNode; hint?: ReactNode; open?: boolean; tone?: "note"; children: ReactNode; testId?: string;
}) {
  return (
    <details open={open} className={cn("group rounded-[7px] border", tone === "note" ? NOTE_BOX : cn(LINE, "bg-card"))} data-testid={testId}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-[9px] text-xs [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3 w-3 flex-shrink-0 text-[hsl(var(--mdt-faint))] transition-transform group-open:rotate-90" aria-hidden />
        <span className="flex-shrink-0 font-medium">{title}</span>
        <span className="ml-auto min-w-0 truncate text-right text-[11.5px] text-muted-foreground">{hint}</span>
      </summary>
      <div className={cn("border-t px-3 py-3", tone === "note" ? "border-inherit" : LINE)}>{children}</div>
    </details>
  );
}

const NOTE_BOX = "border-[#eaddbb] bg-[#fdf9ee] dark:border-[#5c4f30] dark:bg-[#332d1f]";

/** A block in the right rail: a heading and a hairline, or a line that opens on a phone. */
export function RailSection({ title, hint, phone, children, testId }: { title: string; hint?: ReactNode; phone: boolean; children: ReactNode; testId?: string }) {
  if (phone) return <FoldRow title={title} hint={hint} testId={testId}>{children}</FoldRow>;
  return (
    <section className={cn("border-b pb-4 last:border-b-0", LINE)} data-testid={testId}>
      <SectionTitle>{title}</SectionTitle>
      {children}
    </section>
  );
}

export function RailFact({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1 text-xs" data-testid={testId}>
      <span className="flex-shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-right">{children}</span>
    </div>
  );
}

// ── linked records ────────────────────────────────────────────────────────

const CHIP = "inline-flex max-w-full items-center gap-1 rounded-[5px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet-tint))] px-1.5 py-0.5 text-[11px] hover:bg-[hsl(var(--sheet-band))]";

function Chip({ href, children, testId }: { href: string; children: ReactNode; testId?: string }) {
  const [, navigate] = useLocation();
  return (
    <a href={href} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); navigate(href); }} className={CHIP} data-testid={testId}>
      <span className="truncate">{children}</span><ArrowUpRight className="h-3 w-3 flex-shrink-0 text-muted-foreground" aria-hidden />
    </a>
  );
}
const none = <span className="text-[hsl(var(--mdt-faint))]">—</span>;

/** The invoice, budget lines, POs and allowances this variation touches. */
function useVariationLinks(variationId: string, projectId: string | undefined) {
  const canInvoice = usePermission("projects.invoices", "view");
  const { data: invoiceLinks = [] } = useQuery<Array<{ variationId: string; invoiceId: string; invoiceNumber: string | null }>>({
    queryKey: ["/api/invoice-variations/by-project", projectId],
    queryFn: () => apiRequest(`/api/invoice-variations/by-project?projectId=${projectId}`, "GET"),
    enabled: !!projectId && canInvoice,
  });
  const { data: pos = [] } = useQuery<Array<{ id: string; poNumber: string | null }>>({ queryKey: [`/api/variations/${variationId}/purchase-orders`] });
  return { canInvoice, invoices: invoiceLinks.filter((l) => l.variationId === variationId), pos };
}

export function LinkedRecords({ phone, projectId, variationId, status, onApprove, costCodes, allowances }: {
  phone: boolean;
  projectId: string;
  variationId: string;
  status: string;
  /** Opens the approve step, for "+ Create on approval". */
  onApprove: () => void;
  costCodes: { id: string; label: string }[];
  allowances: { id: string | null; label: string }[];
}) {
  const [, navigate] = useLocation();
  const links = useVariationLinks(variationId, projectId);
  const base = `/projects/${projectId}`;
  const hint = [links.invoices[0]?.invoiceNumber, costCodes.length ? `Budget ${costCodes[0].label.split(" · ")[0]}` : null, links.pos[0]?.poNumber].filter(Boolean).join(" · ") || "None";
  const plum = cn(CHIP, "font-medium text-primary dark:text-[hsl(270_30%_78%)] disabled:cursor-default disabled:opacity-60");
  const row = (label: string, content: ReactNode, testId: string) => (
    <div className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-2 py-1 text-xs" data-testid={testId}>
      <span className="pt-0.5 text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-wrap justify-end gap-1">{content}</span>
    </div>
  );
  return (
    <RailSection phone={phone} title="Linked Records" hint={hint} testId="section-linked-records">
      {links.canInvoice && row("Client invoice", links.invoices.length ? (
        links.invoices.map((l) => <Chip key={l.invoiceId} href={`${base}/client-invoices/${l.invoiceId}`} testId={`link-invoice-${l.invoiceId}`}>{l.invoiceNumber || "Invoice"}</Chip>)
      ) : status === "approved" ? (
        <button type="button" className={plum} onClick={() => navigate(`${base}/client-invoices/new?variationId=${variationId}`)} data-testid="button-create-invoice">+ Create invoice</button>
      ) : status === "rejected" ? none : (
        <button type="button" className={plum} disabled={status !== "pending"} title={status === "pending" ? "Approve it, then start the invoice" : "Send it for approval first"} onClick={onApprove} data-testid="button-create-invoice-on-approval">
          + Create on approval
        </button>
      ), "linked-invoice")}
      {row("Budget", costCodes.length ? costCodes.map((c) => <Chip key={c.id} href={`${base}/budget`}>{c.label}</Chip>) : none, "linked-budget")}
      {row("Purchase orders", links.pos.length ? links.pos.map((p) => <Chip key={p.id} href={`${base}/purchase-orders/${p.id}`}>{p.poNumber || "PO"}</Chip>) : none, "linked-pos")}
      {row("Allowances", allowances.length ? allowances.map((a, i) => (
        <Chip key={a.id ?? i} href={a.id ? `${base}/allowances/${a.id}` : `${base}/allowances`}>{a.label}</Chip>
      )) : none, "linked-allowances")}
    </RailSection>
  );
}

// ── internal notes ────────────────────────────────────────────────────────

type NoteRow = VariationNote & { authorName: string | null };
export const useVariationNotes = (variationId: string) =>
  useQuery<NoteRow[]>({ queryKey: [`/api/variations/${variationId}/notes`] });

export function VariationNotes({ variationId, phone }: { variationId: string; phone: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [text, setText] = useState<string | null>(null);
  const { data: notes = [] } = useVariationNotes(variationId);
  const refresh = () => queryClient.invalidateQueries({ queryKey: [`/api/variations/${variationId}/notes`] });
  const failed = (e: Error) => toast({ title: "Couldn't save the note", description: e.message, variant: "destructive" });
  const add = useMutation({
    mutationFn: (body: string) => apiRequest(`/api/variations/${variationId}/notes`, "POST", { body }),
    onSuccess: () => { setText(null); refresh(); },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/variations/${variationId}/notes/${id}`, "DELETE"),
    onSuccess: refresh,
    onError: failed,
  });
  const addLink = text === null && (
    <button type="button" onClick={() => setText("")} className="flex-shrink-0 text-[11px] font-medium text-primary hover:underline dark:text-[hsl(270_30%_78%)]" data-testid="button-add-note">+ Add note</button>
  );
  const body = (
    <div className="space-y-2.5">
      {text !== null && (
        <div className="space-y-1.5">
          <AutoTextarea autoFocus minRows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="For the team only" className="bg-card text-xs" data-testid="textarea-note" />
          <div className="flex justify-end gap-1.5">
            <button type="button" className={smallButton} onClick={() => setText(null)}>Cancel</button>
            <button type="button" className={cn(smallButton, "border-primary bg-primary text-primary-foreground hover:bg-primary/90")} disabled={!text.trim() || add.isPending} onClick={() => add.mutate(text.trim())} data-testid="button-save-note">
              {add.isPending && <Loader2 className="h-3 w-3 animate-spin" />}Save note
            </button>
          </div>
        </div>
      )}
      {notes.map((n) => (
        <div key={n.id} className="group/note text-[11.5px] leading-4" data-testid={`note-${n.id}`}>
          <p className="whitespace-pre-wrap break-words">{n.body}</p>
          <p className="mt-0.5 flex items-center gap-1 text-[10.5px] text-[#80642f] dark:text-[#cdb27a]">
            {n.authorName ?? "Someone"} · {variationDate(n.createdAt)}
            {n.authorId === user?.id && (
              <button type="button" aria-label="Delete note" onClick={() => remove.mutate(n.id)} disabled={remove.isPending} className="ml-auto opacity-60 hover:opacity-100 md:opacity-0 md:group-hover/note:opacity-100 md:focus:opacity-100"><X className="h-3 w-3" /></button>
            )}
          </p>
        </div>
      ))}
    </div>
  );
  const only = "Team only — never shown to client";
  if (phone) {
    return (
      <FoldRow tone="note" title="Internal Notes (Team only)" hint={notes.length ? `${notes.length} note${notes.length === 1 ? "" : "s"} · ${variationDate(notes[0].createdAt)}` : "None yet"} testId="section-internal-notes">
        <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-[#80642f] dark:text-[#cdb27a]"><span>{only}</span>{addLink}</div>
        {body}
      </FoldRow>
    );
  }
  return (
    <section className={cn("rounded-[7px] border px-3 py-2.5", NOTE_BOX)} data-testid="section-internal-notes">
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <div className="text-[#80642f] dark:text-[#cdb27a]">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.03em]">Internal Notes</h2>
          <p className="text-[10.5px]">{only}</p>
        </div>
        {addLink}
      </div>
      {body}
    </section>
  );
}

/** The document as the client signed it, or a plain word that there's no copy. */
export function SignedDocument({ variationId, send }: { variationId: string; send: { id: string; hasPdf?: boolean } }) {
  return send.hasPdf ? (
    <a href={`/api/variations/${variationId}/sends/${send.id}/pdf`} target="_blank" rel="noopener noreferrer" className={cn(smallButton, "mt-2")} data-testid="link-signed-document">
      <Download className="h-3 w-3" />Download signed PDF
    </a>
  ) : (
    <p className="mt-2 text-[11px] text-muted-foreground" data-testid="text-no-archived-pdf">No copy of the signed PDF was archived.</p>
  );
}

