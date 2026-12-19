import { useState } from "react";
import { Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import type { ScopeItem } from "@shared/schema";

/** An item's gear list: tick each piece off, add a photo of it. */
export function GearDialog({ item, onUpdate, onClose }: {
  item: ScopeItem;
  onUpdate: (id: string, data: Partial<ScopeItem>) => void;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [uploading, setUploading] = useState<number | null>(null);
  const gear = (Array.isArray(item.gearList) ? item.gearList : []) as { name: string; checked: boolean; photoUrl?: string }[];
  const change = (index: number, patch: object) =>
    onUpdate(item.id, { gearList: gear.map((g, i) => (i === index ? { ...g, ...patch } : g)) as any });

  const addPhoto = async (index: number, file: File) => {
    setUploading(index);
    try {
      const form = new FormData();
      form.append("photo", file);
      form.append("scopeItemId", item.id);
      form.append("gearItemName", gear[index].name);
      const res = await fetch("/api/scope/gear-photos", { method: "POST", body: form, credentials: "include" });
      if (!res.ok) throw new Error("Upload failed");
      change(index, { photoUrl: (await res.json()).photoUrl });
      toast({ title: "Photo added" });
    } catch {
      toast({ title: "Photo not added", description: "Try again.", variant: "destructive" });
    } finally {
      setUploading(null);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Gear checklist</DialogTitle>
          <DialogDescription>Gear for {item.title}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[400px] space-y-2 overflow-y-auto">
          {gear.map((g, i) => (
            <div key={i} className="flex items-center gap-2 rounded p-2 hover:bg-muted/50">
              <Checkbox checked={g.checked} onCheckedChange={() => change(i, { checked: !g.checked })} data-testid={`checkbox-gear-${item.id}-${i}`} />
              <span className={`flex-1 text-sm ${g.checked ? "text-muted-foreground line-through" : ""}`}>{g.name}</span>
              {g.photoUrl && <Badge variant="outline" className="h-5 bg-status-success-bg text-xs text-status-success">Photo</Badge>}
              <label className="cursor-pointer font-normal" aria-label={`Add a photo of ${g.name}`}>
                <span className="flex h-6 items-center px-2"><Upload className="h-3 w-3" />{uploading === i && "…"}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploading === i}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void addPhoto(i, f); }}
                  data-testid={`input-gear-photo-${item.id}-${i}`}
                />
              </label>
            </div>
          ))}
        </div>
        <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
