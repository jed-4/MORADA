import { useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** "New …" for a record that is edited on its own page. Nothing exists until Create. */
export function NameFirstDialog({ open, onOpenChange, title, label = "Name", placeholder, required = true, canCreate = true, pending, onCreate, children, testId }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  label?: string;
  placeholder?: string;
  required?: boolean;
  canCreate?: boolean;
  pending: boolean;
  onCreate: (name: string) => void;
  /** Fields under the name. */
  children?: ReactNode;
  testId: string;
}) {
  const [name, setName] = useState("");
  useEffect(() => { if (open) setName(""); }, [open]);
  const ready = canCreate && !pending && (!required || !!name.trim());
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!pending) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md" data-testid={`dialog-${testId}`}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Nothing is saved until you press Create.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) onCreate(name.trim()); }}>
          <div className="space-y-1.5">
            <Label htmlFor={testId}>{label}</Label>
            <Input id={testId} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={placeholder} data-testid={`input-${testId}`} />
          </div>
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
            <Button type="submit" disabled={!ready} data-testid={`button-create-${testId}`}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
