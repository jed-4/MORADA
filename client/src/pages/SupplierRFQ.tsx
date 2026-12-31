/** One supplier's side of an RFQ: how it reached them, and what they came back with. */
import { NumberText } from "@/components/documents/DocumentNumber";
import { supplierRfqNumber } from "@shared/documentNumbers";
import { useState } from "react";
import { useLocation, useParams } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { Loader2, MoreHorizontal, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DocumentPreviewModal } from "@/components/ui/DocumentPreviewModal";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { documentFileName } from "@shared/documentFileName";
import { formatRfqMoment, quoteBelongsTo } from "@shared/rfqSummary";
import { AcceptQuoteDialog, type AcceptTarget } from "@/components/rfq/AcceptQuoteDialog";
import { LogQuoteDialog, type LogQuoteTarget } from "@/components/rfq/LogQuoteDialog";
import { SendRFQDialog } from "@/components/rfq/SendRFQDialog";
import { receivedOn } from "@/components/rfq/rfqRegister";
import { barButton, Fact, QuoteFacts, RfqBar, RfqMissing, Section, textButton, useRfqCrumbs } from "@/components/rfq/RfqPageParts";
import { ACCEPT_FILL, canAccept, money, refreshRfqs, rfqPath, SupplierStatusDot, useRfqBundle, VsEstimate } from "@/components/rfq/rfqUi";
import { useRfqDocument } from "@/components/rfq/useRfqPdf";

