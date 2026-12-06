import { lazy, Suspense, useState } from "react";
import { Loader2 } from "lucide-react";
import { usePermission } from "@/hooks/use-permission";
import { PORTAL_KEYS } from "@shared/clientPortalPermissions";
import { clientDefectAccessAllowsView } from "@shared/defectClientView";
import { useProject } from "@/contexts/ProjectContext";

const ClientDefects = lazy(() => import("./ClientDefects"));
const ClientHandover = lazy(() => import("./ClientHandover"));

/**
 * The client's Defects tab: their defects (portal.defects) and the handover
 * list (portal.handover). The two stay separate — the handover list has its
 * own project switch. With both, a small switcher picks which one shows.
 */
export default function ClientDefectsTab() {
  const { currentProject } = useProject();
  const p = currentProject as { clientDefectAccess?: string | null; shareHandoverWithClient?: boolean | null } | null;
  // Role tick AND the job's own switch (before the project loads, the role alone).
  const canDefects = usePermission(PORTAL_KEYS.defects, "view") && (!p || clientDefectAccessAllowsView(p.clientDefectAccess));
  const canHandover = usePermission(PORTAL_KEYS.handover, "view") && (!p || !!p.shareHandoverWithClient);
  const [view, setView] = useState<"defects" | "handover">(canDefects ? "defects" : "handover");
  const showing = !canDefects ? "handover" : !canHandover ? "defects" : view;

  return (
    <div className="space-y-3">
      {canDefects && canHandover && (
        <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5" role="tablist" aria-label="Defects view">
          {([["defects", "Defects"], ["handover", "Handover list"]] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={showing === key}
              onClick={() => setView(key)}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                showing === key ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
              data-testid={`client-defects-view-${key}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <Suspense fallback={<div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}>
        {showing === "defects" ? <ClientDefects /> : <ClientHandover />}
      </Suspense>
    </div>
  );
}
