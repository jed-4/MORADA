import { supplierRfqNumber } from "@shared/documentNumbers";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import type { SupplierRfq } from "@shared/rfqSummary";
import type { RfqReminderTemplate } from "@shared/schema";
import { canChase, refreshRfqs } from "./rfqUi";

/** Email the suppliers who haven't answered. Says who, and who it can't reach, before anything goes. */
export function ChaseDialog({ rows, onClose }: { rows: { number: string; row: SupplierRfq }[] | null; onClose: () => void }) {
  const { toast } = useToast();
  const [shown, setShown] = useState(rows);
  const [templateId, setTemplateId] = useState("");
  useEffect(() => { if (rows) setShown(rows); }, [rows]);
  const { data: templates = [] } = useQuery<RfqReminderTemplate[]>({ queryKey: ["/api/rfq-reminder-templates"], enabled: !!rows });
  const template = templates.find((t) => t.id === templateId) ?? templates.find((t) => t.enabled) ?? templates[0];

  const to = (shown ?? []).filter((r) => canChase(r.row));
  const waiting = (shown ?? []).filter((r) => !canChase(r.row) && !r.row.quote && r.row.status !== "declined");
  const send = useMutation({
    mutationFn: () => apiRequest("/api/rfqs/chase", "POST", { recipientIds: to.map((r) => r.row.recipient!.id), templateId: template!.id }),
    onSuccess: (r: any) => {
      refreshRfqs();
      const failed = (r.results ?? []).filter((x: any) => x.status === "failed" || x.error).length;
      const ok = (r.results?.length ?? 0) - failed;
      toast(failed ? { title: ok ? `Chased ${ok}, ${failed} didn't send` : "The chase didn't send", variant: "destructive" } : { title: `Chased ${ok} supplier${ok === 1 ? "" : "s"}` });
      onClose();
    },
    onError: (e: any) => toast({ title: "The chase didn't send", description: e?.message, variant: "destructive" }),
  });

  return (
    <Dialog open={!!rows} onOpenChange={(o) => { if (!o && !send.isPending) onClose(); }}>
      <DialogContent className="max-w-md" data-testid="dialog-chase">
        <DialogHeader className="text-left">
          <DialogTitle>Send chase</DialogTitle>
          <DialogDescription>{to.length ? "An email goes to each supplier below." : "Nobody here can be chased by email. It goes to suppliers sent through Morada who haven't answered."}</DialogDescription>
        </DialogHeader>
        {to.length > 0 && (
          <div className="space-y-3 text-[13px]">
            <ul className="max-h-48 overflow-y-auto rounded-md border divide-y">
              {to.map(({ number, row }) => <li key={row.key} className="px-3 py-2"><span className="font-medium">{row.name}</span> <span className="text-muted-foreground">· {supplierRfqNumber(number, row.recipient?.letter)}</span></li>)}
            </ul>
            {waiting.length > 0 && <p className="text-xs text-muted-foreground">Not emailed: {waiting.map((r) => r.row.name).join(", ")}. Follow these up yourself.</p>}
            {template && (
              <label className="block space-y-1 font-normal">
                <span className="text-xs text-muted-foreground">Message</span>
                <Select value={template.id} onValueChange={(v) => v && setTemplateId(v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{templates.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
                <span className="block whitespace-pre-wrap rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">{template.body}</span>
              </label>
            )}
          </div>
        )}
        <DialogFooter className="flex-row justify-end gap-2 sm:space-x-0">
          <Button variant="ghost" onClick={onClose} disabled={send.isPending}>{to.length ? "Cancel" : "Close"}</Button>
          {to.length > 0 && (
            <Button onClick={() => send.mutate()} disabled={!template || send.isPending} data-testid="button-confirm-chase">
              {send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Chase {to.length}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