export default function SupplierRFQ() {
  const { id, supplierKey, projectId } = useParams<{ id: string; supplierKey: string; projectId?: string }>();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { view, isLoading, data } = useRfqBundle(id);
  const row = view?.rows.find((r) => r.key === supplierKey);
  const number = supplierRfqNumber(view?.rfq.rfqNumber, row?.recipient?.letter);
  useRfqCrumbs(projectId, view?.rfq, row?.recipient?.letter ? number : row?.name);
  const { render, project, ready } = useRfqDocument(view?.rfq.projectId);

  const [accepting, setAccepting] = useState<AcceptTarget | null>(null);
  const [logging, setLogging] = useState<LogQuoteTarget | null>(null);
  const [dialog, setDialog] = useState<"send" | "preview" | "remove" | "delete-quote" | null>(null);
  const [email, setEmail] = useState<string | null>(null);

  const failed = (title: string) => (e: any) => toast({ title, description: e?.message, variant: "destructive" });
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiRequest(`/api/rfq-recipients/${row!.recipient!.id}`, "PATCH", body),
    onSettled: refreshRfqs, onError: failed("Couldn't save"),
  });
  const copyLink = useMutation({
    mutationFn: async () => {
      const { url } = await apiRequest(`/api/rfq-recipients/${row!.recipient!.id}/portal-link`, "POST", {});
      await navigator.clipboard.writeText(url);
    },
    onSuccess: () => toast({ title: "Link copied", description: "Paste it into your own message. It's now marked as sent." }),
    onSettled: refreshRfqs, onError: failed("Couldn't copy the link"),
  });
  const remove = useMutation({
    mutationFn: () => apiRequest(`/api/rfq-recipients/${row!.recipient!.id}`, "DELETE"),
    onSuccess: () => { navigate(rfqPath(id, projectId)); refreshRfqs(); toast({ title: "Supplier removed" }); },
    onError: failed("Couldn't remove the supplier"),
  });
  const deleteQuote = useMutation({
    mutationFn: () => apiRequest(`/api/rfq-quotes/${row!.quote!.id}`, "DELETE"),
    onSuccess: () => { if (!row?.recipient) navigate(rfqPath(id, projectId)); toast({ title: "Quote deleted" }); },
    onSettled: refreshRfqs, onError: failed("Couldn't delete the quote"),
  });

  if (!view || !row) return <RfqMissing loading={isLoading} back={rfqPath(id, projectId)} />;
  const { rfq, figures } = view;
  const { recipient, quote } = row;
  const diff = row.exGst !== null && figures.estimate !== null ? row.exGst - figures.estimate : null;
  const older = quote ? (data?.quotes ?? []).filter((q) => q.id !== quote.id && (recipient ? quoteBelongsTo(q, { ...recipient, quoteId: null }) : false)) : [];
  const log = (edit?: boolean) => setLogging({ rfqs: [{ id: rfq.id, number: rfq.rfqNumber, title: rfq.title, rows: view.rows }], key: row.key, edit });
  const saveEmail = () => {
    const next = email?.trim() ?? "";
    setEmail(null);
    if (next === (recipient?.supplierEmail ?? "")) return;
    // No address, nothing to send to.
    patch.mutate(next ? { supplierEmail: next } : { supplierEmail: null, isExternal: true });
  };
  const portal = recipient?.portalToken && !recipient.portalTokenRevoked ? `${window.location.origin}/portal/rfq/${recipient.portalToken}` : null;

  return (
    <div className="mdt-scope flex h-full min-h-0 flex-col" data-testid="page-supplier-rfq">
      <RfqBar back={rfqPath(rfq.id, projectId)} label={<><NumberText>{number}</NumberText><span className="truncate">· {rfq.title}</span></>}>
        <button type="button" className={barButton} disabled={!ready} onClick={() => setDialog("preview")} data-testid="button-preview-pdf">Preview</button>
        {recipient && !figures.awarded && <button type="button" className={barButton} onClick={() => setDialog("send")} data-testid="button-send-supplier">Send</button>}
        {recipient && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><button type="button" className={barButton} aria-label="More" data-testid="button-more"><MoreHorizontal className="h-4 w-4" /></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!quote && recipient.status !== "declined" && <DropdownMenuItem onClick={() => patch.mutate({ status: "declined", respondedAt: new Date().toISOString() })}><X className="mr-2 h-4 w-4" />Mark as declined</DropdownMenuItem>}
              {!quote && recipient.status !== "no_response" && <DropdownMenuItem onClick={() => patch.mutate({ status: "no_response" })}><X className="mr-2 h-4 w-4" />Mark as no response</DropdownMenuItem>}
              {!quote && (recipient.status === "declined" || recipient.status === "no_response") && <DropdownMenuItem onClick={() => patch.mutate({ status: recipient.sentAt ? "sent" : "not_sent", respondedAt: null })}>Ask them again</DropdownMenuItem>}
              {portal && <DropdownMenuItem onClick={() => patch.mutate({ portalTokenRevoked: true })}><X className="mr-2 h-4 w-4" />Turn off their link</DropdownMenuItem>}
              {!figures.awarded && <><DropdownMenuSeparator /><DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDialog("remove")}><Trash2 className="mr-2 h-4 w-4" />Remove from RFQ</DropdownMenuItem></>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </RfqBar>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="max-w-3xl space-y-8 px-4 pb-28 pt-5 sm:px-9 sm:py-8">
          <div>
            <h1 className="break-words text-xl font-bold leading-7 sm:text-[26px] sm:leading-[34px]">{row.name}</h1>
            <SupplierStatusDot status={row.status} className="mt-1 text-[13px] text-muted-foreground" />
          </div>

          <Section title="Quote" testId="section-quote" actions={!figures.awarded && (
            <>
              {quote && <button type="button" className={textButton} onClick={() => log(true)} data-testid="button-edit-quote">Edit</button>}
              <button type="button" className={textButton} onClick={() => log()} data-testid="button-log-quote">{quote ? "+ Log a newer quote" : "+ Log quote"}</button>
            </>
          )}>
            {quote ? (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[hsl(var(--sheet-tint))] px-[18px] py-3">
                  <div className="min-w-0">
                    <p className="text-xl font-semibold tabular-nums">{money(row.exGst!)} <span className="text-xs font-normal text-muted-foreground">ex GST</span></p>
                    <p className="text-xs text-muted-foreground">{money(row.incGst!)} inc GST{diff !== null && <> · <VsEstimate diff={diff} />{diff !== 0 && " estimate"}</>}</p>
                  </div>
                  {canAccept(row, figures) && <Button size="sm" className={ACCEPT_FILL} onClick={() => setAccepting({ rfq, row, estimate: figures.estimate, projectName: project?.name })} data-testid="button-accept">Accept</Button>}
                </div>
                <QuoteFacts row={row} />
                {quote.convertedToPurchaseOrderId && <button type="button" className="mt-2 text-xs font-medium hover:underline" onClick={() => navigate(`/purchase-orders/${quote.convertedToPurchaseOrderId}`)}>Open purchase order ↗</button>}
                {!figures.awarded && <button type="button" className="mt-3 block text-xs text-muted-foreground hover:text-destructive" onClick={() => setDialog("delete-quote")} data-testid="button-delete-quote">Delete quote</button>}
                {older.length > 0 && (
                  <div className="mt-4 text-xs text-muted-foreground">
                    <p className="mb-1">Earlier quotes, replaced by this one</p>
                    {older.map((q) => <p key={q.id} className="tabular-nums">{money(q.totalAmount)} inc GST · received {receivedOn(q)}</p>)}
                  </div>
                )}
              </>
            ) : <p className="text-[13px] text-muted-foreground">No quote yet. If they've rung or emailed one through, log it here.</p>}
          </Section>

          {recipient && (
            <Section title="Delivery" testId="section-delivery">
              <Fact label="How it's sent">
                <Select value={recipient.isExternal ? "track" : "send"} onValueChange={(v) => { if (v) patch.mutate({ isExternal: v === "track" }); }} disabled={!recipient.supplierEmail || patch.isPending}>
                  <SelectTrigger className="h-7 w-44 text-xs" data-testid="select-delivery"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="track">Track only</SelectItem><SelectItem value="send">Send via Morada</SelectItem></SelectContent>
                </Select>
              </Fact>
              <Fact label="Email">
                <Input
                  type="email" value={email ?? recipient.supplierEmail ?? ""} onChange={(e) => setEmail(e.target.value)} onBlur={() => email !== null && saveEmail()}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} placeholder="No email, so it stays Track only" className="h-7 max-w-xs text-xs" data-testid="input-supplier-email"
                />
              </Fact>
              {recipient.sentAt && <Fact label="Sent">{formatRfqMoment(recipient.sentAt)}</Fact>}
              {recipient.viewedAt && <Fact label="Opened">{formatRfqMoment(recipient.viewedAt)}</Fact>}
              {!recipient.isExternal && !figures.awarded && (
                <Fact label="Their link">
                  <button type="button" className="inline-flex items-center gap-1 hover:underline" disabled={copyLink.isPending} onClick={() => copyLink.mutate()} data-testid="button-copy-link">
                    {copyLink.isPending && <Loader2 className="h-3 w-3 animate-spin" />}Copy link
                  </button>
                  <span className="block text-muted-foreground">{portal ? "Opens their page for sending a quote." : "To send it yourself, by text or your own email."}</span>
                </Fact>
              )}
            </Section>
          )}
        </div>
      </div>

      <AcceptQuoteDialog target={accepting} onClose={() => setAccepting(null)} />
      <LogQuoteDialog target={logging} onClose={() => setLogging(null)} />
      <SendRFQDialog open={dialog === "send"} onOpenChange={(o) => setDialog(o ? "send" : null)} view={view} only={row.key} />
      {dialog === "preview" && (
        <DocumentPreviewModal
          audience="supplier"
          open onOpenChange={(o) => { if (!o) setDialog(null); }} filename={documentFileName({ project: project?.name, number, type: "RFQ" })}
          document={render(rfq, view.items, { supplierName: row.name, supplierEmail: recipient?.supplierEmail ?? null }, portal)}
        />
      )}
      <ConfirmDialog
        open={dialog === "remove"} onOpenChange={(o) => { if (!o) setDialog(null); }} title={`Remove ${row.name}?`} destructive confirmLabel="Remove"
        description={quote ? "Their quote stays on the RFQ, but their link stops working." : "Their link stops working. You can add them again later."} onConfirm={() => remove.mutate()}
      />
      <ConfirmDialog
        open={dialog === "delete-quote"} onOpenChange={(o) => { if (!o) setDialog(null); }} title="Delete this quote?" destructive confirmLabel="Delete"
        description="This can't be undone." onConfirm={() => deleteQuote.mutate()}
      />
    </div>
  );
}
