import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { formatDistanceToNow, isAfter, isBefore, addDays } from "date-fns";
import type { WidgetProps } from "@/types/widgets";
import type { Reminder } from "@shared/schema";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Clock, DollarSign, Bell } from "lucide-react";
import { WidgetSkeleton } from "@/components/ui/WidgetSkeleton";
import { WidgetEmpty } from "@/components/ui/WidgetEmpty";
import { WidgetError } from "@/components/ui/WidgetError";
import type { AttentionResponse } from "./attention";

// Each kind gets its own share of the list, so a pile of overdue tasks can't
// push due-soon tasks and reminders out of sight.
const PER_KIND = 4;

export default function BusinessAlertsWidget({}: WidgetProps) {
  const [, navigate] = useLocation();
  // Tasks and bills come pre-filtered from the server (it used to download
  // every task and bill in the company to count a handful).
  const attentionQ = useQuery<AttentionResponse>({ queryKey: ["/api/business/attention"] });
  // The user's own reminders: a short list.
  const remindersQ = useQuery<Reminder[]>({ queryKey: ["/api/reminders"] });

  if (attentionQ.isLoading || remindersQ.isLoading) return <WidgetSkeleton rows={4} />;
  if (attentionQ.isError || remindersQ.isError)
    return (
      <WidgetError
        message="Couldn't load alerts."
        onRetry={() => {
          attentionQ.refetch();
          remindersQ.refetch();
        }}
      />
    );

  const a = attentionQ.data!;
  const reminders = remindersQ.data ?? [];
  const now = new Date();
  const upcomingThreshold = addDays(now, 7);

  // Reminders carry status + dueAt; snoozed ones resurface at snoozedUntil.
  const reminderWhen = (r: Reminder) => (r.status === "snoozed" && r.snoozedUntil ? r.snoozedUntil : r.dueAt);
  const upcomingReminders = reminders.filter((r) => {
    if (r.status !== "active" && r.status !== "snoozed") return false;
    const when = reminderWhen(r);
    return !!when && isAfter(new Date(when), now) && isBefore(new Date(when), upcomingThreshold);
  });

  const where = (projectName: string | null) => (projectName ? ` · ${projectName}` : "");
  const overdueMore = a.overdueCount - Math.min(PER_KIND, a.overdue.length);
  const alerts = [
    ...a.overdue.slice(0, PER_KIND).map((task) => ({
      id: `task-${task.id}`,
      icon: AlertTriangle,
      color: "text-red-500",
      bgColor: "bg-status-danger-bg",
      title: task.title,
      description: `Overdue ${formatDistanceToNow(new Date(task.dueDate))}${where(task.projectName)}`,
    })),
    ...a.dueSoon.slice(0, PER_KIND).map((task) => ({
      id: `urgent-${task.id}`,
      icon: Clock,
      color: "text-orange-500",
      bgColor: "bg-status-warning-bg",
      title: task.title,
      description: `Due ${formatDistanceToNow(new Date(task.dueDate), { addSuffix: true })}${where(task.projectName)}`,
    })),
    ...upcomingReminders.slice(0, PER_KIND).map((reminder) => ({
      id: `reminder-${reminder.id}`,
      icon: Bell,
      color: "text-blue-500",
      bgColor: "bg-status-info-bg",
      title: reminder.title,
      description: formatDistanceToNow(new Date(reminderWhen(reminder)!), { addSuffix: true }),
    })),
  ];

  const billsAwaiting = a.billsAwaiting ?? 0;
  if (alerts.length === 0 && billsAwaiting === 0) {
    return <WidgetEmpty title="All caught up!" message="No alerts or overdue items" />;
  }

  return (
    <div className="space-y-3" data-testid="business-alerts-widget">
      {billsAwaiting > 0 && (
        <button
          type="button"
          onClick={() => navigate("/bills")}
          className="w-full text-left flex items-center gap-3 p-2 rounded-md bg-status-warning-bg border border-yellow-500/20 hover:opacity-90"
          data-testid="alert-bills-awaiting"
        >
          <DollarSign className="h-4 w-4 text-yellow-500" />
          <div className="flex-1">
            <p className="text-sm font-medium">
              {billsAwaiting} {billsAwaiting === 1 ? "bill" : "bills"} to review
            </p>
            <p className="text-xs text-muted-foreground">Needs review or awaiting approval</p>
          </div>
          <Badge className="bg-status-warning-bg text-status-warning text-data">Action Required</Badge>
        </button>
      )}

      <ScrollArea className="h-[200px]">
        <div className="space-y-2 pr-4">
          {alerts.map((alert) => (
            <div key={alert.id} className={`flex items-start gap-2 p-2 rounded-md ${alert.bgColor}`}>
              <alert.icon className={`h-4 w-4 mt-0.5 ${alert.color}`} />
              <div className="flex-1 min-w-0">
                <p className="text-sm truncate">{alert.title}</p>
                <p className="text-xs text-muted-foreground truncate">{alert.description}</p>
              </div>
            </div>
          ))}
          {overdueMore > 0 && (
            <button
              type="button"
              onClick={() => navigate("/tasks")}
              className="text-xs text-bp-purple font-medium hover:underline px-2"
              data-testid="alert-more-overdue"
            >
              {overdueMore} more overdue {overdueMore === 1 ? "task" : "tasks"} →
            </button>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
