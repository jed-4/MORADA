import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { pdf } from "@react-pdf/renderer";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Mail, Loader2, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { documentFileName } from "@shared/documentFileName";
import { VariationDocument } from "./pdf/VariationDocument";
import { type VariationDocumentColumns } from "@shared/variationDocumentColumns";
import type { Variation, VariationItem } from "@shared/schema";
import { BouncedAddressWarning } from "@/components/email-log/BouncedAddressWarning";

interface Company {
  name: string;
  abn?: string | null;
  phone?: string | null;
  email?: string | null;
}

interface Project {
  name: string;
  address?: string | null;
  clientName?: string | null;
  clientEmail?: string | null;
}

interface SendVariationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  variation: Variation;
  variationId: string;
  items: VariationItem[];
  bills?: any[];
  labourTotalCents?: number;
  company?: Company | null;
  project?: Project | null;
  brandColor?: string;
  documentStyle?: "style1" | "style2";
  logoUrl?: string | null;
  originalContractCents?: number;
  currentContractCents?: number;
  revisedContractCents?: number;
  revisedIsAgreed?: boolean;
  columns?: VariationDocumentColumns;
  costCodeLabels?: Record<string, string>;
  clientEmail?: string;
  initialSubject?: string;
  initialBody?: string;
  currentUser?: { firstName?: string; lastName?: string };
  onSuccess?: () => void;
}

