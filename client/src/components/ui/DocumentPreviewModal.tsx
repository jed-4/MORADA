import { useState, useEffect } from "react";
import { usePdfPageCount } from "@/lib/usePdfPageCount";
import { pdf } from "@react-pdf/renderer";
import { Page as PdfPage } from "react-pdf";
import { PdfDocument } from "@/components/PdfDocument";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, Download, Send, Loader2, X } from "lucide-react";

interface DocumentPreviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: React.ReactElement;
  filename: string;
  onSend?: () => void;
  /** Optional panel down the left of the preview (e.g. column visibility).
   *  Callers that don't pass one get exactly the previous layout. */
  sidebar?: React.ReactNode;
  /** Changes to this value re-render the PDF while the modal stays open.
   *  Without it the preview is generated once on open and a sidebar toggle
   *  appears to do nothing until the modal is closed and reopened. */
  documentKey?: string;
  /** Who gets the document, for the heading. */
  audience?: string;
  /** Which document this is, as a chip beside the heading: "VAR-014 · Framing". */
  chip?: string;
}

export function DocumentPreviewModal({
  open,
  onOpenChange,
  document: pdfElement,
  filename,
  onSend,
  sidebar,
  documentKey,
  audience = "client",
  chip,
}: DocumentPreviewModalProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(true);
  /* The count belongs to the blob it was read from. Re-rendering the document
     (a sidebar toggle) replaces the blob, and a count left over from the
     previous one outlives it — see usePdfPageCount. */
  const { epoch, numPages, onLoadSuccess } = usePdfPageCount(blobUrl);

  // Rendering a PDF is expensive, so a re-render is debounced: toggling three
  // checkboxes in quick succession should produce one render, not three.
  // `cancelled` guards against a slow earlier render resolving after a later
  // one and putting a stale document on screen.
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setCurrentPage(1);
    let url: string | null = null;
    let cancelled = false;

    const timer = setTimeout(() => {
      pdf(pdfElement)
        .toBlob()
        .then((blob) => {
          if (cancelled) return;
          url = URL.createObjectURL(blob);
          setBlobUrl(url);
          setLoading(false);
        })
        .catch(() => {
          if (!cancelled) setLoading(false);
        });
    }, documentKey === undefined ? 0 : 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
      setBlobUrl(null);
    };
    // pdfElement is a fresh element every render, so it cannot be a dependency
    // — callers signal "the document actually changed" via documentKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, documentKey]);

  /* A shorter document can arrive while the reader is deep in a longer one —
     hiding a column drops pages. Asking pdf.js for page 9 of 4 throws, so the
     request is clamped to what the document currently has. */
  const safePage = numPages > 0 ? Math.min(currentPage, numPages) : currentPage;

  const handleDownload = () => {
    if (!blobUrl) return;
    const a = window.document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        aria-describedby={undefined}
        className={`${sidebar ? "max-w-6xl" : "max-w-4xl"} w-full h-[90vh] flex flex-col p-0 gap-0 overflow-hidden`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3 border-b shrink-0">
          <div className="flex min-w-0 items-center gap-2">
            <DialogTitle className={chip ? "truncate text-sm font-semibold leading-5 tracking-normal" : "truncate text-sm font-normal leading-5 tracking-normal text-muted-foreground"}>
              This is what your {audience} will receive
            </DialogTitle>
            {chip && <span className="hidden max-w-[280px] truncate rounded-[5px] border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-muted-foreground sm:inline">{chip}</span>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownload}
              disabled={loading || !blobUrl}
            >
              <Download className="h-3.5 w-3.5 mr-1.5" />
              {chip ? <><span className="sm:hidden">PDF</span><span className="hidden sm:inline">Download PDF</span></> : "Download"}
            </Button>
            {onSend && (
              // The brand colour, not a hardcoded hex. This was #a890d4 — the
              // lavender from the design file, which the app stopped shipping
              // when --primary became the deeper plum, so the one button a
              // builder is meant to reach for was the only off-brand thing on
              // the screen.
              <Button size="sm" onClick={onSend}>
                <Send className="h-3.5 w-3.5 mr-1.5" />
                Send to client
              </Button>
            )}
            {/* Close lives in the header row, not floating over it.
                DialogContent pins its own X at absolute right-4 top-4, which
                put "dismiss" hard against "send this document to the client" —
                two actions with very different consequences sharing a hit zone,
                on a control you reach for in a hurry. In the flow it can never
                overlap, and the divider gives it its own lane. */}
            <div className="w-px h-5 bg-border mx-0.5" aria-hidden="true" />
            <DialogClose asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground"
                aria-label="Close preview"
                data-testid="button-close-preview"
              >
                <X className="h-4 w-4" />
              </Button>
            </DialogClose>
          </div>
        </div>

        <div className="flex-1 flex min-h-0">
          {/* PDF canvas area */}
          <div className="flex-1 overflow-y-auto bg-muted/50 flex flex-col items-center py-6 px-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center flex-1 gap-3 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />
              <span className="text-sm">Generating preview…</span>
            </div>
          ) : blobUrl ? (
            <PdfDocument
              key={epoch}
              file={blobUrl}
              onLoadSuccess={onLoadSuccess}
              className="flex flex-col items-center gap-4"
            >
              <PdfPage
                pageNumber={safePage}
                width={720}
                renderTextLayer={false}
                renderAnnotationLayer={false}
              />
            </PdfDocument>
          ) : null}
          </div>
          {/* Controls sit to the RIGHT of the document: the page itself is what
              the builder is reading, so it keeps the left edge and a stable
              position when the panel opens. */}
          {sidebar && (
            <aside className="w-64 shrink-0 border-l bg-background flex flex-col min-h-0">
              {sidebar}
            </aside>
          )}
        </div>

        {/* Page navigation */}
        {numPages > (chip ? 0 : 1) && (
          <div className="flex items-center justify-center gap-3 py-3 border-t text-sm text-muted-foreground shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCurrentPage(Math.max(1, safePage - 1))}
              disabled={safePage === 1}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            Page {safePage} of {numPages}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCurrentPage(Math.min(numPages, safePage + 1))}
              disabled={safePage === numPages}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
