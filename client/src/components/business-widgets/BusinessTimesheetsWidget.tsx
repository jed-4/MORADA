import { useQuery } from "@tanstack/react-query";
import { format, startOfWeek, endOfWeek, subWeeks } from "date-fns";
import type { WidgetProps } from "@/types/widgets";
import type { AssignablePerson } from "@shared/assignable";
import type { Timesheet, Project } from "@shared/schema";
import { ScrollArea } from "@/components/ui/scroll-area";
import { StatusBadge } from "@/components/StatusBadge";
import { Clock, CheckCircle, AlertCircle, XCircle } from "lucide-react";
import { WidgetSkeleton } from "@/components/ui/WidgetSkeleton";
import { WidgetEmpty } from "@/components/ui/WidgetEmpty";
import { WidgetError } from "@/components/ui/WidgetError";


export default function BusinessTimesheetsWidget({}: WidgetProps) {
  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  const ymd = (d: Date) => format(d, "yyyy-MM-dd");
  // This week and last only (recent entries + this week's totals). It used to
  // download every timesheet the company had ever logged to show one week.
  const timesheetsQ = useQuery<Timesheet[]>({
    queryKey: [`/api/timesheets?startDate=${ymd(subWeeks(weekStart, 1))}&endDate=${ymd(weekEnd)}`],
  });
  // Awaiting approval, whenever they were worked.
  const { data: pending = [] } = useQuery<Timesheet[]>({ queryKey: ["/api/timesheets?status=submitted"] });
  // /api/users is admin-only, so non-admins saw "Unknown" for every name.
  const { data: users = [] } = useQuery<AssignablePerson[]>({ queryKey: ["/api/users/assignable"] });
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });

  if (timesheetsQ.isLoading) return <WidgetSkeleton rows={4} />;
  if (timesheetsQ.isError)
    return <WidgetError onRetry={() => timesheetsQ.refetch()} message="Couldn't load timesheets." />;
  const timesheets = [...(timesheetsQ.data ?? [])].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );
  if (timesheets.length === 0 && pending.length === 0) {
    return <WidgetEmpty title="No timesheets in the last two weeks" />;
  }

  const thisWeekTimesheets = timesheets.filter(t => {
    const date = new Date(t.date);
    return date >= weekStart && date <= weekEnd;
  });

  const pendingTimesheets = pending;
  const approvedThisWeek = thisWeekTimesheets.filter(t => t.status === "approved");
  // Every hour logged this week, approved or not: the label says "logged".
  const totalHoursThisWeek = thisWeekTimesheets.filter(t => t.status !== "rejected").reduce((sum, t) => sum + (Number(t.duration) || 0), 0); // timesheets store `duration` (net hours) — `hours` never existed

  const getUserName = (userId: string) => {
    const user = users.find(u => u.id === userId);
    if (!user) return "Unknown";
    return `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.displayName || user.email || "Unknown";
  };

  const getProjectName = (projectId: string | null) => {
    if (!projectId) return "Business";
    const project = projects.find(p => p.id === projectId);
    return project?.name || "Unknown Project";
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "approved":
        return <CheckCircle className="h-3.5 w-3.5 text-green-500" />;
      case "submitted":
        return <AlertCircle className="h-3.5 w-3.5 text-yellow-500" />;
      case "rejected":
        return <XCircle className="h-3.5 w-3.5 text-red-500" />;
      default:
        return <Clock className="h-3.5 w-3.5 text-muted-foreground" />;
    }
  };

  return (
    <div className="space-y-4" data-testid="business-timesheets-widget">
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="p-2 rounded-md bg-muted/50">
          <p className="text-lg font-semibold">{totalHoursThisWeek.toFixed(1)}h</p>
          <p className="text-data text-muted-foreground">Logged this week</p>
        </div>
        <div className="p-2 rounded-md bg-muted/50">
          <p className="text-lg font-semibold">{pendingTimesheets.length}</p>
          <p className="text-data text-muted-foreground">Awaiting approval</p>
        </div>
        <div className="p-2 rounded-md bg-muted/50">
          <p className="text-lg font-semibold">{approvedThisWeek.length}</p>
          <p className="text-data text-muted-foreground">Approved this week</p>
        </div>
      </div>

      <ScrollArea className="h-[180px]">
        <div className="space-y-2 pr-4">
          <p className="text-xs font-medium text-muted-foreground">Recent Entries</p>
          {timesheets.slice(0, 6).map((entry) => (
            <div key={entry.id} className="flex items-center justify-between p-2 rounded-md border text-sm">
              <div className="flex items-center gap-2 min-w-0">
                {getStatusIcon(entry.status)}
                <div className="min-w-0">
                  <p className="truncate text-sm">{getUserName(entry.userId)}</p>
                  <p className="text-data text-muted-foreground truncate">
                    {getProjectName(entry.projectId)} • {format(new Date(entry.date), "MMM d")}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{(Number(entry.duration) || 0).toFixed(1)}h</span>
                <StatusBadge status={entry.status} />
              </div>
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
