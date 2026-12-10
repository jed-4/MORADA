import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { Banknote, FileText, Loader2 } from "lucide-react";
import type { Bill, Project } from "@shared/schema";
import { reimbursementOwed } from "@shared/reimbursement";
import { ReimburseChip, useTeamMemberName } from "./ReimburseChip";

type ReimbursableBill = Bill & { supplierName?: string | null };

/**
 * Every "Paid by me" receipt, for the Reimbursements tab and its red flag.
 * One query key, so the tab and the list share the cache.
 */
export function useReimbursementBills(projectId?: string, enabled = true) {
  const params = { paidByEmployee: "true", ...(projectId ? { projectId } : {}) };
  return useQuery<ReimbursableBill[]>({
    queryKey: ["/api/bills", params],
    queryFn: async () => {
      const res = await fetch(`/api/bills?${new URLSearchParams(params)}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load reimbursements");
      return res.json();
    },
    enabled,
  });
}

/**
 * Who is owed for receipts they paid themselves. Nothing is actioned here:
 * each row opens its bill, which is approved and paid like any other (in Xero,
 * or Record Payment). Once the bill is paid it drops off this list.
 */
export function ReimbursementsQueue({ projectId }: { projectId?: string }) {
  const [, setLocation] = useLocation();
  const { data: allBills = [], isLoading } = useReimbursementBills(projectId);
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const nameOf = useTeamMemberName();

  const bills = allBills
    .filter(reimbursementOwed)
    .sort((a, b) => new Date(a.billDate as any).getTime() - new Date(b.billDate as any).getTime());

  const initials = (name: string) => name.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase();

  const imageUrl = (bill: ReimbursableBill): string | null => {
    const atts = Array.isArray((bill as any).attachmentUrls) ? (bill as any).attachmentUrls : [];
    const img = atts.find((a: any) => typeof a !== "string" && (a.mimeType || "").startsWith("image/"));
    return img?.objectPath || null;
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-48 text-muted-foreground text-sm">
        <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading reimbursements…
      </div>
    );
  }

  if (bills.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-48 gap-3 text-muted-foreground">
        <Banknote className="h-10 w-10 opacity-30" />
        <p className="text-sm">Nobody is owed for a receipt</p>
      </div>
    );
  }

  return (
    <div className="space-y-2 p-3">
      <p className="text-xs text-muted-foreground px-1">
        Pay these like any bill (in Xero, or Record Payment on the bill). They drop off once paid.
      </p>
      {bills.map(bill => {
        const who = nameOf((bill as any).createdById) ?? "Team member";
        const projectName = projects.find(p => p.id === bill.projectId)?.name;
        const img = imageUrl(bill);
        const href = bill.projectId ? `/projects/${bill.projectId}/bills/${bill.id}` : `/bills/${bill.id}`;
        return (
          <button
            key={bill.id}
            type="button"
            onClick={() => setLocation(href)}
            className="w-full text-left rounded-md border border-border bg-card p-3 flex items-center gap-3 hover-elevate active-elevate-2"
            data-testid={`row-reimbursement-${bill.id}`}
          >
            <div className="h-12 w-12 rounded-md border border-border bg-muted overflow-hidden shrink-0 flex items-center justify-center">
              {img ? <img src={img} alt="Receipt" className="h-full w-full object-cover" /> : <FileText className="h-5 w-5 text-muted-foreground" />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-foreground">{formatCurrency(bill.total)}</span>
                <span className="text-xs text-muted-foreground truncate">{bill.supplierName || "No supplier"}</span>
                <ReimburseChip bill={bill as any} />
              </div>
              <p className="text-xs text-muted-foreground line-clamp-1">{bill.notes || bill.billNumber}</p>
              <p className="text-[11px] text-muted-foreground">
                {formatDate(bill.billDate?.toString() || "")}
                {projectName ? ` · ${projectName}` : ""}
              </p>
            </div>
            <div className="shrink-0 flex flex-col items-end gap-1">
              <Avatar className="h-7 w-7">
                <AvatarFallback className="text-[10px] bg-muted">{initials(who)}</AvatarFallback>
              </Avatar>
              <span className="text-[11px] text-muted-foreground text-right max-w-[90px] leading-tight">{who}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