export function SendVariationDialog({
  open,
  onOpenChange,
  variation,
  variationId,
  items,
  bills = [],
  labourTotalCents = 0,
  company,
  project,
  brandColor = "#87749A",
  documentStyle = "style1",
  logoUrl,
  originalContractCents,
  currentContractCents,
  revisedContractCents,
  revisedIsAgreed,
  columns,
  costCodeLabels,
  clientEmail,
  initialSubject,
  initialBody,
  onSuccess,
}: SendVariationDialogProps) {
  const { toast } = useToast();
  const [to, setTo] = useState(clientEmail || "");
  const [subject, setSubject] = useState(initialSubject || "");
  const [body, setBody] = useState(initialBody || "");
  const [attachPdf, setAttachPdf] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [mode, setMode] = useState<"email" | "portal">("email");
  const portalOnly = mode === "portal";
  const decided =
    !["draft", "action", "pending"].includes(variation.status) || !!(variation as any).clientSignedDate;

  const { data: portalClients, isError: portalClientsError } = useQuery<
    Array<{ id: string; name: string; canSign: boolean }>
  >({
    queryKey: [`/api/variations/${variationId}/portal-clients`],
    enabled: open && portalOnly,
    // Someone may have been invited since it was last opened.
    staleTime: 0,
  });

  useEffect(() => {
    if (open) {
      setMode("email");
      setTo(clientEmail || "");
      setSubject(initialSubject || "");
      setBody(initialBody || "");
      setAttachPdf(true);
    }
  }, [open, clientEmail, initialSubject, initialBody]);

  const handleSend = async () => {
    if (portalOnly ? decided : !to.trim()) return;
    setIsSending(true);
    try {
      let pdfBase64: string | undefined;
      if (attachPdf) {
        const blob = await pdf(
          <VariationDocument
            variation={variation as any}
            items={items}
            bills={bills}
            labourTotalCents={labourTotalCents}
            company={company}
            project={project}
            brandColor={brandColor}
            documentStyle={documentStyle}
            logoUrl={logoUrl}
            originalContractCents={originalContractCents}
            currentContractCents={currentContractCents}
            revisedContractCents={revisedContractCents}
            revisedIsAgreed={revisedIsAgreed}
            columns={columns}
            costCodeLabels={costCodeLabels}
          />
        ).toBlob();
        const arrayBuf = await blob.arrayBuffer();
        // Chunked conversion — spreading the whole buffer into fromCharCode
        // blows the call stack on multi-page PDFs.
        const bytes = new Uint8Array(arrayBuf);
        let binary = "";
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        pdfBase64 = btoa(binary);
      }
      await apiRequest(`/api/variations/${variationId}/send`, "POST", {
        ...(portalOnly ? { portalOnly: true } : { to, subject, body }),
        pdfBase64,
        pdfFilename: documentFileName({ project: project?.name, number: (variation as any).variationNumber, type: "VAR" }),
      });
      // Keys differ in shape (single string and ["/api/variations", id, "sends"]),
      // and the list shows the status too.
      await queryClient.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/variations"),
      });
      onSuccess?.();
      onOpenChange(false);
      toast(
        portalOnly
          ? { title: "Sent to the client portal", description: "No email was sent." }
          : { title: "Email sent", description: `Variation sent to ${to}` },
      );
    } catch (err: any) {
      toast({ title: portalOnly ? "Failed to send to the portal" : "Failed to send email", description: err?.payload?.error || err?.message, variant: "destructive" });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="dialog-send-variation">
        <DialogHeader>
          <DialogTitle>Send Variation to Client</DialogTitle>
          <DialogDescription>
            {portalOnly
              ? "It appears in the client's portal, ready to approve. No email is sent."
              : "Email the client a link to view and approve this variation online."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1 rounded-md border p-1" role="radiogroup" aria-label="How to send it">
            {([["email", "Email the client"], ["portal", "Client portal only"]] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value}
                onClick={() => setMode(value)}
                disabled={isSending}
                className={cn(
                  "h-7 rounded text-xs font-medium",
                  mode === value ? "bg-primary text-white" : "text-muted-foreground hover-elevate",
                )}
                data-testid={`button-send-mode-${value}`}
              >
                {label}
              </button>
            ))}
          </div>
          {portalOnly ? (
            <p className="text-sm text-muted-foreground" data-testid="text-portal-clients">
              {decided ? (
                "This variation has already been decided, so there is nothing for the client to approve."
              ) : portalClientsError ? (
                "Couldn't check who has portal access to this project."
              ) : !portalClients ? (
                "Checking who has portal access…"
              ) : portalClients.length === 0 ? (
                "No client can see variations in the portal for this project yet. You can still send it: it will be there once you give them access."
              ) : (
                <>
                  {portalClients.map((c) => (c.canSign ? c.name : `${c.name} (can view, not approve)`)).join(", ")}{" "}
                  will see it in their portal, with a notification there.
                </>
              )}
            </p>
          ) : (
          <>
          <div>
            <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              To
            </label>
            <Input
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="client@example.com"
              className="mt-1"
              data-testid="input-send-to"
            />
            <BouncedAddressWarning
              emails={to.split(/[,;\s]+/)}
              onUseSuggestion={(bad, fix) => setTo(to.replace(bad, fix))}
              className="mt-2"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Subject
            </label>
            <Input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="mt-1"
              data-testid="input-send-subject"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Message
            </label>
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={6}
              className="mt-1"
              data-testid="textarea-send-body"
            />
          </div>
          </>
          )}
          <div className="flex items-center gap-2">
            <input
              id="var-attach-pdf"
              type="checkbox"
              checked={attachPdf}
              onChange={(e) => setAttachPdf(e.target.checked)}
              className="h-3.5 w-3.5"
            />
            <label htmlFor="var-attach-pdf" className="text-sm text-muted-foreground">
              {portalOnly ? "Include a PDF copy they can download" : "Attach PDF copy"}
            </label>
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSending}
            data-testid="button-cancel-send"
          >
            Cancel
          </Button>
          <Button
            onClick={handleSend}
            disabled={isSending || (portalOnly ? decided : !to.trim())}
            data-testid="button-confirm-send"
          >
            {isSending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Sending...
              </>
            ) : (
              <>
                {portalOnly ? <Send className="mr-2 h-4 w-4" /> : <Mail className="mr-2 h-4 w-4" />}
                {portalOnly ? "Send to portal" : "Send"}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
