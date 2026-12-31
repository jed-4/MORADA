import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useProject } from "@/contexts/ProjectContext";
import type { JobNumberBlock } from "@/lib/documentNumbers";
import type { Project } from "@shared/schema";
import { JOB_NUMBER_REQUIRED_EVENT, JOB_NUMBER_REQUIRED_MESSAGE } from "@shared/documentNumbers";

/** Opens Project Settings for a project, wherever you are. */
export function useOpenProjectSettings() {
  const [, navigate] = useLocation();
  const { setCurrentProject } = useProject();
  const { data: projects } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  return (projectId: string) => {
    const project = projects?.find((p) => p.id === projectId);
    if (project) setCurrentProject(project);
    navigate("/project-settings");
  };
}

/** Shown whenever a save is refused because the project has no job number. */
export function JobNumberPrompt() {
  const [block, setBlock] = useState<JobNumberBlock | null>(null);
  const openSettings = useOpenProjectSettings();
  useEffect(() => {
    const show = (e: Event) => setBlock((e as CustomEvent<JobNumberBlock>).detail);
    window.addEventListener(JOB_NUMBER_REQUIRED_EVENT, show);
    return () => window.removeEventListener(JOB_NUMBER_REQUIRED_EVENT, show);
  }, []);
  return (
    <Dialog open={!!block} onOpenChange={(o) => !o && setBlock(null)}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-job-number-required">
        <DialogHeader>
          <DialogTitle>{JOB_NUMBER_REQUIRED_MESSAGE}</DialogTitle>
          <DialogDescription>
            {block?.projectName ? `${block.projectName} has no job number, so ` : "This project has no job number, so "}
            nothing was saved. Set it in Project Settings, then save again.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setBlock(null)}>Not now</Button>
          <Button
            onClick={() => { const id = block!.projectId; setBlock(null); openSettings(id); }}
            data-testid="button-open-project-settings"
          >
            Open Project Settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The same message inside a create form, before anything is typed. */
export function JobNumberNotice({ block }: { block: JobNumberBlock }) {
  const openSettings = useOpenProjectSettings();
  return (
    <p className="text-xs text-destructive" data-testid="notice-job-number-required">
      {JOB_NUMBER_REQUIRED_MESSAGE}.{" "}
      <button type="button" className="font-medium underline underline-offset-2" onClick={() => openSettings(block.projectId)}>
        Project Settings
      </button>
    </p>
  );
}
