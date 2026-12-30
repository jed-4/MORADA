import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import type { Rfq } from "@shared/schema";
import type { SupplierRfq } from "@shared/rfqSummary";
import { ACCEPT_FILL, money, refreshRfqs, VsEstimate } from "./rfqUi";

interface Plan {
  supplierName: string; exGst: number; incGst: number;
  purchaseOrder: { allowed: boolean; reason: string | null };
  estimate: { allowed: boolean; reason: string | null; estimateName: string | null; lineCount: number; fromExGst: number; toExGst: number; unlinkedCount: number };
  notify: { recipientId: string; name: string; email: string }[];
  notNotified: { name: string; reason: string }[];
}

export interface AcceptTarget { rfq: Rfq; row: SupplierRfq; estimate: number | null; projectName?: string | null }

function Option({ checked, disabled, onChange, title, children, testId }: {
  checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; title: string; children: React.ReactNode; testId: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={testId} className="mt-0.5 data-[state=checked]:border-foreground data-[state=checked]:bg-foreground data-[state=checked]:text-background"
        checked={checked && !disabled} disabled={disabled} onCheckedChange={(c) => onChange(!!c)} data-testid={testId}
      />
      <div className="min-w-0 flex-1">
        <label htmlFor={testId} className={cn("text-[13px] font-medium", disabled ? "text-muted-foreground" : "cursor-pointer")}>{title}</label>
        <div className="mt-0.5 text-xs leading-[18px] text-muted-foreground break-words">{children}</div>
      </div>
    </div>
  );
}

