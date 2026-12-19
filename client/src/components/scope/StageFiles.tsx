import { useRef } from "react";
import { Paperclip, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { FAINT_TEXT } from "./ScopeUI";

export interface StageFile {
  id: string;
  name: string;
  objectPath: string;
  size: number;
  uploadedAt?: string;
}

export interface StageFileHandlers {
  onAdd: (stageId: string, file: File) => void;
  onRemove: (stageId: string, fileId: string) => void;
  onPreview: (file: StageFile) => void;
}

const sizeLabel = (n: number) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;

/** Opens the file picker. Whatever is picked goes to the stage. */
export function AddFile({ stageId, uploading, onAdd, children }: { stageId: string; uploading: boolean; onAdd: StageFileHandlers["onAdd"]; children: (pick: () => void) => React.ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      {children(() => { if (!uploading) input.current?.click(); })}
      <input
        ref={input}
        type="file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onAdd(stageId, file);
        }}
        data-testid={`input-attach-file-${stageId}`}
      />
    </>
  );
}

export function FileChips({ stageId, files, onRemove, onPreview }: { stageId: string; files: StageFile[] } & Pick<StageFileHandlers, "onRemove" | "onPreview">) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {files.map((f) => (
        <span key={f.id} className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] pl-2 pr-1 text-[11.5px]">
          <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
          <button type="button" className="min-w-0 truncate hover:underline" onClick={() => onPreview(f)} title={`Preview ${f.name}`} data-testid={`button-preview-attachment-${f.id}`}>{f.name}</button>
          <span className={cn("shrink-0 tabular-nums", FAINT_TEXT)}>{sizeLabel(f.size)}</span>
          <button type="button" className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-destructive" onClick={() => onRemove(stageId, f.id)} aria-label={`Remove ${f.name}`} data-testid={`button-remove-attachment-${f.id}`}><X className="h-3 w-3" /></button>
        </span>
      ))}
    </div>
  );
}
