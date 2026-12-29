import { useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { useUpload } from "@/hooks/use-upload";
import { useToast } from "@/hooks/use-toast";
import { FileChip } from "./rfqUi";

export interface AttachedFile { name: string; url: string }

export const rfqFiles = (r: { attachmentUrls?: string[] | null; attachmentFileNames?: string[] | null }): AttachedFile[] =>
  (r.attachmentUrls ?? []).map((url, i) => ({ url, name: r.attachmentFileNames?.[i] || `Attachment ${i + 1}` }));
/** The two lists are matched by position, so they're always saved together. */
export const rfqFileColumns = (files: AttachedFile[]) => ({ attachmentUrls: files.map((f) => f.url), attachmentFileNames: files.map((f) => f.name) });

/** Plans, specs and drawings that go to every supplier. */
export function RfqAttachments({ files, onChange }: { files: AttachedFile[]; onChange: (next: AttachedFile[]) => void }) {
  const { toast } = useToast();
  const { uploadFile } = useUpload();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const add = async (list: File[]) => {
    if (!list.length) return;
    setBusy(true);
    const added: AttachedFile[] = [];
    for (const file of list) {
      const up = await uploadFile(file);
      if (up) added.push({ name: file.name, url: up.objectPath });
      else toast({ title: `Couldn't upload ${file.name}`, variant: "destructive" });
    }
    setBusy(false);
    if (added.length) onChange([...files, ...added]);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add(Array.from(e.dataTransfer.files)); }} data-testid="rfq-attachments">
      {files.map((f, i) => (
        <span key={`${f.url}-${i}`} className="group/file inline-flex max-w-full items-center gap-0.5">
          <FileChip name={f.name} url={f.url} />
          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))} className="flex-shrink-0 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/file:opacity-100 [@media(pointer:coarse)]:opacity-100">
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className="inline-flex items-center gap-1 py-0.5 text-xs text-muted-foreground hover:text-foreground" data-testid="button-add-attachment">
        {busy ? <><Loader2 className="h-3 w-3 animate-spin" />Uploading…</> : "+ Add files"}
      </button>
      <input ref={input} type="file" multiple hidden onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; add(l); }} data-testid="input-rfq-attachment" />
    </div>
  );
}
