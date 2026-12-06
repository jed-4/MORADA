import { useQuery } from "@tanstack/react-query";
import { startOfWeek, endOfWeek, format } from "date-fns";
import { useAuth } from "@/hooks/use-auth";
import type { WidgetProps } from "@/types/widgets";
import type { AssignablePerson } from "@shared/assignable";
import type { Timesheet } from "@shared/schema";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { StatusBadge } from "@/components/StatusBadge";

import { WidgetSkeleton } from "@/components/ui/WidgetSkeleton";
import { WidgetEmpty } from "@/components/ui/WidgetEmpty";
import { WidgetError } from "@/components/ui/WidgetError";

/** No per-person hours are stored yet, so everyone is measured against this. */
const TARGET_HOURS_PER_WEEK = 40;


export default function BusinessUtilizationWidget({}: WidgetProps) {
  // /api/users is admin-only (non-admins got the error state). The assignable
  // list is every active user in the company, for any signed-in team member.
  const usersQ = useQuery<AssignablePerson[]>({ queryKey: ["/api/users/assignable"] });
  const { user: me } = useAuth();
  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  // This week only. It used to download every timesheet ever logged, and
  // every task, on each visit.
  const timesheetsQ = useQuery<Timesheet[]>({
    queryKey: [`/api/timesheets?startDate=${format(weekStart, "yyyy-MM-dd")}&endDate=${format(weekEnd, "yyyy-MM-dd")}`],
  });
  const timesheets = timesheetsQ.data ?? [];

  if (usersQ.isLoading || timesheetsQ.isLoading) return <WidgetSkeleton rows={4} />;
  if (usersQ.isError || timesheetsQ.isError)
    return (
      <WidgetError
        onRetry={() => { usersQ.refetch(); timesheetsQ.refetch(); }}
        message="Couldn't load utilization."
      />
    );
  const users = usersQ.data ?? [];
  if (users.length === 0) return <WidgetEmpty title="No team members yet" />;
  // /api/timesheets only returns what the viewer's role may see, so for
  // anyone but an admin other people can read 0h. Say so rather than imply it.
  const limitedView = !(me as any)?.isAdminLike;

  // Client and supplier portal logins are users too; they have no capacity.
  const activeUsers = users.filter(u => u.userCategory === "team");

  const getUserUtilization = (userId: string) => {
    // Every hour logged this week except rejected ones. Approved-only read
    // low all week, since the week is approved after it ends.
    const userTimesheets = timesheets.filter(t =>
      t.userId === userId &&
      new Date(t.date) >= weekStart &&
      new Date(t.date) <= weekEnd &&
      t.status !== "rejected"
    );
    
    const hoursLogged = userTimesheets.reduce((sum, t) => sum + (Number(t.duration) || 0), 0); // timesheets store `duration` (net hours) — `hours` never existed
    const utilizationPercent = (hoursLogged / TARGET_HOURS_PER_WEEK) * 100;

    return {
      hoursLogged,
      utilizationPercent,
      status: utilizationPercent >= 80 ? "optimal" : 
              utilizationPercent >= 50 ? "moderate" : "low",
    };
  };

  const usersWithUtilization = activeUsers.map(user => ({
    ...user,
    utilization: getUserUtilization(user.id),
  })).sort((a, b) => b.utilization.utilizationPercent - a.utilization.utilizationPercent);

  const avgUtilization = usersWithUtilization.length > 0
    ? usersWithUtilization.reduce((sum, u) => sum + u.utilization.utilizationPercent, 0) / usersWithUtilization.length
    : 0;

  const totalHours = usersWithUtilization.reduce((sum, u) => sum + u.utilization.hoursLogged, 0);
  const totalCapacity = activeUsers.length * TARGET_HOURS_PER_WEEK;

  const getInitials = (firstName: string | null, lastName: string | null) => {
    return `${firstName?.[0] || ''}${lastName?.[0] || ''}`.toUpperCase() || '?';
  };

  if (activeUsers.length === 0) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground text-sm" data-testid="widget-utilization-empty">
        No team members found
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="widget-team-utilization">
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="p-2 rounded-md bg-muted/50">
          <p className="text-lg font-bold">{avgUtilization.toFixed(0)}%</p>
          <p className="text-data text-muted-foreground">Avg Utilization</p>
        </div>
        <div className="p-2 rounded-md bg-muted/50">
          <p className="text-lg font-bold">{totalHours.toFixed(0)}h</p>
          <p className="text-data text-muted-foreground">Logged</p>
        </div>
        <div className="p-2 rounded-md bg-muted/50">
          <p className="text-lg font-bold">{totalCapacity}h</p>
          <p className="text-data text-muted-foreground">Capacity</p>
        </div>
      </div>

      <div className="flex items-center gap-1 h-2 rounded-full overflow-hidden bg-muted">
        <div 
          className="h-full bg-green-500 transition-all"
          style={{ width: `${Math.min(100, (totalHours / totalCapacity) * 100)}%` }}
        />
      </div>
      <p className="text-center text-data text-muted-foreground">
        Week of {format(weekStart, "MMM d")} - {format(weekEnd, "MMM d")} · against a {TARGET_HOURS_PER_WEEK}h week
      </p>
      {limitedView && (
        <p className="text-center text-label text-muted-foreground" data-testid="text-utilization-scope">
          Shows only the timesheets your role can see
        </p>
      )}

      <ScrollArea className="h-[180px]">
        <div className="space-y-2 pr-4">
          {usersWithUtilization.map((user) => {
            const { hoursLogged, utilizationPercent, status } = user.utilization;
            
            return (
              <div key={user.id} className="flex items-center gap-2 p-2 rounded-md border">
                <Avatar className="h-7 w-7">
                  <AvatarImage src={user.profileImageUrl || undefined} />
                  <AvatarFallback className="text-data">
                    {getInitials(user.firstName, user.lastName)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="text-xs font-medium truncate">
                      {user.firstName} {user.lastName}
                    </span>
                    <StatusBadge
                      status={status}
                      tone={status === "optimal" ? "success" : status === "moderate" ? "warning" : "danger"}
                      label={`${utilizationPercent.toFixed(0)}%`}
                    />
                  </div>
                  <Progress 
                    value={Math.min(100, utilizationPercent)} 
                    className={`h-1 ${utilizationPercent > 100 ? '[&>div]:bg-orange-500' : ''}`}
                  />
                  <div className="flex items-center justify-between mt-0.5 text-label text-muted-foreground">
                    <span>{hoursLogged.toFixed(1)}h / {TARGET_HOURS_PER_WEEK}h</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
