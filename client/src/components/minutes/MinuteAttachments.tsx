import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Paperclip, Plus, Upload, Image as ImageIcon, FileText, MoreVertical, ExternalLink, Trash2, Loader2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useUpload } from "@/hooks/use-upload";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { formatFileSize, type MinuteAttachment } from "@shared/minuteDisplay";

/**
 * Site photos and markups on the minute. Uploaded through the same
 * /api/uploads/file pipeline as every other file in Morada, then attached with
 * the signed grant it returns (POST /api/minutes/:id/attachments).
 */
export function MinuteAttachments({ minuteId, attachments, canEdit }: {
  minuteId: string;
  attachments: MinuteAttachment[];
  canEdit: boolean;
}) {
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(0);
  const { uploadFile } = useUpload();

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/minutes", minuteId] });
  };

  const remove = useMutation({
    mutationFn: async (objectPath: string) =>
      apiRequest(`/api/minutes/${minuteId}/attachments?objectPath=${encodeURIComponent(objectPath)}`, "DELETE"),
    onSuccess: refresh,
    onError: (e: any) => toast({ title: "Could not remove the file", description: e?.message, variant: "destructive" }),
  });

  const handleFiles = async (files: FileList | File[] | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    setBusy((n) => n + list.length);
    for (const file of list) {
      try {
        const up = await uploadFile(file);
        if (!up?.objectPath || !up.uploadGrant) throw new Error("Upload did not complete");
        await apiRequest(`/api/minutes/${minuteId}/attachments`, "POST", {
          objectPath: up.objectPath,
          uploadGrant: up.uploadGrant,
          name: file.name,
          mimeType: file.type || up.metadata?.contentType,
          size: file.size,
        });
      } catch (e: any) {
        toast({ title: `Could not attach ${file.name}`, description: e?.message, variant: "destructive" });
      } finally {
        setBusy((n) => n - 1);
      }
    }
    refresh();
  };

  return (
    <section data-testid="section-attachments">
      <div className="flex items-center gap-2 h-7">
        <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
        <h3 className="text-[13px] font-semibold">Attachments</h3>
        {attachments.length > 0 && <span className="text-[11px] text-muted-foreground tabular-nums">{attachments.length}</span>}
        <div className="flex-1" />
        {canEdit && (
          <button type="button" onClick={() => inputRef.current?.click()} className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground" data-testid="button-add-attachment">
            <Plus className="h-3 w-3" />Add
          </button>
        )}
      </div>

      <div className="mt-1 space-y-1">
        {attachments.map((a) => {
          const isImage = (a.mimeType || "").startsWith("image/") || /\.(jpe?g|png|gif|webp|heic)$/i.test(a.name);
          const Icon = isImage ? ImageIcon : FileText;
          return (
            <div key={a.objectPath} className="group flex items-center gap-2 h-9 px-2 rounded-md border border-[hsl(var(--sheet-border))] bg-card" data-testid="attachment-row">
              <Icon className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
              <a href={a.objectPath} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0 truncate text-[12.5px] hover:underline">
                {a.name}
              </a>
              <span className="text-[11px] text-muted-foreground tabular-nums">{formatFileSize(a.size)}</span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="h-5 w-5 rounded flex items-center justify-center text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]" aria-label="File options">
                    <MoreVertical className="h-3.5 w-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <a href={a.objectPath} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4 mr-2" />Open</a>
                  </DropdownMenuItem>
                  {canEdit && (
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => remove.mutate(a.objectPath)}>
                      <Trash2 className="h-4 w-4 mr-2" />Remove
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        })}

        {canEdit && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); void handleFiles(e.dataTransfer.files); }}
            className={cn(
              "w-full h-8 flex items-center justify-center gap-1.5 rounded-md border border-dashed text-[12px] text-muted-foreground transition-colors",
              dragOver ? "border-primary bg-primary/5 text-foreground" : "border-[hsl(var(--sheet-border))] hover:text-foreground",
            )}
            data-testid="attachment-dropzone"
          >
            {busy > 0 ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            {busy > 0 ? `Uploading ${busy}…` : "Drop files or click to upload"}
          </button>
        )}
        <input ref={inputRef} type="file" multiple className="hidden" onChange={(e) => { void handleFiles(e.target.files); e.target.value = ""; }} data-testid="input-attachment-file" />
      </div>
    </section>
  );
}
