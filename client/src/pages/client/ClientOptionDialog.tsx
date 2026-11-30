import { ImageLightbox } from "@/components/ImageLightbox";
import { CroppedImage } from "@/components/CroppedImage";
import { useState } from "react";
import { Check, Download, ExternalLink, Image as ImageIcon, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatCents } from "@shared/money";
import { cn } from "@/lib/utils";
import { ClientStatus } from "@/components/client/ClientPage";
import type { ClientSelectionOption } from "./ClientSelections";

/**
 * Everything the builder attached to one option, for a client deciding
 * between them: every photo (not just the first), the full description, the
 * spec table, downloadable spec sheets and the product link.
 *
 * The card can only carry a thumbnail and a line of text, which is fine for
 * scanning and useless for choosing — this is where the actual decision is
 * made, so Choose this lives here too.
 *
 * The server already sends all of it (options carry their attachments and
 * `specifications`); nothing new is fetched.
 */

type Attachment = NonNullable<ClientSelectionOption["attachments"]>[number] & {
  fileName?: string | null;
};

const isImage = (a: Attachment) => a.fileType?.toLowerCase() === "image";

/**
 * Show the link itself rather than labelling it. A builder pastes whatever is
 * useful — a supplier page, a showroom, a magazine article, a Pinterest board
 * — so any wording we invent ("View on the supplier's site") is a guess that
 * is sometimes wrong. The address says where it goes.
 */
const prettyUrl = (url: string) => {
  const trimmed = url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  return trimmed.length > 60 ? `${trimmed.slice(0, 57)}…` : trimmed;
};

export function ClientOptionDialog({
  option,
  open,
  onOpenChange,
  showPrice,
  canChoose,
  choosing,
  onChoose,
}: {
  option: ClientSelectionOption | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  showPrice: boolean;
  canChoose: boolean;
  choosing: boolean;
  onChoose: () => void;
}) {
  const [activeImage, setActiveImage] = useState(0);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  if (!option) return null;

  const attachments = (option.attachments ?? []) as Attachment[];
  const images = attachments.filter(isImage);
  const documents = attachments.filter((a) => !isImage(a));
  const specs = Object.entries((option as any).specifications ?? {}).filter(
    ([, v]) => v !== null && v !== undefined && String(v).trim() !== "",
  ) as Array<[string, unknown]>;
  const approved = !!option.approvedAt;
  const picked = !!option.isSelectedByClient;
  const hero = images[Math.min(activeImage, Math.max(images.length - 1, 0))];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl" data-testid="client-option-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {option.name}
            {approved ? (
              <ClientStatus label="Confirmed" tone="done" />
            ) : picked ? (
              <ClientStatus label="You approved this" tone="info" />
            ) : option.builderApproved ? (
              <ClientStatus label="Approved by your builder" tone="waiting" />
            ) : null}
          </DialogTitle>
          {(option.brand || option.sku) && (
            <DialogDescription>{[option.brand, option.sku].filter(Boolean).join(" · ")}</DialogDescription>
          )}
        </DialogHeader>

        <div className="space-y-4">
          {images.length > 0 ? (
            <div className="space-y-2">
              {/* Capped, not a fixed ratio: at 4/3 the photo alone filled a
                  laptop-height dialog and pushed the specs, documents and the
                  Choose button below the fold. */}
              <button
                type="button"
                className="block mx-auto rounded-md border overflow-hidden bg-muted aspect-square h-[42vh] max-w-full cursor-zoom-in"
                onClick={() => setViewerIndex(Math.min(activeImage, images.length - 1))}
                aria-label="View photo full size"
                data-testid="button-option-enlarge"
              >
                <CroppedImage src={hero?.filePath ?? ""} x={hero?.thumbnailX} y={hero?.thumbnailY} zoom={(hero as any)?.thumbnailZoom} />
              </button>
              <ImageLightbox
                images={images.map((img) => ({ src: img.filePath ?? "", alt: option.name }))}
                index={viewerIndex}
                onIndexChange={setViewerIndex}
              />
              {images.length > 1 && (
                <div className="flex gap-2 flex-wrap">
                  {images.map((image, i) => (
                    <button
                      key={image.id}
                      onClick={() => setActiveImage(i)}
                      className={cn(
                        "h-14 w-14 rounded-md overflow-hidden border-2",
                        i === activeImage ? "border-primary" : "border-transparent",
                      )}
                      aria-label={`Photo ${i + 1}`}
                      data-testid={`button-option-photo-${i}`}
                    >
                      <img src={image.filePath ?? ""} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="w-full rounded-md border bg-muted h-40 flex items-center justify-center">
              <ImageIcon className="h-7 w-7 text-muted-foreground/50" />
            </div>
          )}

          {option.description && <p className="text-sm whitespace-pre-wrap">{option.description}</p>}

          {specs.length > 0 && (
            <div className="rounded-md border divide-y">
              {specs.map(([key, value]) => (
                <div key={key} className="flex justify-between gap-4 px-3 py-2 text-sm">
                  <span className="text-muted-foreground">{key}</span>
                  <span className="text-right">{String(value)}</span>
                </div>
              ))}
            </div>
          )}

          {documents.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Documents</p>
              {documents.map((doc) => (
                <a
                  key={doc.id}
                  href={doc.filePath ?? "#"}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 text-sm text-primary hover:underline"
                  data-testid={`link-option-doc-${doc.id}`}
                >
                  <Download className="h-3.5 w-3.5" />
                  {doc.fileName || "Specification"}
                </a>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            {option.url ? (
              <a
                href={option.url}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-primary inline-flex items-center gap-1 hover:underline break-all"
                data-testid="link-option-url"
              >
                {prettyUrl(option.url)} <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
            ) : (
              <span />
            )}
            {showPrice && option.totalCost != null && (
              <span className="text-base font-semibold tabular-nums">{formatCents(option.totalCost)}</span>
            )}
          </div>

          {canChoose && !approved && (
            <Button
              className="w-full"
              variant={picked ? "outline" : "default"}
              disabled={choosing || picked}
              onClick={onChoose}
              data-testid="button-choose-in-dialog"
            >
              {choosing && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {picked ? <><Check className="h-4 w-4 mr-2" />Approved — your builder has been told</> : "Approve this option"}
            </Button>
          )}
          {canChoose && !approved && !picked && (
            <p className="text-xs text-muted-foreground text-center">
              {option.builderApproved
                ? "Your builder has approved this too, so approving it locks it in."
                : "Once you approve, you'll need to ask your builder to change it."}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
