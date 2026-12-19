/** Small dialogs: name a new stage, add an item (phone, and the template editor), look at a stage's file. */
import { lazy, Suspense, useState } from "react";
import { Loader2, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { StageFile } from "./StageFiles";

const PdfInlineViewer = lazy(() => import("@/components/PdfInlineViewer"));

export function AddStageDialog({ after, pending, onAdd, onClose }: {
  /** The stage it goes below; none = at the end. */
  after?: string;
  pending: boolean;
  onAdd: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const add = () => { if (name.trim() && !pending) onAdd(name.trim()); };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Stage</DialogTitle>
          <DialogDescription>{after ? `Goes below "${after}".` : "Goes after the last stage."}</DialogDescription>
        </DialogHeader>
        <div>
          <Label htmlFor="stage-name">Stage name</Label>
          <Input
            id="stage-name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Demolition"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
            data-testid="input-new-stage-name"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={add} disabled={!name.trim() || pending} data-testid="button-create-stage">
            {pending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Adding…</> : "Add Stage"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AddItemDialog({ stages, initialStageId, typeOptions, onAdd, onClose }: {
  stages: { id: string; name: string }[];
  initialStageId: string | null;
  typeOptions: { value: string; label: string }[];
  onAdd: (item: { title: string; itemType: string; stageId: string }) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [itemType, setItemType] = useState(typeOptions.find((t) => t.value === "scope")?.value ?? typeOptions[0]?.value ?? "scope");
  const [stageId, setStageId] = useState(initialStageId ?? stages[0]?.id ?? "");
  const add = () => {
    if (!title.trim() || !stageId) return;
    onAdd({ title: title.trim(), itemType, stageId });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent data-testid="dialog-add-item">
        <DialogHeader>
          <DialogTitle>Add Item</DialogTitle>
          <DialogDescription>Open the item afterwards to add its details.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="item-title">Item name</Label>
            <Input id="item-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} data-testid="input-new-item-title" />
          </div>
          <div>
            <Label>Type</Label>
            <Select value={itemType} onValueChange={setItemType}>
              <SelectTrigger data-testid="select-new-item-type"><SelectValue /></SelectTrigger>
              <SelectContent>{typeOptions.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <Label>Stage</Label>
            <Select value={stageId} onValueChange={setStageId}>
              <SelectTrigger data-testid="select-new-item-stage"><SelectValue placeholder="Pick a stage" /></SelectTrigger>
              <SelectContent>{stages.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={add} disabled={!title.trim() || !stageId} data-testid="button-create-item">Add Item</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FilePreviewDialog({ file, onClose }: { file: StageFile; onClose: () => void }) {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const is = (...list: string[]) => list.includes(ext);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{file.name}</DialogTitle>
          <DialogDescription>
            {file.size < 1024 * 1024 ? `${Math.round(file.size / 1024)} KB` : `${(file.size / (1024 * 1024)).toFixed(1)} MB`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-[200px] items-center justify-center overflow-hidden rounded-md border border-border bg-muted/30">
          {is("png", "jpg", "jpeg", "gif", "webp", "svg", "bmp") ? (
            <img src={file.objectPath} alt={file.name} className="max-h-[60vh] w-auto object-contain" data-testid="img-attachment-preview" />
          ) : is("pdf") ? (
            <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">Loading PDF…</div>}>
              <PdfInlineViewer url={file.objectPath} />
            </Suspense>
          ) : is("mp4", "webm", "mov", "ogv") ? (
            <video src={file.objectPath} controls className="max-h-[60vh] w-full" data-testid="video-attachment-preview" />
          ) : is("mp3", "wav", "ogg", "m4a") ? (
            <audio src={file.objectPath} controls className="w-full p-4" data-testid="audio-attachment-preview" />
          ) : (
            <div className="flex flex-col items-center gap-2 p-8 text-muted-foreground">
              <Paperclip className="h-8 w-8" />
              <div className="text-sm">No preview for this type of file.</div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" asChild data-testid="button-download-attachment">
            <a href={file.objectPath} download={file.name} target="_blank" rel="noreferrer">Download</a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
