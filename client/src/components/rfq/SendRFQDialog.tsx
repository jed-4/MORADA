import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BouncedAddressWarning } from "@/components/email-log/BouncedAddressWarning";
import { useToast } from "@/hooks/use-toast";
import { formatRfqMoment, type SupplierRfq } from "@shared/rfqSummary";
import { refreshRfqs, type RfqView } from "./rfqUi";
import { DEFAULT_SEND_MESSAGE, DEFAULT_SEND_SUBJECT, sendResultToast, sendRfq, useRfqDocument } from "./useRfqPdf";
import { cn } from "@/lib/utils";

/** Ready to go: has an address, not tracked by hand, never sent. The only ones ticked for you. */
export const isReadyToSend = (r: SupplierRfq) =>
  !!r.recipient && !r.recipient.isExternal && !!r.recipient.supplierEmail && r.recipient.status === "not_sent" && !r.recipient.sentAt;

function note(r: SupplierRfq): { text: string; bad?: boolean } {
  if (!r.recipient?.supplierEmail) return { text: "No email address", bad: true };
  if (r.recipient.sentAt) return { text: `Already sent ${formatRfqMoment(r.recipient.sentAt)}. Tick to resend.` };
  if (r.recipient.isExternal) return { text: "Tracked only. Tick to send through Morada." };
  if (r.recipient.status !== "not_sent") return { text: "Already contacted. Tick to send anyway." };
  return { text: r.recipient.supplierEmail };
}

export function SendRFQDialog({ open, onOpenChange, view, only }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: RfqView;
  /** Opened from one supplier's page: offer just them. */
  only?: string;
}) {
  const { toast } = useToast();
  const { render, project, ready } = useRfqDocument(view.rfq.projectId);
  const rows = view.rows.filter((r) => r.recipient && (!only || r.key === only));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [subject, setSubject] = useState(DEFAULT_SEND_SUBJECT);
  const [message, setMessage] = useState(DEFAULT_SEND_MESSAGE);
  const [attachPdf, setAttachPdf] = useState(true);
  const [sending, setSending] = useState(false);

  // Only as it opens: a refetch underneath must not re-tick anyone.
  useEffect(() => {
    if (open) setPicked(new Set(rows.filter(isReadyToSend).map((r) => r.key)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chosen = rows.filter((r) => picked.has(r.key) && r.recipient?.supplierEmail);
  const toggle = (key: string) => setPicked((p) => {
    const next = new Set(p);
    next.has(key) ? next.delete(key) : next.add(key);
    return next;
  });

  const send = async () => {
    setSending(true);
    try {
      const result = await sendRfq({ rfq: view.rfq, items: view.items, recipients: chosen.map((r) => r.recipient!), render, projectName: project?.name, subject, message, attachPdf });
      toast(sendResultToast(result));
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: "Not sent", description: e?.message, variant: "destructive" });
    } finally {
      refreshRfqs();
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !sending && onOpenChange(o)}>
      <DialogContent className="max-w-xl" data-testid="dialog-send-rfq">
        <DialogHeader>
          <DialogTitle>Send {view.rfq.rfqNumber}</DialogTitle>
          <DialogDescription>Each supplier gets their own link, so you can see who opened it.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-[13px]">
          {rows.length === 0 ? (
            <p className="text-muted-foreground">No suppliers on this RFQ yet. Add one first.</p>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded-md border divide-y">
              {rows.map((r) => {
                const n = note(r);
                const noEmail = !r.recipient?.supplierEmail;
                return (
                  <label key={r.key} className={cn("flex items-start gap-2.5 px-3 py-2 font-normal", noEmail ? "cursor-not-allowed" : "cursor-pointer")}>
                    <Checkbox className="mt-0.5" checked={picked.has(r.key)} disabled={noEmail} onCheckedChange={() => toggle(r.key)} data-testid={`checkbox-send-${r.key}`} />
                    <span className="min-w-0">
                      <span className="block font-medium break-words">{r.name}</span>
                      <span className={cn("block break-words text-xs", n.bad ? "text-destructive" : "text-muted-foreground")}>{n.text}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          <BouncedAddressWarning emails={chosen.map((r) => r.recipient!.supplierEmail)} />
          <label className="block space-y-1 font-normal">
            <span className="text-xs text-muted-foreground">Subject</span>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="input-email-subject" />
          </label>
          <label className="block space-y-1 font-normal">
            <span className="text-xs text-muted-foreground">Message</span>
            <Textarea value={message} onChange={(e) => setMessage(e.target.value)} className="min-h-[150px] text-[13px]" data-testid="textarea-email-message" />
            <span className="block text-xs text-muted-foreground">The parts in double brackets are filled in for each supplier.</span>
          </label>
          <label className="flex items-center gap-2 font-normal cursor-pointer">
            <Checkbox checked={attachPdf} onCheckedChange={(c) => setAttachPdf(!!c)} data-testid="checkbox-attach-pdf" />
            Attach the RFQ as a PDF
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={sending}>Cancel</Button>
          <Button onClick={send} disabled={sending || !ready || !chosen.length || !subject.trim() || !message.trim()} data-testid="button-confirm-send">
            {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {chosen.length ? `Send to ${chosen.length} supplier${chosen.length === 1 ? "" : "s"}` : "Send"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