/** The only way a quote gets accepted. Nothing changes until the button at the bottom. */
export function AcceptQuoteDialog({ target, onClose }: { target: AcceptTarget | null; onClose: () => void }) {
  const { toast } = useToast();
  // Kept while the dialog fades out, so it doesn't empty itself on the way.
  const [shown, setShown] = useState(target);
  const [po, setPo] = useState(true);
  const [estimate, setEstimate] = useState(true);
  const [notify, setNotify] = useState(true);
  const [showMessage, setShowMessage] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setShown(target);
    setPo(true); setEstimate(true); setNotify(true); setShowMessage(false); setError(null);
    setMessage(
      `Hi team,\n\nThanks for quoting ${target.rfq.title}${target.projectName ? ` at ${target.projectName}` : ""}. ` +
      `We've awarded this package elsewhere, and hope to work together on the next one.\n\n{{sender_name}}\n{{company_name}}`,
    );
  }, [target]);

  const quoteId = shown?.row.quote?.id;
  const { data: plan, error: planError } = useQuery<Plan>({
    queryKey: ["/api/rfqs", shown?.rfq.id, "accept-plan", quoteId],
    queryFn: () => apiRequest(`/api/rfqs/${shown!.rfq.id}/accept-plan?quoteId=${quoteId}`, "GET"),
    enabled: !!target && !!quoteId,
    staleTime: 0, gcTime: 0, retry: false,
  });

  const accept = useMutation({
    mutationFn: () => apiRequest(`/api/rfqs/${shown!.rfq.id}/accept`, "POST", {
      quoteId, expectedExGst: plan!.exGst,
      createPurchaseOrder: po && plan!.purchaseOrder.allowed,
      updateEstimate: estimate && plan!.estimate.allowed,
      notify: notify && plan!.notify.length ? { subject: "{{rfq_number}}: {{rfq_title}}", message } : null,
    }),
    onSuccess: (r: any) => {
      refreshRfqs();
      for (const key of ["/api/purchase-orders", "/api/estimates", "/api/projects", "/api/budgets"]) queryClient.invalidateQueries({ queryKey: [key] });
      const done = [
        r.purchaseOrder && `Draft ${r.purchaseOrder.poNumber ?? "purchase order"} created.`,
        r.estimateUpdated && "Estimate updated.",
        r.notified?.length && `${r.notified.join(", ")} told.`,
        r.notifyFailed?.length && `Couldn't email ${r.notifyFailed.join(", ")}.`,
      ].filter(Boolean).join(" ");
      toast({ title: `${r.supplierName} awarded`, description: done || undefined, variant: r.notifyFailed?.length ? "destructive" : undefined });
      onClose();
    },
    // Someone else may have changed it: show why, and what it looks like now.
    onError: (e: any) => { setError(e?.message || "Couldn't accept the quote"); refreshRfqs(); },
  });

  if (!shown) return null;
  const { rfq, row } = shown;
  const ex = plan?.exGst ?? row.exGst ?? 0;
  const inc = plan?.incGst ?? row.incGst ?? 0;
  const problem = error ?? (planError as Error | null)?.message ?? null;
  const est = plan?.estimate;

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o && !accept.isPending) onClose(); }}>
      <DialogContent className="max-w-[498px]" data-testid="dialog-accept-quote">
        <DialogHeader className="text-left">
          <DialogTitle className="text-xl leading-7 pr-6">Accept {row.name} — {money(ex)} ex GST?</DialogTitle>
          <DialogDescription className="text-[13px]">
            {money(inc)} inc GST
            {shown.estimate !== null && <> · <VsEstimate diff={ex - shown.estimate} /> {ex !== shown.estimate && "estimate"}</>}
          </DialogDescription>
        </DialogHeader>

        {!plan && !problem ? (
          <div className="flex items-center gap-2 py-6 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Checking the quote…</div>
        ) : plan && est ? (
          <div className="space-y-4 py-1">
            <Option testId="accept-create-po" title="Create Sub Purchase Order" checked={po} onChange={setPo} disabled={!plan.purchaseOrder.allowed}>
              {plan.purchaseOrder.allowed ? `A draft for ${plan.supplierName}, filled in with the scope and ${money(ex)} ex GST.` : plan.purchaseOrder.reason}
            </Option>
            <Option testId="accept-update-estimate" title="Update Estimate / Budget line with accepted price" checked={estimate} onChange={setEstimate} disabled={!est.allowed}>
              {est.allowed ? (
                <>
                  {est.lineCount} line{est.lineCount === 1 ? "" : "s"} in {est.estimateName}: {money(est.fromExGst)} becomes {money(est.toExGst)} ex GST.
                  {est.unlinkedCount > 0 && ` ${est.unlinkedCount} RFQ line${est.unlinkedCount === 1 ? " isn't" : "s aren't"} in the estimate, so ${est.unlinkedCount === 1 ? "its" : "their"} share is left out.`}
                </>
              ) : est.reason}
            </Option>
            <Option testId="accept-notify" title="Notify unsuccessful suppliers" checked={notify} onChange={setNotify} disabled={!plan.notify.length}>
              {plan.notify.length ? `Will be emailed: ${plan.notify.map((n) => n.name).join(", ")}.` : "Nobody to email."}
              {plan.notNotified.length > 0 && ` Not emailed: ${plan.notNotified.map((n) => `${n.name} (${n.reason.toLowerCase()})`).join(", ")}.`}
              {plan.notify.length > 0 && notify && (
                <div className="mt-2">
                  <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setShowMessage((v) => !v)} aria-expanded={showMessage} data-testid="button-message-preview">
                    Message preview {showMessage ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  </button>
                  {showMessage && <Textarea value={message} onChange={(e) => setMessage(e.target.value)} className="mt-1.5 min-h-[130px] text-xs" aria-label="Message to unsuccessful suppliers" />}
                </div>
              )}
            </Option>
          </div>
        ) : null}

        {problem && <p className="text-[13px] text-destructive" role="alert">{problem}</p>}
        <p className="text-xs text-muted-foreground">Nothing is saved or sent until you confirm. {rfq.rfqNumber} then moves to Awarded.</p>
        <DialogFooter className="flex-row justify-end gap-2 sm:space-x-0">
          <Button variant="ghost" onClick={onClose} disabled={accept.isPending} data-testid="button-cancel-accept">Cancel</Button>
          <Button className={ACCEPT_FILL} onClick={() => { setError(null); accept.mutate(); }} disabled={!plan || accept.isPending || (notify && !!plan.notify.length && !message.trim())} data-testid="button-confirm-accept">
            {accept.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Accept quote
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
