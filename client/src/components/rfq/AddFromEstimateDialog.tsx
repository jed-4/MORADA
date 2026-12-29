import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { resolveContractedEstimateId } from "@shared/contractedEstimate";
import { estimateLifecycle, pickCurrentEstimate } from "@shared/estimateStatus";
import type { Estimate, EstimateGroup, EstimateItem, Project, ScopeItem } from "@shared/schema";
import { money } from "./rfqUi";
import { estimateSections, lineFromEstimate, newLine, newSection, type DraftLine, type DraftSection } from "./rfqLines";

interface Option { id: string; label: string; line: DraftLine; already: boolean }

/** Pull lines from the project's estimate or scope into the RFQ. */
export function AddFromEstimateDialog({ open, onOpenChange, projectId, usedEstimateItems, onAdd }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  usedEstimateItems: Set<string>;
  onAdd: (sections: DraftSection[]) => void;
}) {
  const [source, setSource] = useState<"estimate" | "scope">("estimate");
  const [chosenEstimate, setChosenEstimate] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  useEffect(() => { if (open) { setPicked(new Set()); setQ(""); } }, [open]);

  const { data: projects } = useQuery<Project[]>({ queryKey: ["/api/projects"], enabled: open });
  const { data: estimates, isLoading: findingEstimate } = useQuery<Estimate[]>({
    queryKey: [`/api/estimates?projectId=${projectId}`], enabled: open,
  });
  const usable = useMemo(() => (estimates ?? []).filter((e) => estimateLifecycle(e.status) !== "archived"), [estimates]);
  const standard = resolveContractedEstimateId(projects?.find((p) => p.id === projectId), usable) ?? pickCurrentEstimate(usable)?.id ?? "";
  const estimateId = usable.some((e) => e.id === chosenEstimate) ? chosenEstimate : standard;

  const items = useQuery<EstimateItem[]>({ queryKey: ["/api/estimates", estimateId, "items"], queryFn: () => apiRequest(`/api/estimates/${estimateId}/items`, "GET"), enabled: open && !!estimateId });
  const groups = useQuery<EstimateGroup[]>({ queryKey: ["/api/estimates", estimateId, "groups"], queryFn: () => apiRequest(`/api/estimates/${estimateId}/groups`, "GET"), enabled: open && !!estimateId });
  const scope = useQuery<ScopeItem[]>({ queryKey: ["/api/projects", projectId, "scope"], queryFn: () => apiRequest(`/api/projects/${projectId}/scope`, "GET"), enabled: open && source === "scope" });

  const sections = useMemo<{ name: string; options: Option[] }[]>(() => {
    if (source === "estimate") {
      if (!items.data || !groups.data) return [];
      return estimateSections(items.data, groups.data).map((s) => ({
        name: s.name, options: s.items.map((i) => ({ id: i.id, label: i.name, line: lineFromEstimate(i), already: usedEstimateItems.has(i.id) })),
      }));
    }
    const byStage = new Map<string, Option[]>();
    for (const i of [...(scope.data ?? [])].sort((a, b) => a.displayOrder - b.displayOrder)) {
      if (!i.title.trim()) continue;
      const line = newLine({ description: i.title, estimateItemId: i.estimateItemId, costCodeId: i.costCodeId });
      byStage.set(i.stage, [...(byStage.get(i.stage) ?? []), { id: i.id, label: i.title, line, already: false }]);
    }
    return Array.from(byStage, ([name, options]) => ({ name, options }));
  }, [source, items.data, groups.data, scope.data, usedEstimateItems]);

  const term = q.trim().toLowerCase();
  const shown = sections
    .map((s) => ({ ...s, options: s.name.toLowerCase().includes(term) ? s.options : s.options.filter((o) => o.label.toLowerCase().includes(term)) }))
    .filter((s) => s.options.length);
  const setMany = (ids: string[], on: boolean) => setPicked((p) => {
    const next = new Set(p);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });
  const switchTo = (s: "estimate" | "scope") => { setSource(s); setPicked(new Set()); };

  const loading = source === "estimate" ? findingEstimate || (!!estimateId && (items.isLoading || groups.isLoading)) : scope.isLoading;
  const broken = source === "estimate" ? items.isError || groups.isError : scope.isError;
  const count = picked.size;
  const add = () => {
    onAdd(sections.map((s) => newSection(s.name, s.options.filter((o) => picked.has(o.id)).map((o) => o.line))).filter((s) => s.lines.length));
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="dialog-add-from-estimate">
        <DialogHeader className="text-left">
          <DialogTitle>Add from estimate / scope</DialogTitle>
          <DialogDescription>Estimate prices are your cost ex GST. Suppliers never see them.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-9 rounded-md border p-0.5" role="group" aria-label="Source">
              {(["estimate", "scope"] as const).map((s) => (
                <button key={s} type="button" aria-pressed={source === s} onClick={() => switchTo(s)} className={cn("rounded px-3 text-xs capitalize", source === s ? "bg-muted font-medium" : "text-muted-foreground")} data-testid={`source-${s}`}>{s}</button>
              ))}
            </div>
            {source === "estimate" && usable.length > 1 && (
              <Select value={estimateId} onValueChange={(v) => { if (v) { setChosenEstimate(v); setPicked(new Set()); } }}>
                <SelectTrigger className="h-9 w-56 text-xs" data-testid="select-estimate"><SelectValue /></SelectTrigger>
                <SelectContent>{usable.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search lines…" className="h-9 min-w-[140px] flex-1 text-[13px]" data-testid="input-search-lines" />
          </div>
          <div className="max-h-[46vh] overflow-y-auto rounded-md border">
            {!shown.length ? (
              <p className="px-3 py-8 text-center text-muted-foreground">
                {loading ? "Loading…" : broken ? "Couldn't load the lines. Close this and try again." : term ? "No lines match." : source === "estimate" ? "This project has no estimate lines yet." : "This project has no scope items yet."}
              </p>
            ) : shown.map((s) => {
              const ids = s.options.map((o) => o.id);
              const on = ids.filter((id) => picked.has(id)).length;
              return (
                <div key={s.name || "none"}>
                  <label className="flex cursor-pointer items-center gap-2.5 border-b bg-muted px-3 py-2 font-semibold">
                    <Checkbox checked={on === ids.length ? true : on ? "indeterminate" : false} onCheckedChange={(c) => setMany(ids, !!c)} />
                    <span className="min-w-0 break-words">{s.name || "No section"}</span>
                  </label>
                  {s.options.map((o) => (
                    <label key={o.id} className="flex cursor-pointer items-start gap-2.5 border-b px-3 py-2 font-normal last:border-b-0" data-testid={`line-option-${o.id}`}>
                      <Checkbox className="mt-0.5" checked={picked.has(o.id)} onCheckedChange={(c) => setMany([o.id], !!c)} />
                      <span className="min-w-0 flex-1 break-words">{o.label}{o.already && <span className="ml-2 text-xs text-muted-foreground">Already on this RFQ</span>}</span>
                      {o.line.lineTotal !== null && (
                        <span className="flex-shrink-0 text-right tabular-nums text-muted-foreground">{o.line.quantity} {o.line.unit} · {money(o.line.lineTotal)}</span>
                      )}
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
        <DialogFooter className="flex-row justify-end gap-2 sm:space-x-0">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={add} disabled={!count} data-testid="button-add-lines">{count ? `Add ${count} line${count === 1 ? "" : "s"}` : "Add lines"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
