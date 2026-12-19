import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Project } from "@shared/schema";

/** Copy template items, or one stage, into a project. Projects are only fetched when this opens. */
export function AddToProjectDialog({ title, description, pending, onAdd, onClose, children, testId }: {
  title: string;
  description: string;
  pending: boolean;
  onAdd: (project: { id: string; name: string }) => void;
  onClose: () => void;
  children?: React.ReactNode;
  testId: string;
}) {
  const [projectId, setProjectId] = useState("");
  const { data: projects = [], isLoading } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const project = projects.find((p) => p.id === projectId);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent data-testid={testId}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description} Nothing already in the project is removed.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>Project</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger className="mt-1" data-testid="select-project"><SelectValue placeholder={isLoading ? "Loading projects…" : "Choose a project"} /></SelectTrigger>
              <SelectContent>{projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {children}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => project && onAdd({ id: project.id, name: project.name })} disabled={!project || pending} data-testid="button-confirm-add-to-project">
            {pending ? "Adding…" : "Add to Project"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
