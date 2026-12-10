import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Eye, EyeOff, MessageSquarePlus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  CLIENT_DEFECT_ACCESS,
  CLIENT_DEFECT_ACCESS_LABELS,
  normaliseClientDefectAccess,
  type ClientDefectAccess,
} from "@shared/defectClientView";

export const clientDefectAccessUrl = (projectId: string) => `/api/projects/${projectId}/client-defect-access`;

/** The job's client access level (team side). Defaults to none while loading. */
export function useClientDefectAccess(projectId: string | undefined) {
  const { data } = useQuery<{ access: ClientDefectAccess }>({
    queryKey: [projectId ? clientDefectAccessUrl(projectId) : "client-defect-access-none"],
    enabled: !!projectId,
  });
  return normaliseClientDefectAccess(data?.access);
}

const ICONS: Record<ClientDefectAccess, typeof Eye> = { none: EyeOff, view: Eye, report: MessageSquarePlus };

/**
 * Defects page header: how much of Defects the client gets on THIS job.
 * Steps up from No access (the default) → See defects you show them → See and
 * report issues. The client role's ticks in Roles & Permissions are the
 * ceiling; this is the per-job switch.
 */
export function DefectClientAccessButton({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const access = useClientDefectAccess(projectId);
  const url = clientDefectAccessUrl(projectId);

  const save = useMutation({
    mutationFn: (next: ClientDefectAccess) => apiRequest(url, "PUT", { access: next }),
    onSuccess: (_r, next) => {
      queryClient.setQueryData([url], { access: next });
      // The projects list carries it for the client shell.
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({ title: `Client access: ${CLIENT_DEFECT_ACCESS_LABELS[next].label}` });
      setOpen(false);
    },
    onError: (e: any) => toast({ title: "Couldn't change client access", description: e?.payload?.error || e?.message, variant: "destructive" }),
  });

  const Icon = ICONS[access];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={`h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1 ${
            access === "none" ? "" : "border-primary/40 text-primary"
          }`}
          data-testid="button-defect-client-access"
          title="What the client can see and do in Defects on this job"
        >
          <Icon className="w-3 h-3" />
          <span>Client: {CLIENT_DEFECT_ACCESS_LABELS[access].short}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-2">
        <div className="px-2 pt-1 pb-2">
          <p className="text-sm font-medium">Client access on this job</p>
          <p className="text-[11px] text-muted-foreground">
            Starts at No access. Step it up when you're ready. The handover list has its own switch under Handover.
          </p>
        </div>
        <div className="space-y-1" role="radiogroup" aria-label="Client access">
          {CLIENT_DEFECT_ACCESS.map((level) => {
            const L = CLIENT_DEFECT_ACCESS_LABELS[level];
            const LevelIcon = ICONS[level];
            const selected = level === access;
            return (
              <button
                key={level}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!canEdit || save.isPending}
                onClick={() => !selected && save.mutate(level)}
                className={`w-full text-left rounded-md border px-2.5 py-2 flex items-start gap-2 transition-colors disabled:opacity-60 ${
                  selected ? "border-primary/50 bg-primary/5" : "border-transparent hover:bg-muted/50"
                }`}
                data-testid={`client-access-${level}`}
              >
                <LevelIcon className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${selected ? "text-primary" : "text-muted-foreground"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{L.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{L.hint}</span>
                </span>
                {selected && <Check className="h-3.5 w-3.5 mt-0.5 text-primary shrink-0" />}
              </button>
            );
          })}
        </div>
        {!canEdit && <p className="px-2 pt-2 text-[11px] text-muted-foreground">You need edit access to Defects to change this.</p>}
      </PopoverContent>
    </Popover>
  );
}
