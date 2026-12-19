import { taskDeleteError } from "@/lib/taskDelete";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/StatusBadge";
import { resolveStatusChip } from "@/lib/statusChip";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import TaskEditModal from "@/components/TaskEditModal";
import {
  Calendar,
  Clock,
  MapPin,
  FileText,
  ExternalLink,
  FolderOpen,
  AlertTriangle,
  CalendarPlus,
  Loader2,
} from "lucide-react";
import { format } from "date-fns";
import type { CalendarEvent } from "./EnhancedCalendar";
import type { Task, Project } from "@shared/schema";

interface TaskDetailModalProps {
  event?: CalendarEvent | null;
  taskId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * No longer used: a task now opens straight in the task window, where it is
   * edited in place. Kept so existing callers still compile.
   */
  onEdit?: (task: Task) => void;
}

/** "14:00" -> "15:00", clamped so a late start can't roll past midnight. */
function addOneHour(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const end = Math.min(h * 60 + m + 60, 23 * 60 + 59);
  return `${`${Math.floor(end / 60)}`.padStart(2, "0")}:${`${end % 60}`.padStart(2, "0")}`;
}

/**
 * What opens when you click something on a calendar or in a task list.
 *
 * A task opens in the task window (TaskEditModal), the same one used
 * everywhere else, so it can be ticked, re-dated, reassigned and commented on
 * where you see it. There used to be a separate read-only summary here, which
 * meant two windows for one task and an Edit button to get from one to the
 * other.
 *
 * Everything that is not a task (Google Calendar events, schedule items,
 * meetings, reminders, repeats coming up) still gets this small read-only card.
 */
