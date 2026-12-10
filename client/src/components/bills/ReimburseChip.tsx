import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCurrency } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { reimbursementOwed, type ReimbursableBillLike } from "@shared/reimbursement";

type ChipBill = ReimbursableBillLike & { createdById?: string | null; total?: number | null };

/**
 * "First Last" for a user id. /api/users/assignable is the company's staff,
 * readable by anyone signed in (/api/teams is crews, not people).
 */
export function useTeamMemberName() {
  const { data: people = [] } = useQuery<any[]>({ queryKey: ["/api/users/assignable"] });
  return (userId: string | null | undefined): string | null => {
    if (!userId) return null;
    const p = (Array.isArray(people) ? people : []).find((u: any) => u.id === userId);
    if (!p) return null;
    return [p.firstName, p.lastName].filter(Boolean).join(" ") || p.displayName || null;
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
        {/* Solid red on purpose: the status "danger" wash reads as pale pink
            in dark mode, and this has to stand out in a long list. */}
        <Badge
          variant="status-danger"
          className={cn("bg-destructive text-white", className)}
          data-testid="chip-reimburse"
        >
          Reimburse
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        Reimburse {who} · {formatCurrency(bill.total ?? 0)}
      </TooltipContent>
    </Tooltip>
  );
}
