import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCurrency } from "@/lib/formatters";
import { reimbursementOwed, type ReimbursableBillLike } from "@shared/reimbursement";

type ChipBill = ReimbursableBillLike & { createdById?: string | null; total?: number | null };

/** "First Last" for a user id, from the team list (cached app-wide). */
export function useTeamMemberName() {
  const { data: teamMembers = [] } = useQuery<any[]>({ queryKey: ["/api/teams"] });
  return (userId: string | null | undefined): string | null => {
    if (!userId) return null;
    const m = (Array.isArray(teamMembers) ? teamMembers : []).find(
      (t: any) => t.id === userId || t.userId === userId,
    );
    if (!m) return null;
    return m.firstName ? `${m.firstName} ${m.lastName || ""}`.trim() : m.email || null;
  };
}

/**
 * The red "Reimburse" chip beside a bill's supplier: someone paid this out of
 * their own pocket and hasn't been paid back. It goes away when the bill is
 * paid. Hover says who and how much.
 */
export function ReimburseChip({ bill, className }: { bill: ChipBill; className?: string }) {
  const nameOf = useTeamMemberName();
  if (!reimbursementOwed(bill)) return null;
  const who = nameOf(bill.createdById) ?? "the person who paid";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="status-danger" className={className} data-testid="chip-reimburse">
          Reimburse
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        Reimburse {who} · {formatCurrency(bill.total ?? 0)}
      </TooltipContent>
    </Tooltip>
  );
}
