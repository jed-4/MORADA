import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { ScopeTemplate } from "@shared/schema";
import { parseScopeTemplateData, scopeTemplateCounts } from "@shared/scopeTemplateLoad";
import { cn } from "@/lib/utils";
import { countsLabel, plural } from "./scopeView";

/** What "Replace" would take away, in the confirm. */
export interface CurrentScope {
  stages: number;
  items: number;
  done: number;
  files: number;
}

/**
 * Load Scope Template. Adds to the stages already there by default; "Replace
 * current scope" says exactly what goes and asks again. Mount it when it
 * opens: the template list is only fetched then.
 */
export function LoadTemplateDialog({ current, initialTemplateId, pending, onLoad, onClose }: {
  current: CurrentScope;
  initialTemplateId?: string | null;
  pending: boolean;
  onLoad: (templateId: string, replace: boolean) => void;
  onClose: () => void;
}) {
  const { data: templates = [], isLoading, isError } = useQuery<ScopeTemplate[]>({ queryKey: ["/api/scope-templates"] });
  const [picked, setPicked] = useState<string | null>(initialTemplateId ?? null);
  const [mode, setMode] = useState<"add" | "replace">("add");
  const [confirming, setConfirming] = useState(false);
  const template = templates.find((t) => t.id === picked);
  const parsed = template ? parseScopeTemplateData(template.templateData) : null;
  const counts = template ? scopeTemplateCounts(template.templateData) : null;
  // The load only makes stages that get an item, so say so before it happens.
  const emptyStages = parsed
    ? parsed.stages.filter((s) => !parsed.items.some((i) => (i.stageId ? i.stageId === s.id : i.stage === s.name))).length
    : 0;
  const hasScope = current.stages > 0 || current.items > 0;
  const replace = hasScope && mode === "replace";

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !pending) onClose(); }}>
      <DialogContent className="max-w-lg" data-testid="dialog-load-template">
        <DialogHeader>
          <DialogTitle>Load Scope Template</DialogTitle>
          <DialogDescription>Copy a template's stages and items into this project. Checklist lines start unticked.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="max-h-[200px] overflow-y-auto rounded-md border border-border" role="radiogroup" aria-label="Template">
            {isLoading ? (
              <p className="p-4 text-sm text-muted-foreground">Loading templates…</p>
            ) : isError ? (
              <p className="p-4 text-sm text-muted-foreground">Templates didn't load. Close this and try again.</p>
            ) : templates.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No scope templates yet. Make one in Templates › Scope templates.</p>
            ) : templates.map((t) => {
              const c = scopeTemplateCounts(t.templateData);
              const on = t.id === picked;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setPicked(t.id)}
                  className={cn("flex min-h-[44px] w-full flex-col justify-center border-b border-border/60 px-3 py-2 text-left last:border-b-0 md:min-h-0", on ? "bg-[#F3EFF7] dark:bg-[#3A3344]" : "hover:bg-muted/50")}
                  data-testid={`load-template-${t.id}`}
                >
                  <span className="text-sm font-medium">{t.name}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{countsLabel(c.stages, c.items)}</span>
                </button>
              );
            })}
          </div>

          {template && parsed && counts && (
            <div className="rounded-md bg-[#F9F6F1] px-3 py-2.5 dark:bg-white/5" data-testid="load-template-preview">
              <p className="text-sm font-medium">{template.name}</p>
              <p className="text-xs tabular-nums text-muted-foreground" data-testid="load-template-counts">{countsLabel(counts.stages, counts.items)}</p>
              {parsed.stages.length > 0 && (
                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                  {parsed.stages.slice(0, 6).map((s) => s.name).join(" · ")}
                  {parsed.stages.length > 6 && ` · and ${parsed.stages.length - 6} more`}
                </p>
              )}
              {emptyStages > 0 && (
                <p className="mt-1 text-xs text-muted-foreground" data-testid="load-template-empty-note">
                  {plural(emptyStages, "stage")} with no items won't be added.
                </p>
              )}
            </div>
          )}

          {hasScope && (
            <RadioGroup value={mode} onValueChange={(v) => setMode(v as "add" | "replace")} className="gap-2">
              <label className="flex cursor-pointer items-start gap-2.5 font-normal">
                <RadioGroupItem value="add" className="mt-0.5" data-testid="load-mode-add" />
                <span>
                  <span className="block text-sm font-medium">Add to existing stages</span>
                  <span className="block text-xs text-muted-foreground">Nothing is removed. Items already in a stage are skipped.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 font-normal">
                <RadioGroupItem value="replace" className="mt-0.5" data-testid="load-mode-replace" />
                <span>
                  <span className="block text-sm font-medium">Replace current scope</span>
                  <span className="block text-xs text-muted-foreground">
                    Removes this project's {plural(current.stages, "stage")} and {plural(current.items, "item")} first.
                  </span>
                </span>
              </label>
            </RadioGroup>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button
            disabled={!template || pending}
            onClick={() => (replace ? setConfirming(true) : template && onLoad(template.id, false))}
            data-testid="button-load-template"
          >
            {pending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading…</> : "Load Scope Template"}
          </Button>
        </DialogFooter>
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title="Replace this project's scope?"
          destructive
          confirmLabel="Replace scope"
          description={
            <>
              This permanently removes {plural(current.stages, "stage")} and {plural(current.items, "item")}
              {current.done > 0 && `, including ${current.done} marked done`}
              {current.files > 0 && `, and ${plural(current.files, "stage file")}`}, then loads "{template?.name}".
              {" "}Purchase orders, schedule items, checklists and tasks stay, but lose their link to a stage. This can't be undone.
            </>
          }
          onConfirm={() => template && onLoad(template.id, true)}
        />
      </DialogContent>
    </Dialog>
  );
}
