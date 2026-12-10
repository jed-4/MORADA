import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { 
  startOfDay, 
  endOfDay, 
  startOfWeek, 
  endOfWeek, 
  isWithinInterval,
  parseISO,
  isSameDay
} from "date-fns";
import { formatInTimezone } from "@/hooks/useTimezone";

export interface CalendarItem {
  id: string;
  title: string;
  startDate: Date;
  endDate: Date;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  type: "task" | "schedule" | "timesheet" | "google-calendar" | "reminder";
  projectId?: number;
  projectName?: string;
  projectColor?: string;
  status?: string;
  priority?: string;
  description?: string;
  location?: string;
}

interface UsePersonalCalendarEventsOptions {
  userId?: string;
  date?: Date;
  range?: "day" | "week";
  includeTasks?: boolean;
  includeSchedule?: boolean;
  includeTimesheets?: boolean;
  includeGoogleCalendar?: boolean;
  includeReminders?: boolean;
  weekStartDay?: 0 | 1;
  timezone?: string;
}

export function usePersonalCalendarEvents({
  userId,
  date = new Date(),
  range = "day",
  includeTasks = true,
  includeSchedule = true,
  includeTimesheets = true,
  includeGoogleCalendar = true,
  includeReminders = true,
  weekStartDay = 1,
  timezone = "Australia/Sydney",
}: UsePersonalCalendarEventsOptions) {
  const rangeStart = range === "day" ? startOfDay(date) : startOfWeek(date, { weekStartsOn: weekStartDay });
  const rangeEnd = range === "day" ? endOfDay(date) : endOfWeek(date, { weekStartsOn: weekStartDay });

  const REFETCH_INTERVAL = 5 * 60 * 1000; // Refresh every 5 minutes

  const { data: tasks = [], isLoading: tasksLoading } = useQuery<any[]>({
    queryKey: ["/api/tasks", { assigneeId: userId, dated: true }],
    queryFn: async () => {
      if (!userId) return [];
      // Filtered server-side rather than fetching every company task and
      // narrowing here. Both storage implementations match the legacy single
      // `assigneeId` *or* the `assigneeIds` array, so multi-assignee tasks are
      // included. (The original code filtered on `assignedTo`, which is not a
      // column, so those tasks never reached the calendar at all.)
      const tasks = await apiRequest(
        `/api/tasks?assigneeId=${encodeURIComponent(userId)}`,
        "GET"
      );
      return Array.isArray(tasks) ? tasks.filter((task: any) => task.dueDate) : [];
    },
    enabled: !!userId && includeTasks,
    refetchInterval: REFETCH_INTERVAL,
  });

  const { data: scheduleItems = [], isLoading: scheduleLoading } = useQuery<any[]>({
    // Not user-scoped: this route returns every schedule item the caller can access,
    // so the cache entry is shared rather than keyed per user.
    queryKey: ["/api/schedule-items/all"],
    queryFn: async () => {
      try {
        const allSchedule = await apiRequest("/api/schedule-items/all", "GET");
        return Array.isArray(allSchedule) ? allSchedule : [];
      } catch {
        return [];
      }
    },
    enabled: !!userId && includeSchedule,
    refetchInterval: REFETCH_INTERVAL,
  });

  const { data: timesheets = [], isLoading: timesheetsLoading } = useQuery<any[]>({
    queryKey: ["/api/timesheets", { userId }],
    queryFn: async () => {
      if (!userId) return [];
      const response = await fetch(`/api/timesheets?userId=${userId}`, { credentials: 'include' });
      if (!response.ok) return [];
      return response.json();
    },
    enabled: !!userId && includeTimesheets,
    refetchInterval: REFETCH_INTERVAL,
  });

  const { data: googleCalendarStatus } = useQuery<{ connected: boolean }>({
    queryKey: ["/api/google-calendar/status"],
    queryFn: async () => {
      try {
        return await apiRequest("/api/google-calendar/status", "GET");
      } catch {
        return { connected: false };
      }
    },
    enabled: includeGoogleCalendar,
    refetchInterval: 15 * 60 * 1000,
  });

  // Fetch Google Calendar events directly (like UserCalendarDialog does)
  // The API will return empty array if not connected
  const { data: googleEvents = [], isLoading: googleLoading } = useQuery<any[]>({
    queryKey: ["/api/google-calendar/events"],
    queryFn: async () => {
      try {
        const response = await fetch("/api/google-calendar/events", { credentials: 'include' });
        if (!response.ok) return [];
        return response.json() || [];
      } catch {
        return [];
      }
    },
    enabled: includeGoogleCalendar,
    retry: false,
  });

  // /api/reminders is session-scoped server-side, so no userId in the URL.
  // (The old /api/users/:id/reminders route doesn't exist — it fell through to
  // the SPA catch-all and returned HTML, so reminders never loaded at all.)
  // Sharing the key with PersonalRemindersWidget means dismissing there
  // refreshes the calendar for free.
  const { data: reminders = [], isLoading: remindersLoading } = useQuery<any[]>({
    queryKey: ["/api/reminders"],
    enabled: !!userId && includeReminders,
    refetchInterval: REFETCH_INTERVAL,
  });

  const { data: projects = [] } = useQuery<any[]>({
    queryKey: ["/api/projects"],
  });

  const events = useMemo(() => {
    const items: CalendarItem[] = [];

    if (includeTasks) {
      tasks.forEach((task: any) => {
        if (!task.dueDate) return;
        const dueDate = new Date(task.dueDate);
        if (!isWithinInterval(dueDate, { start: rangeStart, end: rangeEnd })) return;
        
        const project = projects.find((p: any) => p.id === task.projectId);
        const hasTime = task.startTime && task.endTime;
        
        items.push({
          id: `task-${task.id}`,
          title: task.title,
          startDate: dueDate,
          endDate: dueDate,
          startTime: task.startTime || null,
          endTime: task.endTime || null,
          allDay: !hasTime,
          type: "task",
          projectId: task.projectId,
          projectName: project?.name,
          projectColor: project?.color,
          status: task.status,
          priority: task.priority,
          description: task.content,
        });
      });
    }

    if (includeSchedule) {
      scheduleItems.forEach((item: any) => {
        const itemStartDate = item.startDate ? new Date(item.startDate) : null;
        if (!itemStartDate) return;
        if (!isWithinInterval(itemStartDate, { start: rangeStart, end: rangeEnd })) return;

        const hasTime = item.startTime && item.endTime;

        items.push({
          id: `schedule-${item.id}`,
          title: item.name || item.title || "Schedule Item",
          startDate: itemStartDate,
          endDate: item.endDate ? new Date(item.endDate) : itemStartDate,
          startTime: item.startTime || null,
          endTime: item.endTime || null,
          allDay: !hasTime,
          type: "schedule",
          description: item.description,
        });
      });
    }

    if (includeTimesheets) {
      timesheets.forEach((ts: any) => {
        if (!ts.date) return;
        const tsDate = new Date(ts.date);
        if (!isWithinInterval(tsDate, { start: rangeStart, end: rangeEnd })) return;

        const project = projects.find((p: any) => p.id === ts.projectId);

        items.push({
          id: `timesheet-${ts.id}`,
          title: `${ts.hours || 0}h logged${project ? ` - ${project.name}` : ''}`,
          startDate: tsDate,
          endDate: tsDate,
          startTime: ts.startTime || null,
          endTime: ts.endTime || null,
          allDay: !ts.startTime,
          type: "timesheet",
          projectId: ts.projectId,
          projectName: project?.name,
          projectColor: project?.color,
        });
      });
    }

    if (includeGoogleCalendar && googleEvents.length > 0) {
      googleEvents.forEach((event: any) => {
        // Handle different event formats - API might return pre-formatted events
        const startStr = event.start?.dateTime || event.start?.date || event.startDate;
        const endStr = event.end?.dateTime || event.end?.date || event.endDate;
        if (!startStr) return;

        const eventStart = new Date(startStr);
        if (!isWithinInterval(eventStart, { start: rangeStart, end: rangeEnd })) return;

        const isAllDay = event.allDay || (!event.start?.dateTime && !event.startTime);

        items.push({
          id: `google-${event.id}`,
          title: event.summary || event.title || "Untitled Event",
          startDate: eventStart,
          endDate: endStr ? new Date(endStr) : eventStart,
          startTime: event.startTime || (isAllDay ? null : formatInTimezone(eventStart, timezone, { hour: '2-digit', minute: '2-digit', hour12: false })),
          endTime: event.endTime || (isAllDay || !endStr ? null : formatInTimezone(new Date(endStr), timezone, { hour: '2-digit', minute: '2-digit', hour12: false })),
          allDay: isAllDay,
          type: "google-calendar",
          description: event.description,
          location: event.location,
        });
      });
    }

    if (includeReminders) {
      reminders.forEach((reminder: any) => {
        // Schema fields are dueAt/description (the old code read triggerAt/content)
        if (!reminder.dueAt) return;
        const triggerDate = new Date(reminder.dueAt);
        if (!isWithinInterval(triggerDate, { start: rangeStart, end: rangeEnd })) return;

        items.push({
          id: `reminder-${reminder.id}`,
          title: reminder.title,
          startDate: triggerDate,
          endDate: triggerDate,
          startTime: formatInTimezone(triggerDate, timezone, { hour: '2-digit', minute: '2-digit', hour12: false }),
          endTime: null,
          allDay: false,
          type: "reminder",
          description: reminder.description,
        });
      });
    }

    return items.sort((a, b) => {
      if (a.allDay && !b.allDay) return -1;
      if (!a.allDay && b.allDay) return 1;
      return a.startDate.getTime() - b.startDate.getTime();
    });
  }, [tasks, scheduleItems, timesheets, googleEvents, reminders, projects, rangeStart, rangeEnd, includeTasks, includeSchedule, includeTimesheets, includeGoogleCalendar, includeReminders, timezone]);

  const isLoading = tasksLoading || scheduleLoading || timesheetsLoading || googleLoading || remindersLoading;

  const allDayEvents = events.filter(e => e.allDay);
  const timedEvents = events.filter(e => !e.allDay);

  return {
    events,
    allDayEvents,
    timedEvents,
    isLoading,
    rangeStart,
    rangeEnd,
    isGoogleConnected: googleCalendarStatus?.connected ?? false,
  };
}
