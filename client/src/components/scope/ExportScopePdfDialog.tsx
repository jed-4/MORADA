import { useState } from "react";
import { pdf } from "@react-pdf/renderer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import type { ScopeItem } from "@shared/schema";
import { ScopePDF } from "./ScopePDF";
import { plural } from "./scopeView";

const ALL = "all";

/**
 * Export PDF. Takes every item the person may see, whatever the search and
 * filter are doing to the page.
 *
 * Built when the button is pressed, never as a live <PDFDownloadLink>: that
 * re-rendered the document on every change and, because @react-pdf 4.3.1's
 * reconciler has no detachDeletedInstance, switching stage threw and took the
 * page down.
 */
export function ExportScopePdfDialog({ projectName, stages, onClose }: {
  projectName: string;
  /** In page order. */
  stages: { id: string; name: string; items: ScopeItem[] }[];
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [stageId, setStageId] = useState(ALL);
  const [building, setBuilding] = useState(false);
  const populated = stages.filter((s) => s.items.length > 0);
  const picked = stageId === ALL ? populated : stages.filter((s) => s.id === stageId);
  const total = populated.reduce((n, s) => n + s.items.length, 0);

  const download = async () => {
    setBuilding(true);
    try {
      const blob = await pdf(
        <ScopePDF projectName={projectName} sections={picked.map((s) => ({ stage: s.name, items: s.items }))} />,
      ).toBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = stageId === ALL ? "scope-all-stages.pdf" : `scope-${picked[0].name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`;
      link.click();
      // Revoke on a delay; revoking immediately can cancel the download.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      onClose();
    } catch (error) {
      console.error("Error generating scope PDF:", error);
      toast({ title: "Could not generate the PDF", variant: "destructive" });
    } finally {
      setBuilding(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent data-testid="dialog-export-pdf">
        <DialogHeader>
          <DialogTitle>Export PDF</DialogTitle>
          <DialogDescription>Download the scope as a PDF. Stages with nothing in them are left out of All stages.</DialogDescription>
        </DialogHeader>
        <div>
          <Label>Stage</Label>
          <Select value={stageId} onValueChange={setStageId}>
            <SelectTrigger className="mt-1" data-testid="select-pdf-stage"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All stages ({plural(total, "item")})</SelectItem>
              {stages.map((s) => (
                <SelectItem key={s.id} value={s.id}>{s.name} ({plural(s.items.length, "item")})</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button onClick={download} disabled={building || picked.every((s) => s.items.length === 0)} data-testid="button-download-scope-pdf">
            {building ? "Generating…" : "Download PDF"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