export function TaskDetailModal({ event, taskId, open, onOpenChange }: TaskDetailModalProps) {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  // Calendar event ids for tasks carry a "task-" prefix.
  const rawTaskId = taskId || event?.id;
  const effectiveTaskId = rawTaskId?.startsWith("task-") ? rawTaskId.slice(5) : rawTaskId;
  const isTask = taskId ? true : event?.type === "task";

  // Same key the task window reads, so it opens from a warm cache.
  const { data: taskDetails, isError: taskLoadFailed } = useQuery<Task>({
    queryKey: ["/api/tasks", effectiveTaskId],
    enabled: open && isTask && !!effectiveTaskId,
  });

  // Time already booked against this schedule item, so it's clear who is turning up.
  const { data: bookings = [] } = useQuery<any[]>({
    queryKey: ["/api/schedule-items", event?.id, "bookings"],
    queryFn: () => apiRequest(`/api/schedule-items/${event?.id}/bookings`, "GET").catch(() => []),
    enabled: open && event?.type === "schedule" && !!event?.id,
  });

  const projectIdForQuery = isTask ? undefined : event?.projectId;
  const { data: project } = useQuery<Project>({
    queryKey: ["/api/projects", projectIdForQuery],
    enabled: open && !!projectIdForQuery,
  });

  // Books an hour of the viewer's own time against this schedule item, as a linked
  // task. Deliberately not "assign me to the item": a five-day work bar would then
  // occupy five days of calendar for what is really a one-hour commitment.
  // Hooks stay above the early returns below.
  const bookTimeMutation = useMutation({
    mutationFn: async () => {
      const start = event?.startTime || "09:00";
      const end = event?.endTime || addOneHour(start);
      return await apiRequest(`/api/schedule-items/${event?.id}/book-time`, "POST", {
        startTime: start,
        endTime: end,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      queryClient.invalidateQueries({ queryKey: ["/api/schedule-items/calendar"] });
      queryClient.invalidateQueries({ queryKey: ["/api/schedule-items", event?.id, "bookings"] });
      toast({ title: "Time booked", description: "Added to your calendar. Drag it to adjust." });
      onOpenChange(false);
    },
    onError: (error: any) => {
      toast({ title: "Failed to book time", description: error.message, variant: "destructive" });
    },
  });

  const deleteTaskMutation = useMutation({
    mutationFn: async (id: string) => apiRequest(`/api/tasks/${id}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user-calendar-events"] });
      toast({ title: "Task deleted" });
    },
    onError: (error: any) => {
      toast({ ...taskDeleteError(error), variant: "destructive" });
    },
  });

  if (!event && !taskId) return null;

  if (isTask) {
    if (!open) return null;
    if (taskDetails) {
      return (
        <TaskEditModal
          task={taskDetails}
          open={open}
          onOpenChange={onOpenChange}
          onDelete={(id) => deleteTaskMutation.mutate(id)}
        />
      );
    }
    // The first fetch of a task not yet in the cache takes a moment. Hold a
    // small placeholder rather than letting the task window open empty, which
    // would read as "new task".
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-sm" data-testid="task-detail-loading">
          <DialogHeader>
            <DialogTitle className="text-base">{event?.title || "Task"}</DialogTitle>
            <DialogDescription className="flex items-center gap-2">
              {taskLoadFailed ? (
                "This task couldn't be opened. It may have been deleted."
              ) : (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Opening…
                </>
              )}
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    );
  }

  const isGoogleCalendar = event?.type === "google-calendar";
  const isSchedule = event?.type === "schedule";
  const isMeeting = event?.type === "meeting";
  const displayProjectId = event?.projectId;
  const displayDescription = event?.description || null;
  const displayStartDate = event?.startDate;
  const displayStartTime = event?.startTime;
  const displayEndTime = event?.endTime;
  const statusChip = resolveStatusChip(event?.status, null);
  const bookingStart = displayStartTime || "09:00";

  const handleNavigate = () => {
    if (!displayProjectId) return;
    if (isSchedule) navigate(`/projects/${displayProjectId}/schedule`);
    else if (isMeeting) navigate(`/projects/${displayProjectId}/minutes`);
    else return;
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="calendar-event-detail-dialog">
        <DialogHeader>
          <div className="flex items-start justify-between gap-4 pr-6">
            <div className="flex-1 min-w-0">
              <DialogTitle className="text-xl flex items-center gap-2 flex-wrap">
                {event?.title}
                {isGoogleCalendar && (
                  <Badge
                    variant="outline"
                    className="text-xs"
                    style={{ borderColor: "#4285f4", color: "#4285f4" }}
                  >
                    Google Calendar
                  </Badge>
                )}
              </DialogTitle>
              {project && (
                <DialogDescription className="mt-1 flex items-center gap-1.5">
                  <FolderOpen className="h-3.5 w-3.5" />
                  {project.name}
                </DialogDescription>
              )}
            </div>
            {event?.status && (
              <StatusBadge
                status={statusChip.key}
                label={statusChip.label}
                paint={statusChip.paint}
                tone={statusChip.tone}
                data-testid="status-badge"
              />
            )}
          </div>
        </DialogHeader>

        <div className="space-y-4">
          {displayStartDate && (
            <div className="flex items-start gap-3">
              <Calendar className="h-4 w-4 text-muted-foreground mt-1" />
              <div className="flex-1">
                <p className="font-medium">{format(new Date(displayStartDate), "EEE d MMM yyyy")}</p>
                {(displayStartTime || displayEndTime) && (
                  <p className="text-sm text-muted-foreground flex items-center gap-1 mt-0.5">
                    <Clock className="h-3 w-3" />
                    {displayStartTime}
                    {displayEndTime && ` – ${displayEndTime}`}
                  </p>
                )}
              </div>
            </div>
          )}

          {isGoogleCalendar && event?.location && (
            <div className="flex items-start gap-3">
              <MapPin className="h-4 w-4 text-muted-foreground mt-1" />
              <p className="text-sm">{event.location}</p>
            </div>
          )}

          {displayDescription && (
            <div className="flex items-start gap-3">
              <FileText className="h-4 w-4 text-muted-foreground mt-1" />
              <p className="text-sm text-muted-foreground whitespace-pre-wrap line-clamp-6 flex-1">
                {displayDescription}
              </p>
            </div>
          )}

          {isSchedule && bookings.length > 0 && (
            <>
              <Separator />
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase">
                  <Clock className="h-3.5 w-3.5" />
                  Booked time
                </div>
                <div className="space-y-1.5" data-testid="schedule-item-bookings">
                  {bookings.map((booking: any) => (
                    <div
                      key={booking.id}
                      className="flex items-center justify-between gap-2 text-sm bg-muted/40 rounded px-2 py-1.5"
                    >
                      <span className="truncate">
                        {(booking.assigneeNames || []).join(", ") || booking.title}
                      </span>
                      <span className="text-xs text-muted-foreground flex-shrink-0">
                        {booking.startTime && booking.endTime
                          ? `${booking.startTime}–${booking.endTime}`
                          : "no time set"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {isGoogleCalendar && (
            <div className="bg-muted/50 p-3 rounded-md flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-muted-foreground mt-0.5 flex-shrink-0" />
              <p className="text-xs text-muted-foreground">
                This comes from your Google Calendar. Change it there.
              </p>
            </div>
          )}
        </div>

        {(isSchedule || isMeeting) && (
          <div className="flex justify-end gap-2 mt-2">
            {isSchedule && event?.id && (
              <Button
                variant="outline"
                onClick={() => bookTimeMutation.mutate()}
                disabled={bookTimeMutation.isPending}
                title={`Adds ${bookingStart}–${displayEndTime || addOneHour(bookingStart)} to your calendar, linked to this item`}
                data-testid="book-my-time"
              >
                <CalendarPlus className="h-4 w-4 mr-2" />
                {bookTimeMutation.isPending ? "Booking…" : "Book my time"}
              </Button>
            )}
            {displayProjectId && (
              <Button onClick={handleNavigate} data-testid="go-to-event">
                <ExternalLink className="h-4 w-4 mr-2" />
                {isSchedule ? "Go to Schedule" : "Go to Meetings"}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
