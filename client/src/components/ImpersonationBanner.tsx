import { useState } from "react";
import { Eye, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

export type ImpersonationInfo = {
  staffName: string;
  clientName: string;
  contactId: string | null;
  startedAt: string;
  returnTo: string;
};

export function useImpersonation(): ImpersonationInfo | null {
  const { user } = useAuth();
  return ((user as any)?.impersonation as ImpersonationInfo | null | undefined) ?? null;
}

/**
 * Shown on every page while a staff admin is viewing the portal as a client.
 * The server swapped the session to the client and refuses every write, so
 * this is the only way back to the staff view short of logging out.
 */
export function ImpersonationBanner() {
  const info = useImpersonation();
  const { toast } = useToast();
  const [exiting, setExiting] = useState(false);
  if (!info) return null;

  const exit = async () => {
    setExiting(true);
    try {
      const res: any = await apiRequest("/api/impersonation/exit", "POST");
      // Full reload: every cached query was fetched as the client.
      window.location.assign(res?.returnTo || info.returnTo || "/");
    } catch (error: any) {
      setExiting(false);
      toast({ variant: "destructive", title: "Couldn't exit", description: error?.message || "Try logging out instead." });
    }
  };

  return (
    <div
      role="status"
      className="mt-2 flex items-center justify-between gap-3 rounded-md border border-[hsl(var(--amber))] bg-[hsl(var(--amber-light))] px-3 py-2 text-sm"
      data-testid="banner-view-as-client"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Eye className="h-4 w-4 shrink-0 text-foreground" />
        <span className="truncate">
          Viewing as <span className="font-medium">{info.clientName}</span> — read-only
        </span>
      </div>
      <Button size="sm" variant="outline" onClick={exit} disabled={exiting} data-testid="button-exit-view-as-client">
        {exiting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Exit
      </Button>
    </div>
  );
}
