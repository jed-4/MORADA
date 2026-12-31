import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { NewDocumentNumber } from "@/components/documents/DocumentNumber";
import { useToast } from "@/hooks/use-toast";
import { useNextNumber } from "@/lib/documentNumbers";
import { apiRequest } from "@/lib/queryClient";
import type { Project, PurchaseOrder } from "@shared/schema";

/** `userId` when it's one of our own subcontractor logins, so it's a Sub PO. */
export interface POSupplierOption { key: string; name: string; contactId?: string; userId?: string }

/** New PO. Nothing exists, and no number is used, until Create is pressed. */
export function NewPurchaseOrderDialog({ open, onOpenChange, projectId, suppliers, onCreated }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Set inside a project; otherwise the form asks. */
  projectId?: string;
  suppliers: POSupplierOption[];
  onCreated: (po: PurchaseOrder) => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"], enabled: open && !projectId });
  const [pickedProject, setPickedProject] = useState("");
  const [title, setTitle] = useState("");
  const [supplierKey, setSupplierKey] = useState("");
  const [requiredBy, setRequiredBy] = useState("");
  const [override, setOverride] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPickedProject(""); setTitle(""); setSupplierKey(""); setRequiredBy(""); setOverride(null);
  }, [open]);

  const project = projectId || pickedProject;
  const supplier = suppliers.find((s) => s.key === supplierKey);
  // Someone who is both a contact and a login is paid as the contact.
  const asUser = !!supplier?.userId && !supplier.contactId;
  const type = asUser ? "sub_po" as const : "purchase_order" as const;
  const { blocked } = useNextNumber(type, project, open && !!project);

  const create = useMutation({
    mutationFn: () => apiRequest("/api/purchase-orders", "POST", {
      projectId: project,
      poType: "main",
      gstMode: "exclusive",
      title: title.trim(),
      supplierId: supplier && !asUser ? supplier.contactId : undefined,
      supplierUserId: asUser ? supplier!.userId : undefined,
      supplierName: supplier?.name,
      requiredByDate: requiredBy || undefined,
      numberOverride: override?.trim() || undefined,
    }) as Promise<PurchaseOrder>,
    onSuccess: (po) => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchase-orders"] });
      onOpenChange(false);
      onCreated(po);
    },
    onError: (e: Error) => toast({ title: "Purchase order not created", description: e.message, variant: "destructive" }),
  });
  const ready = !!project && !!title.trim() && !blocked && !create.isPending;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!create.isPending) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-new-po">
        <DialogHeader>
          <DialogTitle>New purchase order</DialogTitle>
          <DialogDescription>Nothing is saved until you press Create.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) create.mutate(); }}>
          {!projectId && (
            <div className="space-y-1.5">
              <Label>Project</Label>
              <SearchableSelect
                value={pickedProject} onValueChange={setPickedProject} placeholder="Choose a project"
                options={projects.map((p) => ({ value: p.id, label: p.name }))} data-testid="select-new-po-project"
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="new-po-title">What it's for</Label>
            <Input id="new-po-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Frame and truss supply" data-testid="input-new-po-title" />
          </div>
          <div className="space-y-1.5">
            <Label>Supplier or trade</Label>
            <SearchableSelect
              value={supplierKey} onValueChange={setSupplierKey} placeholder="Choose later" allowClear
              options={suppliers.map((s) => ({ value: s.key, label: s.name, description: s.userId && !s.contactId ? "Subcontractor" : undefined }))}
              data-testid="select-new-po-supplier"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-po-required">Required by</Label>
            <Input id="new-po-required" type="date" value={requiredBy} onChange={(e) => setRequiredBy(e.target.value)} data-testid="input-new-po-required" />
          </div>
          {project && (
            <div className="space-y-1.5">
              <Label>Number</Label>
              <div><NewDocumentNumber type={type} projectId={project} override={override} onOverride={setOverride} /></div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancel</Button>
            <Button type="submit" disabled={!ready} data-testid="button-create-po">
              {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
