import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { KnowledgeEditor } from "./KnowledgeEditor";
import { PAGES_URL, auDate, errorText, refreshKnowledge, type TreePage } from "./knowledge";

interface Version { id: string; title: string; createdAt: string; updatedAt?: string; createdByName: string | null }

const when = (d: string) => `${auDate(d)}, ${new Date(d).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}`;

export function KnowledgeHistory({ page, pages, onClose }: { page: TreePage; pages: TreePage[]; onClose: () => void }) {
  const { toast } = useToast();
  const base = `${PAGES_URL}/${page.id}/versions`;
  const { data: versions = [], isLoading, isError } = useQuery<Version[]>({ queryKey: [base], refetchOnMount: "always" });
  const [pickedId, setPickedId] = useState<string | null>(null);
  const picked = pickedId ?? versions[0]?.id ?? null;
  const { data: full } = useQuery<Version & { contentHtml: string }>({ queryKey: [`${base}/${picked}`], enabled: !!picked });
  const restore = useMutation({
    mutationFn: () => apiRequest(`${base}/${picked}/restore`, "POST"),
    onSuccess: async () => { await refreshKnowledge(); toast({ title: "Version restored" }); onClose(); },
    onError: (e: any) => toast({ title: "Couldn't restore that version", description: errorText(e), variant: "destructive" }),
  });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-[720px]" data-testid="knowledge-history">
        <SheetHeader className="flex-shrink-0 border-b border-[var(--kb-line)] px-5 py-4 text-left">
          <SheetTitle className="text-base">History</SheetTitle>
          <SheetDescription className="truncate">{page.title}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <div className="flex-shrink-0 overflow-y-auto border-[var(--kb-line)] bg-[var(--kb-tint)] p-2 max-md:max-h-[35%] max-md:border-b md:w-[230px] md:border-r">
            {isLoading ? <p className="p-2 text-sm text-muted-foreground">Loading…</p>
              : isError ? <p className="p-2 text-sm text-muted-foreground">The history didn't load.</p>
              : !versions.length ? <p className="p-2 text-sm text-muted-foreground">No earlier versions. They're kept each time the page is edited.</p>
              : versions.map((v, i) => (
                <button key={v.id} type="button" aria-pressed={picked === v.id} onClick={() => setPickedId(v.id)} className={cn("block min-h-[44px] w-full rounded-md px-2.5 py-1.5 text-left", picked === v.id ? "bg-[var(--kb-soft)] text-[var(--kb-soft-text)]" : "hover:bg-[var(--kb-hover)]")} data-testid={`version-${v.id}`}>
                  <span className="block text-[13px] font-medium">{when(v.updatedAt ?? v.createdAt)}</span>
                  <span className="block text-xs opacity-80">{v.createdByName ?? "Someone"}{i === 0 && " · Current"}</span>
                </button>
              ))}
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-5">
            {full && (
              <>
                <p className="mb-4 text-xl font-bold [overflow-wrap:anywhere]">{full.title}</p>
                {full.contentHtml ? <KnowledgeEditor key={full.id} compact content={full.contentHtml} editable={false} pages={pages} /> : <p className="text-sm text-muted-foreground">This version was empty.</p>}
              </>
            )}
          </div>
        </div>
        {picked && picked !== versions[0]?.id && (
          <div className="flex flex-shrink-0 items-center justify-between gap-3 border-t border-[var(--kb-line)] px-5 py-3">
            <span className="text-xs text-muted-foreground">The current version stays in the history.</span>
            <Button onClick={() => restore.mutate()} disabled={restore.isPending || !full} data-testid="button-restore-version">{restore.isPending ? "Restoring…" : "Restore this version"}</Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
