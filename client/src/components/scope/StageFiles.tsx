import { useRef } from "react";
import { Loader2, Paperclip, Plus, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { StageBarButton } from "./ScopeStageSection";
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

/** "📎 2" on a stage bar: the stage's files, and where a new one is added. */
export function StageFilesButton({ stageId, stageName, files, uploading, onAdd, onRemove, onPreview }: { stageId: string; stageName: string; files: StageFile[]; uploading: boolean } & StageFileHandlers) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <StageBarButton aria-label={`Files on ${stageName} (${files.length})`} title="Files" data-testid={`button-stage-files-${stageId}`}>
          {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Paperclip className="h-3 w-3" />}
          {files.length > 0 && <span className="tabular-nums">{files.length}</span>}
        </StageBarButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <p className="mb-2 text-xs font-semibold">Files on {stageName}</p>
        {files.length > 0 && <div className="mb-2"><FileChips stageId={stageId} files={files} onRemove={onRemove} onPreview={onPreview} /></div>}
        <AddFile stageId={stageId} uploading={uploading} onAdd={onAdd}>
          {(pick) => (
            <button type="button" onClick={pick} disabled={uploading} className="inline-flex h-7 items-center gap-1 text-xs font-medium text-primary disabled:opacity-50" data-testid={`button-attach-file-${stageId}`}>
              <Plus className="h-3.5 w-3.5" />{uploading ? "Uploading…" : "Add a file"}
            </button>
          )}
        </AddFile>
      </PopoverContent>
    </Popover>
  );
}
