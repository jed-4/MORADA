import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from "react";
import { TEMPLATE_ANCHOR_DAY, isWorkingDay as isTemplateWorkingDay, templateDayNumber } from "@shared/scheduleTemplateDates";
import { format, differenceInCalendarDays, startOfMonth, endOfMonth } from "date-fns";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useParams, useLocation } from "wouter";
import { useProject } from "@/contexts/ProjectContext";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { usePageTitle } from "@/hooks/usePageTitle";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { usePermission } from "@/hooks/use-permission";
import { dateOrder, placeItem, type RowPlace } from "@shared/scheduleNesting";
import { SCHEDULE_INVOICES_KEY, withoutInvoiceItems } from "@shared/scheduleVisibility";
import { addWorkingDays as addDaysOfWork, baselineVariances, criticalPath, dayNumber, dayString, makeCalendar, planDrag, snapDay, workingLength, type DragKind, type MoveContext } from "@shared/scheduleEngine";
import { fetchProjectSchedule, projectScheduleKey } from "@/lib/scheduleWarmup";
import { ScheduleViewProvider, matchesAssigneeFilter, matchesStatusFilter, BUSINESS_ASSIGNEE_PREFIX } from "@/contexts/ScheduleViewContext";
import { type Schedule as ScheduleType, type NonWorkingDay, type ScheduleBaseline, type ScheduleBaselineItem, type ScheduleItem, type Contact, type CompanySettings } from "@shared/schema";
import { DatePicker } from "@/components/DatePicker";
import { BaselineManager, baselinesKey } from "@/components/schedule/BaselineManager";
import { ScheduleCalendar } from "@/components/schedule/ScheduleCalendar";
import { ScheduleItemDrawer, Section, type FormErrors, type ItemDependency, type ScheduleItemForm } from "@/components/schedule/ScheduleItemDrawer";
import { linkRecord, type PendingLink } from "@/components/schedule/ScheduleLinks";
import { ScheduleSkeleton } from "@/components/schedule/ScheduleSkeleton";
import { ScheduleToolbar } from "@/components/schedule/ScheduleToolbar";
import { clearedStatus, isBlankStatus, isCompleteStatus, isItemDone, statusChange, type CalendarScale, type ScheduleStatusOption, type ScheduleView, type ScheduleZoom } from "@/lib/scheduleLook";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { ScheduleColorPicker } from "@/components/schedule/ScheduleColorPicker";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/ui/numeric-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Plus, GanttChart, Download, Upload, Settings, ChevronDown, ChevronUp, ChevronsDownUp, ChevronsUpDown,
  Trash2, X, Bookmark, Globe, HardHat, Check, CheckSquare, Flag, Loader2, ArrowUpDown, CalendarDays, Pencil, RefreshCw, Search,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { MoradaScheduleList } from "@/components/schedule/MoradaScheduleList";
import { ScheduleActivityFeedPopover } from "@/components/ScheduleActivityFeedPopover";
import Gantt from "./Gantt";
import { ImportScheduleDialog } from "@/components/schedule/ImportScheduleDialog";
import { useScheduleItemStatusOptions } from "@/hooks/useScheduleItemStatusOptions";
import { useWeekStartDay } from "@/hooks/useWeekStartDay";
import { Switch } from "@/components/ui/switch";

interface ScheduleParams {
  projectId: string;
}

// ---------------------------------------------------------------------------
// Schedule history guard (module-scoped)
//
// The Schedule page needs to intercept SPA navigations (programmatic and
// link-click) while the schedule is unlocked, so it can prompt the user
// to lock-and-leave. Previously this was implemented by replacing
// `history.pushState` / `history.replaceState` inside a useEffect and
// restoring them on cleanup. If the cleanup ever failed to run (error
// boundary, hot-reload, fast unmount/remount race) the patched functions
// would leak forever and silently swallow wouter route changes — that's
// the cause of the "back button changes URL but page stays stale" bug.
//
// The fix: patch pushState/replaceState exactly once at module scope and
// look up the active guard via a mutable variable. With no active guard
// the patch is a transparent passthrough, so even a leaked install can't
// break navigation app-wide.
// ---------------------------------------------------------------------------
type ScheduleHistoryGuard = {
  isActive: () => boolean;
  isAllowedUrl: (urlStr: string) => boolean;
  onBlocked: (urlStr: string) => void;
};

let activeScheduleGuard: ScheduleHistoryGuard | null = null;
let scheduleHistoryPatched = false;

function patchHistoryOnce() {
  if (scheduleHistoryPatched || typeof window === "undefined") return;
  scheduleHistoryPatched = true;
  const origPushState = window.history.pushState.bind(window.history);
  const origReplaceState = window.history.replaceState.bind(window.history);
  const wrap = (orig: typeof window.history.pushState) =>
    function (this: History, data: any, unused: string, url?: string | URL | null) {
      const guard = activeScheduleGuard;
      if (guard && url && guard.isActive()) {
        const urlStr = typeof url === "string" ? url : url.toString();
        if (!guard.isAllowedUrl(urlStr)) {
          guard.onBlocked(urlStr);
          return;
        }
      }
      return orig.call(this, data, unused, url);
    };
  window.history.pushState = wrap(origPushState) as typeof window.history.pushState;
  window.history.replaceState = wrap(origReplaceState) as typeof window.history.replaceState;
}

function installScheduleHistoryGuard(guard: ScheduleHistoryGuard): () => void {
  patchHistoryOnce();
  activeScheduleGuard = guard;
  return () => {
    if (activeScheduleGuard === guard) {
      activeScheduleGuard = null;
    }
  };
}

interface ComparePrefs { baselineId?: string | null; critical?: boolean }
const NO_DAYS: NonWorkingDay[] = [];
const ymd = (v: unknown) => (v ? new Date(v as string).toISOString().split("T")[0] : "");

/** An item as the drawer's form holds it. Also what "has anything changed?" compares with. */
const formFromItem = (item: Partial<ScheduleItem>): ScheduleItemForm => ({
  name: item.name || "",
  description: item.description || "",
  notes: item.notes || "",
  type: item.type || "task",
  status: item.status || "not_started",
  priority: item.priority || "medium",
  startDate: ymd(item.startDate),
  endDate: ymd(item.endDate),
  assignedToId: item.assignedToId || "",
  parentItemId: item.parentItemId || "",
  progressPercent: item.progressPercent || 0,
  useWorkingDaysOverride: item.useWorkingDaysOverride ?? null,
  color: item.color || "",
  clientVisible: item.clientVisible ?? true,
});

/**
 * The project schedule — and, with `templateId`, a schedule template.
 *
 * A template owns a real schedule (server/services/scheduleTemplates.ts), so
 * it runs through this same page: same views, dialog, dependencies, cascade
 * and editing session. Template mode only swaps where the schedule comes from,
 * shows dates as working-day numbers, and hides what belongs to one job
 * (online/clients, baselines, holidays, Today, linked checklists and tasks,
 * Business Schedule markers, loading or saving templates).
 */
export default function Schedule({ templateId, templateName, templateLead, templateActions, templateMenu }: {
  templateId?: string;
  templateName?: string;
  /** Where a job has its schedule tabs. */
  templateLead?: ReactNode;
  /** A template's own buttons, in the one toolbar. */
  templateActions?: ReactNode;
  /** And its own ⋯ items. */
  templateMenu?: ReactNode;
} = {}) {
  const isTemplate = !!templateId;
  const { currentProject } = useProject();
  const { user } = useAuth();
  const { toast } = useToast();
  const pageTitle = usePageTitle({ pageName: "Schedule" });
  const weekStartDay = useWeekStartDay();

  const params = useParams<ScheduleParams>();
  const projectId = isTemplate ? undefined : (params.projectId || currentProject?.id);

  const [scheduleCategory, setScheduleCategory] = useState<"construction" | "preconstruction">("construction");
  // A phone opens on the list; the timeline is a tap away.
  const [activeView, setActiveView] = useState<ScheduleView>(() => (window.innerWidth < 768 ? "list" : "gantt"));
  const [zoom, setZoom] = useState<ScheduleZoom>("week");
  const [calendarScale, setCalendarScale] = useState<CalendarScale>("month");
  const [calendarTodayKey, setCalendarTodayKey] = useState(0);
  // A template's calendar opens on its Day 1, not today.
  const calendarOpensOn = useMemo(() => (templateId ? new Date(`${TEMPLATE_ANCHOR_DAY}T00:00:00`) : new Date()), [templateId]);
  const [showItemDialog, setShowItemDialog] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [showOfflineConfirm, setShowOfflineConfirm] = useState(false);
  // Generic confirmation dialog (replaces native confirm() calls).
  const [confirmAction, setConfirmAction] = useState<{ title: string; description?: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);
  const [editingItem, setEditingItem] = useState<ScheduleItem | null>(null);
  // See the "Load editing item into form" effect: in-dialog updates to the
  // open item must not reset the form.
  const inDialogPatchRef = useRef(false);
  const hydratedIdRef = useRef<string | null>(null);
  const patchEditingItem = (next: ScheduleItem) => {
    // Adding a predecessor can move the item server-side. Take the saved
    // dates when the server changed them — otherwise Save would send the old
    // ones back — but leave every other field the user typed alone.
    const prev = editingItem as any;
    const day = (v: any) => (v ? new Date(v).toISOString().split('T')[0] : "");
    const n = next as any;
    if (prev && n && (day(n.startDate) !== day(prev.startDate) || day(n.endDate) !== day(prev.endDate))) {
      setFormData((f) => ({ ...f, startDate: day(n.startDate), endDate: day(n.endDate) }));
      if (n.startDate && n.endDate) {
        setDurationInput(countWorkingDays(new Date(n.startDate), new Date(n.endDate)).toString());
      }
    }
    inDialogPatchRef.current = true;
    setEditingItem(next);
  };
  const [pendingAutoLink, setPendingAutoLink] = useState<{ successorId?: string; predecessorId?: string; insertAfterItemId?: string; lag?: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [newItemDependencies, setNewItemDependencies] = useState<any[]>([]);
  const [pendingLinks, setPendingLinks] = useState<PendingLink[]>([]);
  const [collapseAll, setCollapseAll] = useState({ collapsed: false, key: 0 });
  const [selectMode, setSelectMode] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [newDay, setNewDay] = useState<{ name: string; date: string } | null>(null);

  const [showSaveTemplateDialog, setShowSaveTemplateDialog] = useState(false);
  const [showLoadTemplateDialog, setShowLoadTemplateDialog] = useState(false);
  const [loadTemplateStartDate, setLoadTemplateStartDate] = useState<string>("");
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [showWorkingDaysDialog, setShowWorkingDaysDialog] = useState(false);
  const [templateFormData, setTemplateFormData] = useState({
    name: "",
    description: "",
    category: "",
  });
  const [formData, setFormData] = useState<ScheduleItemForm>(() => formFromItem({}));
  // What's on screen right now, for a save that finishes after more was typed.
  const formRef = useRef(formData);
  formRef.current = formData;
  const editingIdRef = useRef<string | null>(null);
  editingIdRef.current = editingItem?.id ?? null;
  const [taskLinkOffsetsLocal, setTaskLinkOffsetsLocal] = useState<Array<{taskId: string; offsetDays: number; offsetFrom: "start" | "end"}>>([]);
  const [durationInput, setDurationInput] = useState<string>("1");
  const [filters, setFilters] = useState({
    status: "all",
    assignee: "all",
    type: "all",
    dateRange: "all",
  });
  
  const [newStepName, setNewStepName] = useState("");
  const [showBaselineDialog, setShowBaselineDialog] = useState(false);
  /** The item last clicked. A click picks it out; a double-click opens it. */
  const [pickedId, setPickedId] = useState<string | null>(null);
  /** Save was pressed with something missing: say what, beside each field, until it's filled in. */
  const [showMissing, setShowMissing] = useState(false);

  // Fetch all schedules for project to detect preconstruction
  const { data: allProjectSchedules = [] } = useQuery<ScheduleType[]>({
    queryKey: ["/api/projects", projectId, "schedules"],
    enabled: !!projectId,
  });
  const hasPreconstruction = allProjectSchedules.some(s => (s as any).scheduleCategory === "preconstruction");

  // Fetch schedule for project (filtered by category), or the template's own
  const { data: schedule, isLoading: scheduleLoading } = useQuery<ScheduleType>({
    queryKey: isTemplate ? ["/api/schedule-templates", templateId, "schedule"] : projectScheduleKey(projectId, scheduleCategory),
    queryFn: async (): Promise<any> => {
      if (!isTemplate) return fetchProjectSchedule(projectId!, scheduleCategory);
      const res = await fetch(`/api/schedule-templates/${templateId}/schedule`, { credentials: "include" });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to fetch schedule");
      return res.json();
    },
    enabled: !!projectId || isTemplate,
  });

  // The schedule row itself (status, lock, working week) after a change to it.
  const invalidateScheduleRow = useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: isTemplate ? ["/api/schedule-templates", templateId, "schedule"] : ["/api/projects", projectId, "schedule"],
    });
  }, [isTemplate, templateId, projectId]);

  // Working week for "Day N" labels on a template.
  const templateCalendar = useMemo(
    () => ({ includeSaturday: schedule?.includeSaturday, includeSunday: schedule?.includeSunday }),
    [schedule?.includeSaturday, schedule?.includeSunday],
  );

  // Calendar view on a template: working-day numbers in place of dates.
  const templateDayOf = useCallback((d: Date): number | null => {
    const key = format(d, "yyyy-MM-dd");
    if (key < TEMPLATE_ANCHOR_DAY || !isTemplateWorkingDay(key, templateCalendar)) return null;
    return templateDayNumber(key, templateCalendar);
  }, [templateCalendar]);
  const templateWeekOf = (d: Date) =>
    Math.floor(differenceInCalendarDays(d, new Date(`${TEMPLATE_ANCHOR_DAY}T00:00:00`)) / 7) + 1;
  const templateCalendarTitle = (d: Date, scale: CalendarScale) => {
    if (scale === "week") return `Week ${Math.max(1, templateWeekOf(d))}`;
    const first = Math.max(1, templateWeekOf(startOfMonth(d)));
    return `Weeks ${first}–${Math.max(first, templateWeekOf(endOfMonth(d)))}`;
  };

  const invalidateScheduleItems = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/schedule-items`] });
    if (schedule?.id) {
      queryClient.invalidateQueries({ queryKey: [`/api/schedules/${schedule.id}/items`] });
      // Invalidate the schedule activity feed and unread count
      queryClient.invalidateQueries({ queryKey: ["/api/schedules", schedule.id, "activity-feed"] });
    }
  }, [projectId, schedule?.id]);

  const isUnlocked = schedule?.status !== "locked" && !!schedule;
  const [showLeaveGuardDialog, setShowLeaveGuardDialog] = useState(false);
  const pendingNavigationRef = useRef<string | null>(null);
  // Sentinel used by pendingNavigationRef when the user triggered a browser Back
  // (there is no URL to navigate to — we step back through history instead).
  const BACK_NAV = "__browser_back__";
  // When true, the very next popstate is one WE triggered programmatically (after
  // the user chose Save/Discard for a Back press) and must be allowed through.
  const bypassGuardRef = useRef(false);
  // When true, the next popstate is the forward step we made to cancel a Back
  // press (history.go(1)); we ignore it so the cancel doesn't re-open the dialog.
  const cancelingBackRef = useRef(false);
  const [, navigate] = useLocation();

  const scheduleRef = useRef(schedule);
  const isUnlockedRef = useRef(isUnlocked);
  const scrollToTodayRef = useRef<(() => void) | null>(null);
  useEffect(() => { scheduleRef.current = schedule; }, [schedule]);
  useEffect(() => { isUnlockedRef.current = isUnlocked; }, [isUnlocked]);

  const leaveTo = useCallback((targetUrl: string) => {
    if (targetUrl === BACK_NAV) {
      // The user chose Save/Discard for a Back press. Allow the next popstate
      // through and actually go back one entry to the page they came from.
      bypassGuardRef.current = true;
      window.history.back();
    } else {
      navigate(targetUrl);
    }
  }, [navigate]);

  const finishEditAndNavigate = useCallback(async (targetUrl: string, mode: "commit" | "discard") => {
    if (schedule && isUnlocked) {
      try {
        const res = await fetch(`/api/schedules/${schedule.id}/edit-${mode}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
        });
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        isUnlockedRef.current = false;
        invalidateScheduleRow();
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "schedules"] });
        invalidateScheduleItems();
        leaveTo(targetUrl);
      } catch (e) {
        // Keep the user on the page so they don't lose work when Save/Discard fails.
        toast({
          title: mode === "commit" ? "Failed to save schedule" : "Failed to discard changes",
          description: "You're still on the schedule — please try again.",
          variant: "destructive",
        });
      }
    } else {
      isUnlockedRef.current = false;
      leaveTo(targetUrl);
    }
  }, [schedule, isUnlocked, projectId, navigate, toast, invalidateScheduleItems, leaveTo]);

  useEffect(() => {
    if (!isUnlocked) return;

    const clickHandler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") || "";
      if (href.startsWith("#") || href === "") return;
      const isScheduleLink = href.includes("/schedule") && href.includes(projectId || templateId || "");
      if (isScheduleLink) return;
      e.preventDefault();
      e.stopPropagation();
      pendingNavigationRef.current = href;
      setShowLeaveGuardDialog(true);
    };

    const handlePopState = () => {
      // The forward step we made to cancel a Back press — ignore it.
      if (cancelingBackRef.current) {
        cancelingBackRef.current = false;
        return;
      }
      // A back navigation we triggered ourselves after the user chose Save/Discard.
      if (bypassGuardRef.current) {
        bypassGuardRef.current = false;
        return;
      }
      if (isUnlockedRef.current && scheduleRef.current) {
        // Cancel the back navigation by stepping forward to this page again, then
        // prompt the user to Save or Discard. Never commit silently. This adds no
        // history entries, so normal Back behaviour is unaffected once editing ends.
        cancelingBackRef.current = true;
        window.history.go(1);
        pendingNavigationRef.current = BACK_NAV;
        setShowLeaveGuardDialog(true);
      }
    };

    // Install the history guard via a module-shared installer (see bottom of
    // file). It patches pushState/replaceState exactly once and consults a
    // mutable guard object instead of replacing the originals on every mount.
    // This means even if the cleanup below is skipped (error boundary, hot
    // reload, unmount race) the guard simply turns into a passthrough — wouter
    // never loses notifications about route changes.
    const guard: ScheduleHistoryGuard = {
      isActive: () => isUnlockedRef.current,
      onBlocked: (urlStr) => {
        pendingNavigationRef.current = urlStr;
        setShowLeaveGuardDialog(true);
      },
      isAllowedUrl: (urlStr) => urlStr.includes("/schedule") && urlStr.includes(projectId || templateId || ""),
    };
    const releaseGuard = installScheduleHistoryGuard(guard);

    document.addEventListener("click", clickHandler, true);
    window.addEventListener("popstate", handlePopState);
    return () => {
      document.removeEventListener("click", clickHandler, true);
      window.removeEventListener("popstate", handlePopState);
      releaseGuard();
    };
  }, [isUnlocked, projectId]);

  useEffect(() => {
    // Refresh / tab-close can only use the browser's native "leave site?" prompt;
    // a custom Save/Discard dialog isn't possible here. We warn the user and do
    // NOT commit or discard silently — their edits stay pending (snapshot intact),
    // so nothing is lost and they can Save or Discard next time they open it.
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isUnlockedRef.current && scheduleRef.current) {
        e.preventDefault();
        e.returnValue = "You're still editing this schedule. Your changes are kept as unsaved edits until you Save or Discard.";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, []);

  // Fetch schedule items - when we have a schedule, fetch by scheduleId for category-specific items
  const { data: scheduleItems = [], isLoading: itemsLoading } = useQuery<ScheduleItem[]>({
    queryKey: schedule?.id ? [`/api/schedules/${schedule.id}/items`] : [`/api/projects/${projectId}/schedule-items`],
    enabled: !!schedule?.id,
    placeholderData: (prev) => prev,
  });


  // Claims on the schedule: only for a role that has invoices (the server
  // leaves them out otherwise), and only while this person wants to see them.
  const canSeeInvoices = usePermission(SCHEDULE_INVOICES_KEY, "view");
  const invoicePrefKey = ["/api/user-view-preferences", "schedule-invoices"];
  const { data: invoicePref } = useQuery<{ preferences?: { hidden?: boolean } } | null>({ queryKey: invoicePrefKey, enabled: canSeeInvoices });
  const showInvoices = canSeeInvoices && !invoicePref?.preferences?.hidden;
  const saveInvoicePref = useMutation({
    mutationFn: (hidden: boolean) => apiRequest("/api/user-view-preferences", "POST", { viewKey: "schedule-invoices", preferences: { hidden } }),
    onError: () => toast({ title: "That choice wasn't saved", description: "It'll be back as it was next time.", variant: "destructive" }),
  });
  const setShowInvoices = (show: boolean) => {
    queryClient.setQueryData(invoicePrefKey, { preferences: { hidden: !show } });
    if (!show) setFilters((f) => (f.type === "invoice" ? { ...f, type: "all" } : f));
    saveInvoicePref.mutate(!show);
  };
  /** The schedule as this person is looking at it, before search and filters. */
  const shownItems = useMemo(() => (showInvoices ? scheduleItems : withoutInvoiceItems(scheduleItems)), [scheduleItems, showInvoices]);

  // Fetch note counts for all schedule items
  const { data: noteCounts = {} } = useQuery<Record<string, number>>({
    queryKey: ['/api/activity-notes/batch-counts', projectId],
    queryFn: async () => {
      const scheduleItemIds = scheduleItems.map(item => item.id);
      if (scheduleItemIds.length === 0) return {};
      
      const response = await apiRequest('/api/activity-notes/batch-counts', 'POST', {
        scheduleItemIds
      });
      return response;
    },
    enabled: scheduleItems.length > 0,
  });

  // Fetch contacts for assignee selection
  const { data: contacts = [] } = useQuery<Contact[]>({
    queryKey: ["/api/contacts"],
  });

  // Fetch steps for editing item
  const { data: itemSteps = [], refetch: refetchSteps } = useQuery({
    queryKey: [`/api/schedule-items/${editingItem?.id}/steps`],
    enabled: !!editingItem?.id,
  });

  const { data: availableChecklists = [] } = useQuery({
    queryKey: [`/api/checklist-instances?projectId=${projectId}`],
    enabled: !!projectId && !!editingItem,
  });

  const { data: availableTasks = [] } = useQuery({
    queryKey: [`/api/tasks`, { projectId }],
    queryFn: async () => {
      const res = await fetch(`/api/tasks?projectId=${projectId}`, { credentials: "include" });
      if (!res.ok) return [];
      const all = await res.json() as any[];
      return all.filter((t: any) => t.status !== "done" && t.status !== "completed");
    },
    enabled: !!projectId && !!editingItem,
  });

  // Fetch schedule item status options from Field Settings using hook
  const { statusOptions: rawStatusOptions } = useScheduleItemStatusOptions();
  
  // Transform status options to match MoradaScheduleList interface
  const statusOptions = useMemo(() => {
    return rawStatusOptions.map((opt: any) => ({
      id: opt.id || opt.key,
      value: opt.key || opt.value,
      label: opt.name || opt.label,
      color: opt.color,
      isCompleted: opt.isCompleted,
    }));
  }, [rawStatusOptions]);

  const statuses = useMemo<ScheduleStatusOption[]>(
    () => statusOptions.map((o: any) => ({ key: o.value, name: o.label, color: o.color, isCompleted: o.isCompleted })),
    [statusOptions],
  );
  /** What there is to choose from: the ones that say something, then one that says nothing. */
  const statusChoices = useMemo(() => [
    ...statuses.filter((o) => !isBlankStatus(o.key, statuses)).map((o) => ({ value: o.key, label: o.name || o.key, color: o.color })),
    { value: clearedStatus(statuses), label: "No status", color: null },
  ], [statuses]);

  // Create schedule if it doesn't exist
  const createScheduleMutation = useMutation({
    mutationFn: async () => {
      if (!projectId) throw new Error("No project selected");
      const response = await fetch("/api/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          projectId,
          name: "Project Schedule",
          status: "online",
        }),
      });
      if (!response.ok) throw new Error("Failed to create schedule");
      return response.json() as Promise<ScheduleType>;
    },
    onSuccess: () => {
      invalidateScheduleRow();
      toast({
        title: "Schedule created",
        description: "Your project schedule has been created.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to create schedule",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Update schedule lock status (does not affect online/offline visibility)
  const updateStatusMutation = useMutation({
    mutationFn: async (status: "offline" | "online" | "locked") => {
      if (!schedule) throw new Error("No schedule found");
      const response = await fetch(`/api/schedules/${schedule.id}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status }),
      });
      if (!response.ok) throw new Error("Failed to update status");
      return response.json() as Promise<ScheduleType>;
    },
    onSuccess: () => {
      invalidateScheduleRow();
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "schedules"] });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to update status",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Save / Discard editing model.
  // "Edit" snapshots the schedule and unlocks; "Save" commits live edits and
  // locks; "Discard" reverts every change back to the snapshot and locks.
  const editBeginMutation = useMutation({
    mutationFn: async () => {
      if (!schedule) throw new Error("No schedule found");
      return await apiRequest(`/api/schedules/${schedule.id}/edit-begin`, "POST");
    },
    onSuccess: () => {
      invalidateScheduleRow();
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "schedules"] });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to start editing", description: error.message, variant: "destructive" });
    },
  });

  const editCommitMutation = useMutation({
    mutationFn: async () => {
      if (!schedule) throw new Error("No schedule found");
      return await apiRequest(`/api/schedules/${schedule.id}/edit-commit`, "POST");
    },
    onSuccess: () => {
      invalidateScheduleRow();
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "schedules"] });
      toast({ title: "Schedule saved", description: "Your changes have been saved and the schedule is locked." });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to save schedule", description: error.message, variant: "destructive" });
    },
  });

  const editDiscardMutation = useMutation({
    mutationFn: async () => {
      if (!schedule) throw new Error("No schedule found");
      return await apiRequest(`/api/schedules/${schedule.id}/edit-discard`, "POST");
    },
    onSuccess: (result: { reverted?: boolean }) => {
      invalidateScheduleRow();
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "schedules"] });
      invalidateScheduleItems();
      toast(result?.reverted === false
        ? { title: "Schedule locked", description: "It hadn't been opened with Edit, so there was no earlier copy to go back to. Your changes are still there." }
        : { title: "Changes discarded", description: "The schedule has been reverted to how it was before editing." });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to discard changes", description: error.message, variant: "destructive" });
    },
  });

  // Toggle schedule online/offline (visibility — separate from lock state)
  const toggleOnlineMutation = useMutation({
    mutationFn: async (isOnline: boolean) => {
      if (!schedule) throw new Error("No schedule found");
      const response = await fetch(`/api/schedules/${schedule.id}/online`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isOnline }),
      });
      if (!response.ok) throw new Error("Failed to update online status");
      return response.json() as Promise<ScheduleType>;
    },
    onSuccess: (updated) => {
      invalidateScheduleRow();
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "schedules"] });
      toast({
        title: updated.isOnline ? "Schedule is Online" : "Schedule is Offline",
        description: updated.isOnline
          ? "External users with access can now see this schedule."
          : "Schedule is hidden from external users.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to update online status",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Sort schedule items by start date (re-assigns sortOrder values, preserving hierarchy)
  const sortByDateMutation = useMutation({
    mutationFn: async () => {
      if (!schedule) throw new Error("No schedule selected");

      // Always fetch fresh items directly — do not rely on the cached scheduleItems
      // closure variable, which may be empty or stale when the sort button is clicked.
      const itemsRes = await fetch(`/api/schedules/${schedule.id}/items`, { credentials: "include" });
      if (!itemsRes.ok) throw new Error("Failed to load schedule items");
      const items: ScheduleItem[] = await itemsRes.json();

      if (items.length === 0) throw new Error("No items to sort");

      const updates = dateOrder(items);
      if (!updates.length) return [];

      const response = await fetch("/api/schedule-items/batch-sort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ updates, scheduleId: schedule.id }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err?.error || `Server error ${response.status}`);
      }
      return response.json();
    },
    onSuccess: () => {
      invalidateScheduleItems();
      toast({ title: "Sorted by date", description: "Schedule items have been re-ordered by start date." });
    },
    onError: (error: Error) => {
      toast({ title: "Sort failed", description: error.message, variant: "destructive" });
    },
  });

  // Create schedule item
  const createItemMutation = useMutation({
    mutationFn: async (data: any) => {
      const response = await fetch("/api/schedule-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error("Failed to create item");
      return response.json() as Promise<ScheduleItem>;
    },
    onSuccess: async (newItem) => {
      invalidateScheduleItems();
      
      if (pendingAutoLink && newItem?.id) {
        try {
          if (pendingAutoLink.predecessorId) {
            await fetch(`/api/schedule-items/${newItem.id}/dependencies`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ predecessorId: pendingAutoLink.predecessorId, type: 'FS', lag: pendingAutoLink.lag ?? 0 }),
            });
          } else if (pendingAutoLink.successorId) {
            await fetch(`/api/schedule-items/${pendingAutoLink.successorId}/dependencies`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ predecessorId: String(newItem.id), type: 'FS' }),
            });
          }
          if (pendingAutoLink.insertAfterItemId) {
            await apiRequest(`/api/schedule-items/${newItem.id}/move`, "POST", { parentId: newItem.parentItemId ?? null, afterId: pendingAutoLink.insertAfterItemId });
          }
          invalidateScheduleItems();
        } catch (error) {
          console.error("Failed to auto-link dependency:", error);
        }
        setPendingAutoLink(null);
      }
      
      if (pendingLinks.length && newItem?.id) {
        const tied = await Promise.allSettled(pendingLinks.map((l) => linkRecord(l.kind, l.id, newItem.id, projectId)));
        if (tied.some((r) => r.status === "rejected")) {
          toast({ title: "Some records weren't linked", description: "Open the item to link them again.", variant: "destructive" });
        }
      }

      closeDrawer();
      toast({
        title: "Item created",
        description: "Schedule item has been added.",
      });
    },
    onError: (error: Error) => {
      setPendingAutoLink(null);
      toast({
        title: "Failed to create item",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Update schedule item
  const updateItemMutation = useMutation({
    onMutate: () => formRef.current,
    mutationFn: async (data: any) => {
      if (!editingItem) throw new Error("No item selected");
      const response = await fetch(`/api/schedule-items/${editingItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error("Failed to update item");
      return response.json() as Promise<ScheduleItem>;
    },
    onSuccess: async (updatedItem, _sent, sentForm) => {
      // Linked tasks are reflowed server-side on every schedule-item update (see
      // reflowLinkedTasks), so this path no longer PATCHes them itself — doing it
      // here only ever covered this one modal and missed every Gantt drag.
      if (taskLinkOffsetsLocal.length > 0) {
        queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/tasks`] });
      }

      // What follows it was moved by the server, from the same rules a drag uses.
      invalidateScheduleItems();
      // Anything typed while the save was on its way stays, as an unsaved change.
      if (sentForm && editingIdRef.current === updatedItem.id && JSON.stringify(sentForm) !== JSON.stringify(formRef.current)) {
        inDialogPatchRef.current = true;
      }
      setEditingItem((open: ScheduleItem | null) => (open?.id === updatedItem.id ? updatedItem : open));
      toast({ title: "Item saved" });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to update item",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const updateItemLinksMutation = useMutation({
    mutationFn: async (data: { id: string; checklistIds?: string[]; taskIds?: string[]; taskLinkOffsets?: Array<{taskId: string; offsetDays: number; offsetFrom: "start" | "end"}> }) => {
      const { id, ...body } = data;
      const response = await fetch(`/api/schedule-items/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error("Failed to update links");
      return response.json() as Promise<ScheduleItem>;
    },
    onSuccess: () => {
      invalidateScheduleItems();
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to update links",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const createLinkedTaskMutation = useMutation({
    mutationFn: async (scheduleItem: ScheduleItem) => {
      const taskPayload: Record<string, unknown> = {
        title: scheduleItem.name,
        taskContextType: "project",
        projectId: projectId,
        type: "task",
        content: "",
      };
      if (scheduleItem.startDate) taskPayload.startDate = scheduleItem.startDate;
      if (scheduleItem.endDate) taskPayload.dueDate = scheduleItem.endDate;

      const taskRes = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(taskPayload),
      });
      if (!taskRes.ok) {
        const err = await taskRes.json().catch(() => ({}));
        throw new Error((err as any).error || "Failed to create task");
      }
      const task = await taskRes.json();

      const newIds = [...((scheduleItem.taskIds as string[]) || []), task.id];
      const linkRes = await fetch(`/api/schedule-items/${scheduleItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ taskIds: newIds }),
      });
      if (!linkRes.ok) throw new Error("Task created but failed to link");
      return { task, updatedItem: await linkRes.json() as ScheduleItem };
    },
    onSuccess: ({ task, updatedItem }) => {
      patchEditingItem(updatedItem);
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/tasks`] });
      invalidateScheduleItems();
      toast({ title: "Task created", description: `"${task.title}" linked to this schedule item.` });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to create task", description: error.message, variant: "destructive" });
    },
  });

  /** Shows a change on every view at once, before the server has answered. */
  const showNow = (change: (items: ScheduleItem[]) => ScheduleItem[]) => {
    for (const key of [`/api/projects/${projectId}/schedule-items`, `/api/schedules/${schedule?.id}/items`]) {
      queryClient.cancelQueries({ queryKey: [key] });
      queryClient.setQueryData<ScheduleItem[]>([key], (old) => (Array.isArray(old) ? change(old) : old));
    }
  };
  // Several quick changes are one refetch, after the last: an earlier answer
  // would put the later ones back for a moment.
  const settleRows = () => {
    if (queryClient.isMutating({ mutationKey: ["schedule-row"] }) <= 1) invalidateScheduleItems();
  };

  // How an item is going: its status, or its tick. Both work on a locked
  // schedule, since they aren't changes to the plan.
  const itemStateMutation = useMutation({
    mutationKey: ["schedule-row"],
    mutationFn: ({ id, change }: { id: string; change: Partial<ScheduleItem> }) => apiRequest(`/api/schedule-items/${id}`, "PATCH", change),
    onError: (error: Error) => toast({ title: "Couldn't change the item", description: error.message, variant: "destructive" }),
    onSettled: settleRows,
  });
  const changeState = (id: string, change: Partial<ScheduleItem>) => {
    showNow((items) => items.map((i) => (i.id === id ? { ...i, ...change } : i)));
    itemStateMutation.mutate({ id, change });
  };
  const setItemStatus = (item: ScheduleItem, status: string) => changeState(item.id, statusChange(item, status, statuses));
  const doneChange = (item: Pick<ScheduleItem, "status">, done: boolean): Partial<ScheduleItem> => {
    const finished = statuses.find((o) => isCompleteStatus(o.key, statuses))?.key;
    const change: Partial<ScheduleItem> = { progressPercent: done ? 100 : 0 };
    // An item that says Complete and isn't ticked (or the reverse) would be two answers.
    if (done && finished) change.status = finished;
    if (!done && isCompleteStatus(item.status, statuses)) change.status = clearedStatus(statuses);
    return change;
  };
  const toggleItemDone = (item: ScheduleItem, done: boolean) => changeState(item.id, doneChange(item, done));

  // One at a time: each move is worked out from the order the last one left.
  const moveItemMutation = useMutation({
    mutationKey: ["schedule-row"],
    scope: { id: "schedule-row-move" },
    mutationFn: ({ id, place }: { id: string; place: RowPlace }) =>
      apiRequest(`/api/schedule-items/${id}/move`, "POST", { parentId: place.parentId, afterId: place.afterId, beforeId: place.beforeId }),
    onError: (error: Error) => toast({ title: "Couldn't move the item", description: error.message, variant: "destructive" }),
    onSettled: settleRows,
  });
  const moveItem = (id: string, place: RowPlace) => {
    let updates: ReturnType<typeof placeItem>;
    try {
      updates = placeItem(scheduleItems, id, place);
    } catch (refused) {
      toast({ title: "It can't go there", description: (refused as Error).message, variant: "destructive" });
      return;
    }
    if (!updates.length) return;
    const byId = new Map(updates.map((u) => [u.id, u]));
    showNow((items) => items.map((i) => ({ ...i, ...byId.get(i.id) })));
    moveItemMutation.mutate({ id, place });
  };

  // Dropping a bar. It goes in the same queue as reordering, so quick drags are
  // saved one after another, each worked out from what the last one left.
  const rescheduleMutation = useMutation({
    mutationKey: ["schedule-row"],
    scope: { id: "schedule-row-move" },
    mutationFn: ({ id, kind, day }: { id: string; kind: DragKind; day: number }) =>
      apiRequest(`/api/schedule-items/${id}/reschedule`, "POST", { kind, day: dayString(day) }),
    onError: (error: Error) => toast({ title: "That move wasn't saved", description: error.message, variant: "destructive" }),
    onSettled: settleRows,
  });
  const reschedule = (id: string, kind: DragKind, day: number) => {
    // From the rows as they are now: another drop may have landed since this was drawn.
    const items = queryClient.getQueryData<ScheduleItem[]>([`/api/schedules/${schedule?.id}/items`]) ?? scheduleItems;
    const plan = planDrag({ ...moves, items }, id, kind, day);
    if (!plan?.moved.length) return plan;
    const to = new Map(plan.moved.map((m) => [m.id, m]));
    showNow((rows) => rows.map((i) => {
      const at = to.get(i.id);
      return at ? { ...i, startDate: `${at.startDate}T00:00:00.000Z`, endDate: `${at.endDate}T00:00:00.000Z` } as unknown as ScheduleItem : i;
    }));
    rescheduleMutation.mutate({ id, kind, day });
    return plan;
  };

  // Add step mutation
  const addStepMutation = useMutation({
    mutationFn: async (data: { scheduleItemId: string; name: string }) => {
      return await apiRequest(`/api/schedule-items/${data.scheduleItemId}/steps`, "POST", { name: data.name });
    },
    onSuccess: () => refetchSteps(),
  });

  // Toggle step completion mutation
  const toggleStepMutation = useMutation({
    mutationFn: async (data: { id: string; isCompleted: boolean }) => {
      return await apiRequest(`/api/schedule-item-steps/${data.id}`, "PATCH", { isCompleted: data.isCompleted });
    },
    onSuccess: () => refetchSteps(),
  });

  // Delete step mutation
  const deleteStepMutation = useMutation({
    mutationFn: async (id: string) => {
      return await apiRequest(`/api/schedule-item-steps/${id}`, "DELETE");
    },
    onSuccess: () => refetchSteps(),
  });

  // Reorder step mutation
  const reorderStepMutation = useMutation({
    mutationFn: async ({ id, sortOrder }: { id: string; sortOrder: number }) => {
      return await apiRequest(`/api/schedule-item-steps/${id}`, "PATCH", { sortOrder });
    },
    onSuccess: () => refetchSteps(),
  });

  const { data: bspProjects = [] } = useQuery<any[]>({
    queryKey: ["/api/business-schedule/projects"],
  });

  const bspProject = useMemo(
    () => (bspProjects as any[]).find((p: any) => p.id === projectId) ?? null,
    [bspProjects, projectId]
  );

  const setBspMilestoneMutation = useMutation({
    mutationFn: async ({ field, itemId }: { field: 'milestoneStartItemId' | 'milestoneEndItemId'; itemId: string | null }) => {
      return apiRequest(`/api/business-schedule/projects/${projectId}`, "PATCH", { [field]: itemId });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/business-schedule/projects"] });
    },
  });

  const handleMoveStep = (index: number, direction: 'up' | 'down') => {
    const steps = itemSteps as any[];
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    if (swapIndex < 0 || swapIndex >= steps.length) return;
    const currentStep = steps[index];
    const swapStep = steps[swapIndex];
    const currentOrder = currentStep.sortOrder ?? index;
    const swapOrder = swapStep.sortOrder ?? swapIndex;
    reorderStepMutation.mutate({ id: currentStep.id, sortOrder: swapOrder });
    reorderStepMutation.mutate({ id: swapStep.id, sortOrder: currentOrder });
  };

  const changeMany = async (itemIds: string[], change: (item: ScheduleItem) => Partial<ScheduleItem>) => {
    await Promise.all(scheduleItems.filter((i) => itemIds.includes(i.id)).map((i) => apiRequest(`/api/schedule-items/${i.id}`, "PATCH", change(i))));
  };
  const bulkDone = {
    onSuccess: (_data: unknown, { itemIds }: { itemIds: string[] }) => {
      invalidateScheduleItems();
      setSelectedItems(new Set());
      toast({ title: `${itemIds.length} item${itemIds.length === 1 ? "" : "s"} updated` });
    },
    onError: () => {
      invalidateScheduleItems();
      toast({ title: "Failed to update items", variant: "destructive" });
    },
  };
  const bulkStatusMutation = useMutation({
    mutationFn: ({ itemIds, status }: { itemIds: string[]; status: string }) => changeMany(itemIds, (i) => statusChange(i, status, statuses)),
    ...bulkDone,
  });
  const bulkDoneMutation = useMutation({
    mutationFn: ({ itemIds, done }: { itemIds: string[]; done: boolean }) => changeMany(itemIds, (i) => doneChange(i, done)),
    ...bulkDone,
  });
  const allPickedDone = selectedItems.size > 0 && scheduleItems.every((i) => !selectedItems.has(i.id) || isItemDone(i, statuses));

  const bulkDeleteMutation = useMutation({
    mutationFn: async (itemIds: string[]) => {
      const response = await fetch("/api/schedule-items/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        // A template's schedule has no project; scope the delete by schedule.
        body: JSON.stringify(isTemplate ? { itemIds, scheduleId: schedule?.id } : { itemIds, projectId }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete items");
      }
      return response.json();
    },
    onSuccess: (data) => {
      invalidateScheduleItems();
      setSelectedItems(new Set());
      toast({
        title: "Items deleted",
        description: `Successfully deleted ${data.deleted} items.`,
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to delete items",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Duplicate item mutation
  const duplicateItemMutation = useMutation({
    mutationFn: async (itemId: string) => {
      return await apiRequest(`/api/schedule-items/${itemId}/duplicate`, "POST");
    },
    onSuccess: () => {
      invalidateScheduleItems();
      toast({ title: "Item duplicated" });
    },
    onError: (error: any) => {
      toast({ title: "Failed to duplicate", description: error.message, variant: "destructive" });
    },
  });

  // Delete single item mutation
  const deleteItemMutation = useMutation({
    mutationFn: async (itemId: string) => {
      return await apiRequest(`/api/schedule-items/${itemId}`, "DELETE");
    },
    onSuccess: () => {
      invalidateScheduleItems();
      toast({ title: "Item deleted" });
    },
    onError: (error: any) => {
      toast({ title: "Failed to delete", description: error.message, variant: "destructive" });
    },
  });

  const { data: nonWorkingDays = NO_DAYS, refetch: refetchNonWorkingDays } = useQuery<NonWorkingDay[]>({
    queryKey: [`/api/companies/${user?.companyId}/non-working-days?scheduleId=${schedule?.id}`],
    // Holidays are real dates; a template's dates are offsets from an anchor.
    enabled: !!user?.companyId && !!schedule?.id && !isTemplate,
  });

  const companyHolidays = (nonWorkingDays as any[]).filter((d: any) => !d.scheduleId);
  const scheduleSpecificDays = (nonWorkingDays as any[]).filter((d: any) => d.scheduleId);

  /** The whole schedule and its working week: what every move, length and gap is worked out from. */
  const calendar = useMemo(() => ({
    includeSaturday: schedule?.includeSaturday,
    includeSunday: schedule?.includeSunday,
    holidays: nonWorkingDays.map((d) => d.date),
  }), [schedule?.includeSaturday, schedule?.includeSunday, nonWorkingDays]);
  const calendarOf = useMemo(() => makeCalendar(calendar), [calendar]);
  const moves = useMemo<MoveContext>(
    () => ({ items: scheduleItems, calendar, isDone: (i) => isItemDone(i, statuses) }),
    [scheduleItems, calendar, statuses],
  );

  // The drawer's dates. They go by the item in the form, which may work weekends when the schedule doesn't.
  type Week = { useWorkingDaysOverride?: boolean | null };
  /** `days` working days on from a date, or back. A day off counts as the working day it leads to. */
  const addWorkingDays = (date: Date, days: number, item: Week = formData): Date => {
    const isOff = calendarOf(item);
    return new Date(dayString(addDaysOfWork(snapDay(dayNumber(date)!, days < 0 ? -1 : 1, isOff), days, isOff)));
  };
  /** Counts both ends; 0 when they're the wrong way round. */
  const countWorkingDays = (start: Date, end: Date, item: Week = formData): number => {
    const span = { start: dayNumber(start)!, end: dayNumber(end)! };
    return span.end < span.start ? 0 : workingLength(span, calendarOf(item));
  };

  const { data: companySettings } = useQuery<CompanySettings>({
    queryKey: ["/api/company-settings"],
  });

  const updateWorkingDaysMutation = useMutation({
    mutationFn: async (data: { includeSaturday?: boolean; includeSunday?: boolean; clientVisibilityWeeks?: number | null; businessAssignColor?: string | null; businessAssignStatus?: string | null }) => {
      return await apiRequest(`/api/schedules/${schedule?.id}/working-days`, "PATCH", data);
    },
    onSuccess: () => {
      invalidateScheduleRow();
    },
  });

  const createPreconstructionMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest("/api/schedules", "POST", {
        projectId,
        scheduleCategory: "preconstruction",
        name: "Preconstruction Schedule",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "schedules"] });
      setScheduleCategory("preconstruction");
      toast({ title: "Preconstruction schedule created" });
    },
  });

  const addNonWorkingDayMutation = useMutation({
    mutationFn: async (data: { date: string; name: string; isRecurring: boolean; scheduleId?: string }) => {
      return await apiRequest(`/api/companies/${user?.companyId}/non-working-days`, "POST", data);
    },
    onSuccess: () => {
      refetchNonWorkingDays();
      toast({ title: "Non-working day added" });
    },
  });

  const deleteNonWorkingDayMutation = useMutation({
    mutationFn: async (id: string) => {
      return await apiRequest(`/api/non-working-days/${id}`, "DELETE");
    },
    onSuccess: () => {
      refetchNonWorkingDays();
      toast({ title: "Non-working day removed" });
    },
  });

  // Fetch schedule templates
  const { data: scheduleTemplates = [] } = useQuery({
    queryKey: ["/api/schedule-templates"],
  });

  const { data: baselines = [] } = useQuery<ScheduleBaseline[]>({
    queryKey: baselinesKey(schedule?.id),
    enabled: !!schedule?.id && !isTemplate,
  });

  // What this person has the schedule showing: a baseline to compare with, and
  // the critical path. Theirs alone, and still there after a reload.
  const comparePrefKey = ["/api/user-view-preferences", `schedule-compare-${schedule?.id}`];
  const { data: comparePref } = useQuery<{ preferences?: ComparePrefs } | null>({ queryKey: comparePrefKey, enabled: !!schedule?.id });
  const saveComparePref = useMutation({
    scope: { id: "schedule-compare" },
    mutationFn: (preferences: ComparePrefs) => apiRequest("/api/user-view-preferences", "POST", { viewKey: `schedule-compare-${schedule?.id}`, preferences }),
    onError: () => toast({ title: "That choice wasn't saved", description: "It'll be back as it was next time.", variant: "destructive" }),
  });
  const setCompare = (change: ComparePrefs) => {
    const next = { ...queryClient.getQueryData<{ preferences?: ComparePrefs } | null>(comparePrefKey)?.preferences, ...change };
    queryClient.cancelQueries({ queryKey: comparePrefKey });
    queryClient.setQueryData(comparePrefKey, { preferences: next });
    saveComparePref.mutate(next);
  };
  const showCritical = !!comparePref?.preferences?.critical;
  // One that has since been deleted is no baseline.
  const activeBaselineId = baselines.find((b) => b.id === comparePref?.preferences?.baselineId)?.id ?? null;
  const setActiveBaselineId = (baselineId: string | null) => setCompare({ baselineId });

  const { data: baselineItems } = useQuery<ScheduleBaselineItem[]>({
    queryKey: [`/api/baselines/${activeBaselineId}/items`],
    enabled: !!activeBaselineId,
  });
  const variance = useMemo(
    () => (activeBaselineId && baselineItems ? baselineVariances(scheduleItems, baselineItems, calendar) : null),
    [activeBaselineId, baselineItems, scheduleItems, calendar],
  );
  const critical = useMemo(() => (showCritical ? criticalPath(moves) : null), [showCritical, moves]);

  // Save current schedule as template
  const saveTemplateMutation = useMutation({
    mutationFn: async (data: { name: string; description: string; category: string }) => {
      if (!schedule) throw new Error("No schedule found");
      if (scheduleItems.length === 0) throw new Error("No schedule items to save");
      // The server copies the rows — tree, dependencies with lag, sub-items,
      // assignees, cost codes — measuring each item's working-day offset from
      // the earliest start on this schedule's own calendar.
      return await apiRequest("/api/schedule-templates", "POST", {
        ...data,
        templateData: [],
        fromScheduleId: schedule.id,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/schedule-templates"] });
      setShowSaveTemplateDialog(false);
      setTemplateFormData({ name: "", description: "", category: "" });
      toast({
        title: "Template saved",
        description: "Your schedule has been saved as a template.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to save template",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Load template into current schedule
  const loadTemplateMutation = useMutation({
    mutationFn: async ({ templateId, startDate }: { templateId: string; startDate?: string }) => {
      if (!schedule) throw new Error("No schedule found");
      return await apiRequest(`/api/schedule-templates/${templateId}/apply`, "POST", {
        scheduleId: schedule.id,
        startDate,
      });
    },
    onSuccess: () => {
      invalidateScheduleItems();
      setShowLoadTemplateDialog(false);
      toast({
        title: "Template loaded",
        description: "Schedule items have been added from the template.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to load template",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Reset form
  const resetForm = () => {
    setFormData(formFromItem({}));
    setTaskLinkOffsetsLocal([]);
    setDurationInput("1");
    setNewItemDependencies([]);
    setPendingLinks([]);
    setShowMissing(false);
  };

  const missing: FormErrors = {
    name: formData.name.trim() ? undefined : "Give the item a title",
    startDate: formData.startDate ? undefined : isTemplate ? "Choose a start day" : "Choose a start date",
    endDate: formData.endDate ? undefined : isTemplate ? "Choose an end day" : "Choose an end date",
    duration: parseInt(durationInput, 10) > 0 ? undefined : "At least 1 working day",
  };

  // Handle submit
  const handleSubmit = () => {
    if (!schedule) {
      toast({
        title: "Error",
        description: "No schedule found",
        variant: "destructive",
      });
      return;
    }

    if (Object.values(missing).some(Boolean)) {
      setShowMissing(true);
      return;
    }
    setShowMissing(false);

    const data: any = {
      scheduleId: schedule.id,
      ...formData,
      assignedToId: formData.assignedToId === "" ? null : formData.assignedToId,
      parentItemId: formData.parentItemId === "" ? null : formData.parentItemId,
      // "" is the dot's "no colour"; store it as null like every other path.
      color: formData.color || null,
      useWorkingDaysOverride: formData.useWorkingDaysOverride,
      taskLinkOffsets: taskLinkOffsetsLocal.length > 0 ? taskLinkOffsetsLocal : undefined,
    };

    if (editingItem && editingItem.id) {
      updateItemMutation.mutate(data);
    } else {
      const deps = editingItem?.dependencies 
        ? (editingItem.dependencies as any[]) 
        : newItemDependencies;
      if (deps && deps.length > 0) {
        data.dependencies = deps.map((d: any) => ({
          id: d.id,
          type: d.type || 'FS',
          lag: d.lag ?? 0,
        }));
      }
      createItemMutation.mutate(data);
    }
  };

  // Handle export schedule to CSV
  const handleExportSchedule = () => {
    if (!scheduleItems.length) {
      toast({ title: "Nothing to export", description: "Add items to the schedule first.", variant: "destructive" });
      return;
    }
    
    const headers = ["Name", "Type", "Status", "Priority", "Start Date", "End Date", "Duration (working days)", "Assignee", "Progress %", "Parent", "Notes"];
    
    const rows = scheduleItems.map(item => {
      const parentItem = scheduleItems.find(si => si.id === item.parentItemId);
      return [
        item.name,
        item.type,
        statusOptions.find((o: any) => o.value === item.status)?.label || item.status,
        item.priority || "",
        item.startDate ? new Date(item.startDate).toLocaleDateString('en-AU') : "",
        item.endDate ? new Date(item.endDate).toLocaleDateString('en-AU') : "",
        item.startDate && item.endDate ? countWorkingDays(new Date(item.startDate), new Date(item.endDate)).toString() : (item.duration?.toString() || ""),
        item.assignedToName || "",
        (item.progressPercent || 0).toString(),
        parentItem?.name || "",
        (item.notes || "").replace(/"/g, '""'),
      ];
    });
    
    const csvContent = [
      headers.join(","),
      ...rows.map(row => row.map(cell => `"${cell}"`).join(","))
    ].join("\n");
    
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `schedule-${pageTitle.replace(/\s+/g, '-').toLowerCase()}-${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    
    toast({ title: "Schedule exported", description: "CSV file downloaded." });
  };

  // Load editing item into form — once per item opened, NOT on every change.
  //
  // Actions inside the open dialog (add/remove a predecessor, type a lag,
  // link a checklist or task, Create Task) replace `editingItem` with the
  // saved row so the dialog shows the new links. Re-hydrating on those reset
  // the whole form to the saved values: a name, dates or notes typed but not
  // yet saved were silently thrown away. Those calls go through
  // `patchEditingItem`, which marks the change as in-dialog so it is skipped.
  // The id check means a stale mark can never swallow a different item.
  useEffect(() => {
    const id = editingItem ? ((editingItem as any).id ?? null) : undefined;
    if (inDialogPatchRef.current && editingItem && id === hydratedIdRef.current) {
      inDialogPatchRef.current = false;
      return;
    }
    inDialogPatchRef.current = false;
    hydratedIdRef.current = id ?? null;
    if (editingItem) {
      setFormData(formFromItem(editingItem));
      setTaskLinkOffsetsLocal((editingItem as any).taskLinkOffsets || []);
      const sd = editingItem.startDate ? new Date(editingItem.startDate) : null;
      const ed = editingItem.endDate ? new Date(editingItem.endDate) : null;
      if (sd && ed) {
        setDurationInput(countWorkingDays(sd, ed).toString());
      } else {
        setDurationInput("");
      }
    } else {
      resetForm();
    }
  }, [editingItem]);

  // Auto-create schedule if it doesn't exist
  useEffect(() => {
    if (!scheduleLoading && !schedule && projectId && !createScheduleMutation.isPending) {
      createScheduleMutation.mutate();
    }
  }, [scheduleLoading, schedule, projectId]);

  // Possible parents for the item being edited, as an indented tree: anything
  // except the item itself and its own descendants (that would be a loop —
  // the server refuses it too). Nesting can go more than one level deep.
  const parentOptions = useMemo(() => {
    const editingId = editingItem?.id ? String(editingItem.id) : null;
    const byParent = new Map<string, ScheduleItem[]>();
    for (const it of scheduleItems) {
      const key = it.parentItemId ? String(it.parentItemId) : "";
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key)!.push(it);
    }
    const out: Array<{ id: string; name: string; depth: number }> = [];
    const walk = (parentKey: string, depth: number) => {
      const kids = (byParent.get(parentKey) ?? []).slice().sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      for (const k of kids) {
        if (editingId && String(k.id) === editingId) continue; // skips its whole subtree too
        out.push({ id: String(k.id), name: k.name || "Untitled", depth });
        walk(String(k.id), depth + 1);
      }
    };
    walk("", 0);
    return out;
  }, [scheduleItems, editingItem]);

  // Memoize filtered items computation
  const filteredItems = useMemo(() => {
    return shownItems.filter((item) => {
      // Search query filter
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        const nameMatch = (item.name || '').toLowerCase().includes(query);
        const descMatch = (item.description || '').toLowerCase().includes(query);
        const assigneeMatch = (item.assignedToName || '').toLowerCase().includes(query);
        if (!nameMatch && !descMatch && !assigneeMatch) return false;
      }
      
      if (!matchesStatusFilter(item, filters.status, statuses)) return false;
      if (!matchesAssigneeFilter(item, filters.assignee)) return false;
      if (filters.type !== "all" && item.type !== filters.type) return false;
      
      // Date range filtering
      if (filters.dateRange !== "all") {
        const now = new Date();
        const itemStart = new Date(item.startDate);
        const itemEnd = new Date(item.endDate);
        
        switch (filters.dateRange) {
          case "today":
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);
            if (itemEnd < today || itemStart >= tomorrow) return false;
            break;
          case "this_week":
            const weekStart = new Date(now);
            weekStart.setDate(now.getDate() - now.getDay());
            weekStart.setHours(0, 0, 0, 0);
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekStart.getDate() + 7);
            if (itemEnd < weekStart || itemStart >= weekEnd) return false;
            break;
          case "this_month":
            const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
            const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
            if (itemEnd < monthStart || itemStart >= monthEnd) return false;
            break;
          case "overdue":
            if (itemEnd >= now || isItemDone(item, statuses)) return false;
            break;
        }
      }
      
      return true;
    });
  }, [shownItems, filters, searchQuery, statuses]);

  // A match inside a phase brings its phase with it, or the list would have nowhere to put it.
  const listItems = useMemo(() => {
    if (filteredItems.length === shownItems.length) return shownItems;
    const byId = new Map(shownItems.map((i) => [i.id, i]));
    const keep = new Set(filteredItems.map((i) => i.id));
    for (const item of filteredItems) {
      for (let up = item.parentItemId; up && !keep.has(up); up = byId.get(up)?.parentItemId ?? null) keep.add(up);
    }
    return shownItems.filter((i) => keep.has(i.id));
  }, [filteredItems, shownItems]);

  // ── the drawer ────────────────────────────────────────────────────────────

  const locked = schedule?.status === "locked";
  const savedItem = editingItem?.id ? editingItem : null;
  const formIsDirty = !showItemDialog || (locked && !!savedItem) ? false
    : savedItem
      ? JSON.stringify(formData) !== JSON.stringify(formFromItem(savedItem))
        || JSON.stringify(taskLinkOffsetsLocal) !== JSON.stringify((savedItem as any).taskLinkOffsets || [])
      : !!(formData.name.trim() || formData.notes.trim() || pendingLinks.length);

  const closeDrawer = () => {
    setShowItemDialog(false);
    setPendingAutoLink(null);
    setEditingItem(null);
    resetForm();
  };
  /** Anything typed and not saved is asked about before the drawer moves on. */
  const leaveItem = (then: () => void) => {
    if (!formIsDirty) return then();
    setConfirmAction({
      title: savedItem ? "Discard your changes to this item?" : "Discard this new item?",
      description: "What you've typed hasn't been saved.",
      confirmLabel: "Discard",
      destructive: true,
      run: then,
    });
  };
  const openItem = (item: ScheduleItem) => {
    if (showItemDialog && savedItem?.id === item.id) return;
    leaveItem(() => {
      setPickedId(item.id);
      setPendingAutoLink(null);
      setShowMissing(false);
      setEditingItem(item);
      setShowItemDialog(true);
    });
  };
  const beginEdit = async () => {
    await editBeginMutation.mutateAsync();
    await queryClient.invalidateQueries({
      queryKey: isTemplate ? ["/api/schedule-templates", templateId, "schedule"] : ["/api/projects", projectId, "schedule"],
    });
  };
  /** Adding to a locked schedule unlocks it first, the same as pressing Edit. */
  const openNewItem = (prefill?: Partial<ScheduleItem>, link?: typeof pendingAutoLink) => leaveItem(async () => {
    if (locked) {
      try { await beginEdit(); } catch { return; }
    }
    resetForm();
    setEditingItem((prefill ?? null) as ScheduleItem | null);
    setPendingAutoLink(link ?? null);
    setShowItemDialog(true);
  });

  // The schedule moves under an open drawer now: a bar dragged, a save that
  // pushed what follows it. Take what changed, and keep what's being typed.
  useEffect(() => {
    if (!showItemDialog || !savedItem || itemsLoading) return;
    const fresh = scheduleItems.find((i) => i.id === savedItem.id);
    if (!fresh) { if (scheduleItems.length) closeDrawer(); return; }
    if (fresh === savedItem) return;
    const was = formFromItem(savedItem);
    const now = formFromItem(fresh);
    const next = { ...formData };
    for (const k of Object.keys(now) as (keyof ScheduleItemForm)[]) {
      if (formData[k] === was[k]) (next as any)[k] = now[k];
    }
    setFormData(next);
    if (next.startDate && next.endDate) setDurationInput(countWorkingDays(new Date(next.startDate), new Date(next.endDate)).toString());
    inDialogPatchRef.current = true;
    setEditingItem(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleItems]);

  // Predecessors: saved straight away on a saved item, kept with the form on a new one.
  const dependencies: ItemDependency[] = editingItem ? ((editingItem.dependencies as ItemDependency[]) ?? []) : newItemDependencies;
  const setDependencies = (deps: ItemDependency[]) => {
    if (editingItem) patchEditingItem({ ...editingItem, dependencies: deps } as ScheduleItem);
    else setNewItemDependencies(deps);
  };
  const addDependency = async (item: ScheduleItem) => {
    if (!savedItem) return setDependencies([...dependencies, { id: item.id, type: "FS", lag: 0, _name: item.name }]);
    try {
      patchEditingItem(await apiRequest(`/api/schedule-items/${savedItem.id}/dependencies`, "POST", { predecessorId: item.id, type: "FS" }));
      invalidateScheduleItems();
    } catch (error: any) {
      toast({ title: "Failed to add dependency", description: error.error || error.message || "This would create a circular dependency", variant: "destructive" });
    }
  };
  const removeDependency = async (id: string) => {
    if (!savedItem) return setDependencies(dependencies.filter((d) => d.id !== id));
    try {
      patchEditingItem(await apiRequest(`/api/schedule-items/${savedItem.id}/dependencies/${id}`, "DELETE"));
      invalidateScheduleItems();
    } catch {
      toast({ title: "Failed to remove dependency", variant: "destructive" });
    }
  };
  /** The dates an item takes when it starts `lag` working days after another ends. */
  const datesAfter = (end: string | Date, lag: number) => {
    const isOff = calendarOf(formData);
    const start = dayString(addDaysOfWork(snapDay(dayNumber(end)! + 1, 1, isOff), lag, isOff));
    const length = formData.startDate && formData.endDate ? countWorkingDays(new Date(formData.startDate), new Date(formData.endDate)) : 1;
    return { startDate: start, endDate: ymd(addWorkingDays(new Date(start), Math.max(0, length - 1))) };
  };
  const commitLag = async (id: string, lag: number) => {
    const saved = savedItem && ((scheduleItems.find((i) => i.id === savedItem.id)?.dependencies as ItemDependency[]) ?? []).find((d) => d.id === id);
    if (saved && (Number(saved.lag) || 0) === lag) return; // only looked at
    const deps = dependencies.map((d) => (d.id === id ? { ...d, lag } : d));
    const before = scheduleItems.find((i) => i.id === id);
    if (!savedItem) {
      setDependencies(deps);
      if (before?.endDate) setFormData((f) => ({ ...f, ...datesAfter(before.endDate, lag) }));
      return;
    }
    try {
      // The server puts the item where its links now say, and hands back its dates.
      patchEditingItem({ ...await apiRequest(`/api/schedule-items/${savedItem.id}/dependencies/${id}`, "PATCH", { lag }), dependencies: deps });
      invalidateScheduleItems();
    } catch {
      toast({ title: "Failed to update lag", variant: "destructive" });
    }
  };

  if (!projectId && !isTemplate) {
    return (
      <div className="flex items-center justify-center h-full">
        <Card className="p-6 max-w-md text-center">
          <CardTitle className="mb-2">No Project Selected</CardTitle>
          <p className="text-muted-foreground">Please select a project to view its schedule.</p>
        </Card>
      </div>
    );
  }

  if (scheduleLoading || itemsLoading) return <ScheduleSkeleton />;

  const activeFilterCount =
    [filters.assignee, filters.status, filters.type, filters.dateRange].filter((f) => f !== "all").length + (activeBaselineId ? 1 : 0) + (showCritical ? 1 : 0) + (canSeeInvoices && !showInvoices ? 1 : 0);
  const hasActiveFilters = activeFilterCount > 0;
  const selecting = activeView === "list" && (selectMode || selectedItems.size > 0);
  const clearSelection = () => { setSelectedItems(new Set()); setSelectMode(false); };
  const saveSchedule = () => {
    if (formIsDirty) {
      toast({ title: "Finish the open item first", description: "Save or cancel it, then save the schedule." });
      return;
    }
    // A bar dropped a moment ago is still being saved. Lock the schedule behind it, not in front.
    if (rescheduleMutation.isPending) {
      toast({ title: "Still saving your last move", description: "Try again in a moment." });
      return;
    }
    editCommitMutation.mutate();
  };
  const toggleOnline = () => {
    if (toggleOnlineMutation.isPending) return;
    if (schedule?.isOnline) setShowOfflineConfirm(true);
    else toggleOnlineMutation.mutate(true);
  };

  return (
    <ScheduleViewProvider
      value={{
        schedule,
        activeView,
        setActiveView,
        filters,
        setFilters,
        searchQuery,
        setSearchQuery,
        contacts,
        updateStatusMutation,
        setItemStatus,
        toggleItemDone,
        moveItem,
        showInvoices,
        openNewItem,
        scrollToTodayRef,
        zoom,
        setZoom,
        collapseAll,
        openItemId: showItemDialog ? savedItem?.id ?? null : null,
        pickedId,
        setPickedId,
        moves,
        reschedule,
        critical,
        variance,
      }}
    >
      <div className="relative flex flex-col h-full bg-background overflow-hidden">
        <ScheduleToolbar
          isTemplate={isTemplate}
          lead={templateLead}
          category={scheduleCategory}
          onCategory={(c) => c !== scheduleCategory && leaveItem(() => { closeDrawer(); clearSelection(); setScheduleCategory(c); })}
          hasPreconstruction={hasPreconstruction}
          isOnline={!!schedule?.isOnline}
          onToggleOnline={toggleOnline}
          view={activeView}
          onView={setActiveView}
          zoom={zoom}
          onZoom={setZoom}
          calendarScale={calendarScale}
          onCalendarScale={setCalendarScale}
          onToday={() => (activeView === "calendar" ? setCalendarTodayKey((n) => n + 1) : scrollToTodayRef.current?.())}
          search={searchQuery}
          onSearch={setSearchQuery}
          searchOpen={searchOpen}
          onSearchOpen={setSearchOpen}
          filterCount={activeFilterCount}
          filterPanel={<>
                    <div className="space-y-2.5 border-b pb-3">
                      {canSeeInvoices && (
                        <div className="flex items-center justify-between">
                          <Label htmlFor="show-invoices" className="text-xs">Show invoices</Label>
                          <Switch id="show-invoices" checked={showInvoices} onCheckedChange={setShowInvoices} data-testid="switch-show-invoices" />
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <Label htmlFor="show-critical" className="text-xs" title="The work that can't slip a day without the job finishing later">Critical path</Label>
                        <Switch id="show-critical" checked={showCritical} onCheckedChange={(critical) => { setCompare({ critical }); if (critical) setActiveView("gantt"); }} data-testid="switch-critical-path" />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Assignee</Label>
                      <Select value={filters.assignee} onValueChange={(value) => setFilters({ ...filters, assignee: value })}>
                        <SelectTrigger className="h-8 text-xs" data-testid="select-filter-assignee">
                          <SelectValue placeholder="All Assignees" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Assignees</SelectItem>
                          {user?.companyId && (
                            <SelectItem value={`${BUSINESS_ASSIGNEE_PREFIX}${user.companyId}`}>
                              {(user as any).companyNickname || "The Business"}
                            </SelectItem>
                          )}
                          {contacts.map((contact) => (
                            <SelectItem key={contact.id} value={contact.id}>
                              {contact.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Status</Label>
                      <Select value={filters.status} onValueChange={(value) => setFilters({ ...filters, status: value })}>
                        <SelectTrigger className="h-8 text-xs" data-testid="select-filter-status">
                          <SelectValue placeholder="All Statuses" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Statuses</SelectItem>
                          {statusChoices.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Type</Label>
                      <Select value={filters.type} onValueChange={(value) => setFilters({ ...filters, type: value })}>
                        <SelectTrigger className="h-8 text-xs" data-testid="select-filter-type">
                          <SelectValue placeholder="All Types" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Types</SelectItem>
                          <SelectItem value="task">Task</SelectItem>
                          <SelectItem value="milestone">Milestone</SelectItem>
                          <SelectItem value="inspection">Inspection</SelectItem>
                          <SelectItem value="delivery">Delivery</SelectItem>
                          <SelectItem value="meeting">Meeting</SelectItem>
                          {showInvoices && <SelectItem value="invoice">Invoice</SelectItem>}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Date Range</Label>
                      <Select value={filters.dateRange} onValueChange={(value) => setFilters({ ...filters, dateRange: value })}>
                        <SelectTrigger className="h-8 text-xs" data-testid="select-filter-date-range">
                          <SelectValue placeholder="All Dates" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Dates</SelectItem>
                          <SelectItem value="today">Today</SelectItem>
                          <SelectItem value="this_week">This Week</SelectItem>
                          <SelectItem value="this_month">This Month</SelectItem>
                          <SelectItem value="overdue">Overdue</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {baselines.length > 0 && (
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">Baseline</Label>
                        <Select
                          value={activeBaselineId || 'none'}
                          onValueChange={(v) => setActiveBaselineId(v === 'none' ? null : v)}
                        >
                          <SelectTrigger className="h-8 text-xs" data-testid="select-filter-baseline">
                            <SelectValue placeholder="No Baseline" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">No Baseline</SelectItem>
                            {baselines.map((b) => (
                              <SelectItem key={b.id} value={b.id}>
                                {b.name} ({new Date(b.createdAt).toLocaleDateString('en-AU')})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilters({ status: 'all', assignee: 'all', type: 'all', dateRange: 'all' });
                          setCompare({ baselineId: null, critical: false });
                          if (canSeeInvoices && !showInvoices) setShowInvoices(true);
                        }}
                        className="w-full text-xs text-primary hover:underline pt-1"
                        data-testid="button-clear-filters"
                      >
                        Clear filters
                      </button>
                    )}
          </>}
          extra={schedule?.id && (
            <ScheduleActivityFeedPopover
              scheduleId={schedule.id}
              onSelectItem={(itemId) => {
                const target = scheduleItems.find((i) => i.id === itemId);
                if (target) openItem(target);
              }}
            />
          )}
          actions={templateActions}
          locked={locked}
          busy={editBeginMutation.isPending || editCommitMutation.isPending || editDiscardMutation.isPending}
          onEdit={() => beginEdit().catch(() => {})}
          onSave={saveSchedule}
          onDiscard={() => setShowDiscardConfirm(true)}
          onAdd={() => openNewItem()}
          menu={<>
            {/* What a phone's toolbar has no room for. */}
            <div className="md:hidden">
              {locked && <DropdownMenuItem onClick={() => beginEdit().catch(() => {})} data-testid="menu-edit-schedule"><Pencil className="w-4 h-4 mr-2" />Edit schedule</DropdownMenuItem>}
              <DropdownMenuItem onClick={() => setActiveView("calendar")} data-testid="menu-view-calendar"><CalendarDays className="w-4 h-4 mr-2" />Calendar</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setSearchOpen(true)} data-testid="menu-search"><Search className="w-4 h-4 mr-2" />Search</DropdownMenuItem>
              {!isTemplate && <DropdownMenuItem onClick={toggleOnline}><Globe className="w-4 h-4 mr-2" />{schedule?.isOnline ? "Take offline" : "Put online"}</DropdownMenuItem>}
              {templateActions && <div className="px-2 py-1">{templateActions}</div>}
              <DropdownMenuSeparator />
            </div>
            {activeView !== "calendar" && (<>
              <DropdownMenuItem onClick={() => setCollapseAll((c) => ({ collapsed: false, key: c.key + 1 }))} data-testid="menu-expand-all"><ChevronsUpDown className="w-4 h-4 mr-2" />Expand all phases</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setCollapseAll((c) => ({ collapsed: true, key: c.key + 1 }))} data-testid="menu-collapse-all"><ChevronsDownUp className="w-4 h-4 mr-2" />Collapse all phases</DropdownMenuItem>
            </>)}
            <DropdownMenuItem onClick={() => { invalidateScheduleRow(); invalidateScheduleItems(); }} data-testid="menu-refresh"><RefreshCw className="w-4 h-4 mr-2" />Refresh</DropdownMenuItem>
            {activeView === "list" && <DropdownMenuItem onClick={() => setSelectMode(true)} data-testid="menu-select-items"><CheckSquare className="w-4 h-4 mr-2" />Select items</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => sortByDateMutation.mutate()} disabled={locked || sortByDateMutation.isPending} data-testid="menu-sort-by-date">
              <ArrowUpDown className="w-4 h-4 mr-2" />{sortByDateMutation.isPending ? "Sorting..." : "Sort by date"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {!isTemplate && (<>
              <DropdownMenuItem onClick={() => setShowBaselineDialog(true)}><Bookmark className="w-4 h-4 mr-2" />Baselines</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShowLoadTemplateDialog(true)} disabled={locked}><Upload className="w-4 h-4 mr-2" />Load Template</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShowSaveTemplateDialog(true)} disabled={scheduleItems.length === 0}><Download className="w-4 h-4 mr-2" />Save as Template</DropdownMenuItem>
              <DropdownMenuSeparator />
            </>)}
            <DropdownMenuItem onClick={() => setShowImportDialog(true)} disabled={locked}><Upload className="w-4 h-4 mr-2" />Import Schedule</DropdownMenuItem>
            <DropdownMenuItem onClick={handleExportSchedule} data-testid="button-export-pdf"><Download className="w-4 h-4 mr-2" />Export Schedule</DropdownMenuItem>
            <DropdownMenuSeparator />
            {templateMenu}
            <DropdownMenuItem onClick={() => setShowWorkingDaysDialog(true)} data-testid="button-settings"><Settings className="w-4 h-4 mr-2" />Schedule Settings</DropdownMenuItem>
            {!isTemplate && !hasPreconstruction && scheduleCategory === "construction" && (<>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => createPreconstructionMutation.mutate()} disabled={createPreconstructionMutation.isPending}>
                <HardHat className="w-4 h-4 mr-2" />{createPreconstructionMutation.isPending ? "Creating..." : "Open Preconstruction Schedule"}
              </DropdownMenuItem>
            </>)}
          </>}
        />

        {/* Content - conditional rendering based on activeView */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {scheduleItems.length === 0 ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="text-center max-w-md">
              <GanttChart className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
              <h3 className="text-lg font-semibold mb-2">Build Your Schedule</h3>
              <p className="text-sm text-muted-foreground mb-6">Get started by creating items, loading a template, or importing from a file.</p>
              <div className="flex items-center justify-center gap-3">
                <Button onClick={() => openNewItem()}>
                  <Plus className="w-4 h-4 mr-2" />
                  Create Item
                </Button>
                <Button variant="outline" onClick={() => setShowLoadTemplateDialog(true)} disabled={schedule?.status === "locked"}>
                  <Upload className="w-4 h-4 mr-2" />
                  Load Template
                </Button>
                <Button variant="outline" onClick={() => setShowImportDialog(true)} disabled={schedule?.status === "locked"}>
                  <Upload className="w-4 h-4 mr-2" />
                  Import File
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {activeView === "list" && (
              // Not on MoradaDataTable: the schedule list has its own editing
              // UX (rows dragged between and into groups, three levels deep)
              // that the shared table doesn't do. Moving it
              // over would mean rebuilding that, not swapping a component.
              <div className="flex-1 min-h-0 overflow-hidden">
                {filteredItems.length === 0 ? (
                  <div className="p-12 text-center">
                    <p className="mb-1 text-sm font-semibold">No matching items</p>
                    <p className="text-sm text-muted-foreground">Nothing matches your search and filters.</p>
                  </div>
                ) : (
                  <>
                    <MoradaScheduleList
                      items={listItems}
                      allItems={scheduleItems}
                      showInvoices={showInvoices}
                      projectId={projectId}
                      isTemplate={isTemplate}
                      templateCalendar={isTemplate ? templateCalendar : undefined}
                      noteCounts={noteCounts}
                      statuses={statuses}
                      workingDaysOf={(i) => (i.startDate && i.endDate ? countWorkingDays(new Date(i.startDate), new Date(i.endDate), i) : 0)}
                      variance={variance}
                      pickedId={pickedId}
                      onPick={setPickedId}
                      openItemId={showItemDialog ? savedItem?.id ?? null : null}
                      selectedItems={selectedItems}
                      selecting={selecting}
                      onSelectionChange={setSelectedItems}
                      collapseAll={collapseAll}
                      locked={locked}
                      onMoveItem={moveItem}
                      onStatusChange={setItemStatus}
                      onCompletionToggle={toggleItemDone}
                      onEditItem={openItem}
                      onAddSubItem={(parentItem) => openNewItem({ parentItemId: parentItem.id })}
                      onDuplicateItem={(item) => duplicateItemMutation.mutate(item.id)}
                      onDeleteItem={(itemId) => {
                        setConfirmAction({
                          title: "Delete this schedule item?",
                          description: "This cannot be undone.",
                          confirmLabel: "Delete",
                          destructive: true,
                          run: () => deleteItemMutation.mutate(itemId),
                        });
                      }}
                    />
                  </>
                )}
              </div>
            )}

            {activeView === "gantt" && (
              <Gantt
                onEditItem={openItem}
                isTemplate={isTemplate}
              />
            )}

            {activeView === "calendar" && (
              <ScheduleCalendar
                key={`${schedule?.id}-${weekStartDay}`}
                items={filteredItems}
                allItems={shownItems}
                scale={calendarScale}
                onScale={setCalendarScale}
                statusOptions={statuses}
                weekStartsOn={weekStartDay}
                opensOn={calendarOpensOn}
                todayKey={calendarTodayKey}
                openItemId={showItemDialog ? savedItem?.id ?? null : null}
                pickedId={pickedId}
                onPick={setPickedId}
                onOpen={openItem}
                templateDay={isTemplate ? templateDayOf : undefined}
                templateTitle={isTemplate ? templateCalendarTitle : undefined}
              />
            )}
          </>
        )}
        </div>
        {showItemDialog && (
          <ScheduleItemDrawer
            item={savedItem}
            projectId={projectId}
            projectName={isTemplate ? templateName ?? "Template" : currentProject?.name ?? "Project"}
            scheduleName={isTemplate ? "Template" : scheduleCategory === "preconstruction" ? "Preconstruction" : "Construction"}
            scheduleId={schedule?.id}
            isTemplate={isTemplate}
            calendar={templateCalendar}
            items={scheduleItems}
            parentOptions={parentOptions}
            statusOptions={statuses}
            form={formData}
            errors={showMissing ? missing : {}}
            onForm={(patch) => setFormData((f) => ({ ...f, ...patch }))}
            duration={durationInput}
            onDuration={setDurationInput}
            countWorkingDays={countWorkingDays}
            addWorkingDays={addWorkingDays}
            dependencies={dependencies}
            onAddDependency={addDependency}
            onRemoveDependency={removeDependency}
            onLagChange={(id, lag) => setDependencies(dependencies.map((d) => (d.id === id ? { ...d, lag } : d)))}
            onLagCommit={commitLag}
            pendingLinks={pendingLinks}
            onPendingLinks={setPendingLinks}
            locked={locked && !!savedItem}
            dirty={formIsDirty}
            saving={createItemMutation.isPending || updateItemMutation.isPending}
            onEdit={() => beginEdit().catch(() => {})}
            onSave={handleSubmit}
            onCancel={() => {
              if (!savedItem) return closeDrawer();
              setFormData(formFromItem(savedItem));
              setTaskLinkOffsetsLocal((savedItem as any).taskLinkOffsets || []);
              setDurationInput(savedItem.startDate && savedItem.endDate ? countWorkingDays(new Date(savedItem.startDate), new Date(savedItem.endDate)).toString() : "");
            }}
            onClose={() => leaveItem(closeDrawer)}
            onOpenItem={openItem}
            onDuplicate={() => savedItem && leaveItem(() => { duplicateItemMutation.mutate(savedItem.id); closeDrawer(); })}
            onDelete={() => savedItem && setConfirmAction({
              title: `Delete "${savedItem.name}"?`,
              description: "This cannot be undone.",
              confirmLabel: "Delete",
              destructive: true,
              run: () => { deleteItemMutation.mutate(savedItem.id); closeDrawer(); },
            })}
            extras={savedItem && editingItem && (
              // A locked schedule's item can be read here, not changed.
              <fieldset disabled={locked} className="min-w-0 space-y-[18px]">
            {editingItem?.id && (
              <Section title="Sub-items" action={(itemSteps as any[]).length > 0 && <span className="text-[11px] text-muted-foreground">{(itemSteps as any[]).filter((s: any) => s.isCompleted).length}/{(itemSteps as any[]).length} done</span>}><div className="space-y-2">
                
                {/* Sub-items List */}
                <div className="space-y-1">
                  {(itemSteps as any[]).map((step: any, index: number) => (
                    <div key={step.id} className="flex items-center gap-2 py-0.5 group">
                      <Checkbox
                        checked={step.isCompleted}
                        onCheckedChange={(checked) => {
                          toggleStepMutation.mutate({ id: step.id, isCompleted: !!checked });
                        }}
                      />
                      <span className={`text-sm flex-1 ${step.isCompleted ? 'line-through text-muted-foreground' : ''}`}>
                        {step.name}
                      </span>
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5"
                          onClick={() => handleMoveStep(index, 'up')}
                          disabled={index === 0}
                        >
                          <ChevronUp className="h-3 w-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5"
                          onClick={() => handleMoveStep(index, 'down')}
                          disabled={index === (itemSteps as any[]).length - 1}
                        >
                          <ChevronDown className="h-3 w-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5"
                          onClick={() => deleteStepMutation.mutate(step.id)}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                
                {/* Add Sub-item Input */}
                <div className="flex items-center gap-2">
                  <Input
                    placeholder="Add a sub-item..."
                    value={newStepName}
                    onChange={(e) => setNewStepName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newStepName.trim() && editingItem) {
                        addStepMutation.mutate({ scheduleItemId: editingItem.id, name: newStepName.trim() });
                        setNewStepName("");
                      }
                    }}
                    className="h-7 text-sm"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (newStepName.trim() && editingItem) {
                        addStepMutation.mutate({ scheduleItemId: editingItem.id, name: newStepName.trim() });
                        setNewStepName("");
                      }
                    }}
                    disabled={!newStepName.trim()}
                    className="h-7"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div></Section>
            )}


                <Section title="Bar">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between py-1">
                      <span className="text-xs font-medium">Colour <span className="font-normal text-muted-foreground">{formData.color ? "picked for this item" : "from its status"}</span></span>
                      <ScheduleColorPicker
                        currentColor={formData.color}
                        onColorChange={(color) => setFormData((f) => ({ ...f, color: color || "" }))}
                        align="end"
                        triggerButton={
                          <button type="button" className="h-5 w-5 flex-shrink-0 rounded-full border-2 border-border" style={{ backgroundColor: formData.color || "transparent" }} data-testid="button-color-dot" title="Choose colour" aria-label="Choose colour" />
                        }
                      />
                    </div>
                    {/* Allow on weekends */}
                    <div className="flex items-center justify-between py-1">
                      <div className="space-y-0.5">
                        <Label htmlFor="allow-weekends" className="text-xs font-medium">Allow on weekends</Label>
                        <p className="text-xs text-muted-foreground">Override schedule settings to allow this item on weekends</p>
                      </div>
                      <Switch
                        id="allow-weekends"
                        checked={formData.useWorkingDaysOverride === true}
                        onCheckedChange={(checked) => {
                          setFormData({ ...formData, useWorkingDaysOverride: checked ? true : null });
                        }}
                      />
                    </div>

                  </div>
                </Section>
                    {/* Business Schedule Build Markers */}
                    {!isTemplate && bspProject && editingItem && editingItem.id && (
                      <Section title="Business Schedule markers"><div className="space-y-2">
                        
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              const isCurrent = bspProject.milestoneStartItemId === String(editingItem.id);
                              setBspMilestoneMutation.mutate({ field: 'milestoneStartItemId', itemId: isCurrent ? null : String(editingItem.id) });
                            }}
                            className={bspProject.milestoneStartItemId === String(editingItem.id) ? "border-emerald-500 text-emerald-600 dark:text-emerald-400" : ""}
                          >
                            <Flag className="w-3.5 h-3.5 mr-1.5 text-emerald-500" />
                            {bspProject.milestoneStartItemId === String(editingItem.id) ? "Clear Build Start" : "Set as Build Start"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              const isCurrent = bspProject.milestoneEndItemId === String(editingItem.id);
                              setBspMilestoneMutation.mutate({ field: 'milestoneEndItemId', itemId: isCurrent ? null : String(editingItem.id) });
                            }}
                            className={bspProject.milestoneEndItemId === String(editingItem.id) ? "border-rose-500 text-rose-600 dark:text-rose-400" : ""}
                          >
                            <Flag className="w-3.5 h-3.5 mr-1.5 text-rose-500" />
                            {bspProject.milestoneEndItemId === String(editingItem.id) ? "Clear Build End" : "Set as Build End"}
                          </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Mark this item as the Build Start or End date shown on the Business Schedule.
                        </p>
                      </div></Section>
                    )}

                    {/* Linked Items — a job's own checklists and tasks; a template has none */}
                    {!isTemplate && editingItem?.id && (
                      <Section title="Checklists and tasks"><div className="space-y-3">
                        

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-muted-foreground">Checklists</span>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="outline" size="sm" className="h-6 text-xs">
                                  <Plus className="w-3 h-3 mr-1" />
                                  Link Checklist
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="max-h-48 overflow-y-auto">
                                {(availableChecklists as any[])
                                  .filter((cl: any) => !(editingItem.checklistIds as string[] || []).includes(cl.id))
                                  .map((cl: any) => (
                                    <DropdownMenuItem
                                      key={cl.id}
                                      onClick={() => {
                                        const newIds = [...(editingItem.checklistIds as string[] || []), cl.id];
                                        updateItemLinksMutation.mutate({ id: editingItem.id, checklistIds: newIds });
                                        patchEditingItem({ ...editingItem, checklistIds: newIds });
                                      }}
                                    >
                                      {cl.name || cl.title}
                                    </DropdownMenuItem>
                                  ))}
                                {(availableChecklists as any[]).filter((cl: any) => !(editingItem.checklistIds as string[] || []).includes(cl.id)).length === 0 && (
                                  <div className="px-2 py-1.5 text-xs text-muted-foreground">No checklists available</div>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                          {((editingItem.checklistIds as string[]) || []).length > 0 && (
                            <div className="space-y-1">
                              {((editingItem.checklistIds as string[]) || []).map((clId: string) => {
                                const cl = (availableChecklists as any[]).find((c: any) => c.id === clId);
                                return (
                                  <div key={clId} className="flex items-center justify-between py-0.5 px-2 rounded hover-elevate group">
                                    <span className="text-xs">{cl?.name || cl?.title || clId}</span>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-5 w-5 invisible group-hover:visible"
                                      onClick={() => {
                                        const newIds = ((editingItem.checklistIds as string[]) || []).filter(id => id !== clId);
                                        updateItemLinksMutation.mutate({ id: editingItem.id, checklistIds: newIds });
                                        patchEditingItem({ ...editingItem, checklistIds: newIds });
                                      }}
                                    >
                                      <X className="h-3 w-3" />
                                    </Button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-muted-foreground">Tasks</span>
                            <div className="flex items-center gap-1">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 text-xs"
                                disabled={createLinkedTaskMutation.isPending}
                                onClick={() => createLinkedTaskMutation.mutate(editingItem)}
                              >
                                {createLinkedTaskMutation.isPending
                                  ? <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                                  : <Plus className="w-3 h-3 mr-1" />}
                                Create Task
                              </Button>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button variant="outline" size="sm" className="h-6 text-xs">
                                    <Plus className="w-3 h-3 mr-1" />
                                    Link Task
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="max-h-48 overflow-y-auto">
                                  {(availableTasks as any[])
                                    .filter((t: any) => !(editingItem.taskIds as string[] || []).includes(t.id))
                                    .map((t: any) => (
                                      <DropdownMenuItem
                                        key={t.id}
                                        onClick={() => {
                                          const newIds = [...(editingItem.taskIds as string[] || []), t.id];
                                          updateItemLinksMutation.mutate({ id: editingItem.id, taskIds: newIds });
                                          patchEditingItem({ ...editingItem, taskIds: newIds });
                                          setTaskLinkOffsetsLocal(prev => [...prev, { taskId: t.id, offsetDays: 0, offsetFrom: "end" as const }]);
                                        }}
                                      >
                                        {t.title || t.name}
                                      </DropdownMenuItem>
                                    ))}
                                  {(availableTasks as any[]).filter((t: any) => !(editingItem.taskIds as string[] || []).includes(t.id)).length === 0 && (
                                    <div className="px-2 py-1.5 text-xs text-muted-foreground">No tasks available</div>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </div>
                          {((editingItem.taskIds as string[]) || []).length > 0 && (
                            <div className="space-y-1.5">
                              {((editingItem.taskIds as string[]) || []).map((taskId: string) => {
                                const task = (availableTasks as any[]).find((t: any) => t.id === taskId);
                                const offset = taskLinkOffsetsLocal.find(o => o.taskId === taskId);
                                return (
                                  <div key={taskId} className="space-y-1 py-1 px-2 rounded border bg-card">
                                    <div className="flex items-center justify-between">
                                      <span className="text-xs font-medium">{task?.title || task?.name || taskId}</span>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-5 w-5"
                                        onClick={() => {
                                          const newIds = ((editingItem.taskIds as string[]) || []).filter(id => id !== taskId);
                                          updateItemLinksMutation.mutate({ id: editingItem.id, taskIds: newIds });
                                          patchEditingItem({ ...editingItem, taskIds: newIds });
                                          setTaskLinkOffsetsLocal(prev => prev.filter(o => o.taskId !== taskId));
                                        }}
                                      >
                                        <X className="h-3 w-3" />
                                      </Button>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {/* Whole days. The direction lives in a
                                          separate control, so this holds the
                                          magnitude only. */}
                                      <NumericInput
                                        integer
                                        min={0}
                                        value={Math.abs(offset?.offsetDays ?? 0)}
                                        onCommit={(v) => {
                                          const absVal = Math.max(0, v ?? 0);
                                          const currentDir = (offset?.offsetDays ?? 0) < 0 ? -1 : 1;
                                          const days = currentDir * absVal;
                                          setTaskLinkOffsetsLocal(prev => {
                                            const existing = prev.find(o => o.taskId === taskId);
                                            if (existing) return prev.map(o => o.taskId === taskId ? { ...o, offsetDays: days } : o);
                                            return [...prev, { taskId, offsetDays: days, offsetFrom: "end" as const }];
                                          });
                                        }}
                                        emptyValue={0}
                                        className="flex h-6 w-14 rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/35"
                                        placeholder="0"
                                      />
                                      <span className="text-xs text-muted-foreground">days</span>
                                      <Select
                                        value={(offset?.offsetDays ?? 0) < 0 ? "before" : "after"}
                                        onValueChange={(dir: "before" | "after") => {
                                          const absVal = Math.abs(offset?.offsetDays ?? 0);
                                          const days = dir === "before" ? -absVal : absVal;
                                          setTaskLinkOffsetsLocal(prev => {
                                            const existing = prev.find(o => o.taskId === taskId);
                                            if (existing) return prev.map(o => o.taskId === taskId ? { ...o, offsetDays: days } : o);
                                            return [...prev, { taskId, offsetDays: days, offsetFrom: "end" as const }];
                                          });
                                        }}
                                      >
                                        <SelectTrigger className="h-6 w-20">
                                          <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                          <SelectItem value="before">before</SelectItem>
                                          <SelectItem value="after">after</SelectItem>
                                        </SelectContent>
                                      </Select>
                                      <Select
                                        value={offset?.offsetFrom || "end"}
                                        onValueChange={(value: "start" | "end") => {
                                          setTaskLinkOffsetsLocal(prev => {
                                            const existing = prev.find(o => o.taskId === taskId);
                                            if (existing) return prev.map(o => o.taskId === taskId ? { ...o, offsetFrom: value } : o);
                                            return [...prev, { taskId, offsetDays: offset?.offsetDays ?? 0, offsetFrom: value }];
                                          });
                                        }}
                                      >
                                        <SelectTrigger className="h-6 w-24">
                                          <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                          <SelectItem value="start">start date</SelectItem>
                                          <SelectItem value="end">end date</SelectItem>
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div></Section>
                    )}
              </fieldset>
            )}
          />
        )}
      </div>

      {/* Generic confirmation dialog (replaces native confirm() calls) */}
      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => { if (!o) setConfirmAction(null); }}
        title={confirmAction?.title ?? ""}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel ?? "Confirm"}
        destructive={confirmAction?.destructive}
        onConfirm={() => { confirmAction?.run(); setConfirmAction(null); }}
      />

      <AlertDialog open={showDiscardConfirm} onOpenChange={setShowDiscardConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>
              This will undo every change you've made since you started editing and lock the schedule. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => { editDiscardMutation.mutate(); setShowDiscardConfirm(false); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive"
              data-testid="button-confirm-discard"
            >
              Discard Changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showOfflineConfirm} onOpenChange={setShowOfflineConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Take Schedule Offline?</AlertDialogTitle>
            <AlertDialogDescription>
              This will hide the schedule from external users. They will no longer be able to see it until you bring it back online.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { toggleOnlineMutation.mutate(false); setShowOfflineConfirm(false); }}>
              Take Offline
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Save Template Dialog */}
      <Dialog open={showSaveTemplateDialog} onOpenChange={setShowSaveTemplateDialog}>
        <DialogContent data-testid="dialog-save-template">
          <DialogHeader>
            <DialogTitle>Save Schedule as Template</DialogTitle>
            <DialogDescription>
              Save your current schedule ({scheduleItems.length} items) as a reusable template.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="template-name">Template Name *</Label>
              <Input
                id="template-name"
                value={templateFormData.name}
                onChange={(e) => setTemplateFormData({ ...templateFormData, name: e.target.value })}
                placeholder="e.g., Standard Residential Build"
                data-testid="input-template-name"
              />
            </div>
            <div>
              <Label htmlFor="template-category">Category</Label>
              <Select
                value={templateFormData.category}
                onValueChange={(value) => setTemplateFormData({ ...templateFormData, category: value })}
              >
                <SelectTrigger id="template-category" data-testid="select-template-category">
                  <SelectValue placeholder="Select a category (optional)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="residential">Residential</SelectItem>
                  <SelectItem value="commercial">Commercial</SelectItem>
                  <SelectItem value="renovation">Renovation</SelectItem>
                  <SelectItem value="extension">Extension</SelectItem>
                  <SelectItem value="custom">Custom</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="template-description">Description</Label>
              <Textarea
                id="template-description"
                value={templateFormData.description}
                onChange={(e) => setTemplateFormData({ ...templateFormData, description: e.target.value })}
                placeholder="Describe when to use this template..."
                rows={3}
                data-testid="textarea-template-description"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowSaveTemplateDialog(false);
                setTemplateFormData({ name: "", description: "", category: "" });
              }}
              data-testid="button-cancel-save-template"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!templateFormData.name) {
                  toast({
                    title: "Validation Error",
                    description: "Please enter a template name",
                    variant: "destructive",
                  });
                  return;
                }
                saveTemplateMutation.mutate(templateFormData);
              }}
              disabled={saveTemplateMutation.isPending}
              data-testid="button-save-template"
            >
              {saveTemplateMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : "Save Template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Load Template Dialog */}
      <Dialog
        open={showLoadTemplateDialog}
        onOpenChange={(open) => {
          setShowLoadTemplateDialog(open);
          if (open) {
            // Blank = straight after the last item (or the project's start
            // when the schedule is empty) — the server works it out.
            setLoadTemplateStartDate("");
          }
        }}
      >
        <DialogContent className="max-w-2xl" data-testid="dialog-load-template">
          <DialogHeader>
            <DialogTitle>Load Schedule Template</DialogTitle>
            <DialogDescription>
              The template's items are added after everything already on this schedule.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <label className="text-sm font-medium">Start Date (optional)</label>
              <Input
                type="date"
                value={loadTemplateStartDate}
                onChange={(e) => setLoadTemplateStartDate(e.target.value)}
                data-testid="input-load-template-start-date"
              />
              <p className="text-xs text-muted-foreground">
                Day 1 of the template lands on this date. Leave blank to start the next working day after
                {scheduleItems.length > 0 ? " the last item" : " the project's start"}.
              </p>
            </div>
            {scheduleTemplates.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <p>No templates available.</p>
                <p className="text-sm mt-2">Save your first template using "Save as Template".</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {scheduleTemplates.map((template: any) => (
                  <Card
                    key={template.id}
                    className={`p-4 hover-elevate ${loadTemplateMutation.isPending ? "opacity-50 pointer-events-none cursor-not-allowed" : "cursor-pointer"}`}
                    onClick={() => {
                      if (!loadTemplateMutation.isPending)
                        loadTemplateMutation.mutate({ templateId: template.id, startDate: loadTemplateStartDate || undefined });
                    }}
                    data-testid={`template-card-${template.id}`}
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <h4 className="font-medium">{template.name}</h4>
                          {template.category && (
                            <Badge variant="outline" className="capitalize">
                              {template.category}
                            </Badge>
                          )}
                        </div>
                        {template.description && (
                          <p className="text-sm text-muted-foreground mt-1">
                            {template.description}
                          </p>
                        )}
                        <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                          <span>{template.itemCount ?? template.templateData?.length ?? 0} items</span>
                          {template.createdByName && (
                            <span>Created by {template.createdByName}</span>
                          )}
                        </div>
                      </div>
                      <Upload className="w-4 h-4 text-muted-foreground" />
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowLoadTemplateDialog(false)}
              data-testid="button-cancel-load-template"
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ImportScheduleDialog
        open={showImportDialog}
        onOpenChange={setShowImportDialog}
        mode="project"
        projectId={projectId}
        scheduleId={schedule?.id}
      />

      {schedule?.id && !isTemplate && (
        <BaselineManager
          open={showBaselineDialog}
          onOpenChange={setShowBaselineDialog}
          scheduleId={schedule.id}
          baselines={baselines}
          activeId={activeBaselineId}
          onActivate={setActiveBaselineId}
        />
      )}

      <Dialog open={showWorkingDaysDialog} onOpenChange={setShowWorkingDaysDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Schedule Working Days</DialogTitle>
            <DialogDescription>
              Configure which days are working days and define company holidays.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-6">
            <div className="space-y-3">
              <Label className="text-sm font-medium">Working Days</Label>
              <p className="text-xs text-muted-foreground">Monday to Friday are always working days. Toggle Saturday and Sunday below.</p>
              <div className="flex items-center gap-6">
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox
                    checked={schedule?.includeSaturday ?? false}
                    onCheckedChange={(checked) => {
                      updateWorkingDaysMutation.mutate({
                        includeSaturday: !!checked,
                        includeSunday: schedule?.includeSunday ?? false,
                      });
                    }}
                  />
                  <span className="text-sm">Saturday</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox
                    checked={schedule?.includeSunday ?? false}
                    onCheckedChange={(checked) => {
                      updateWorkingDaysMutation.mutate({
                        includeSaturday: schedule?.includeSaturday ?? false,
                        includeSunday: !!checked,
                      });
                    }}
                  />
                  <span className="text-sm">Sunday</span>
                </label>
              </div>
            </div>

            {companyHolidays.length > 0 && (
              <div className="space-y-2">
                <Label className="text-sm font-medium">Company Non-Working Days</Label>
                <p className="text-xs text-muted-foreground">These apply to all schedules. Manage them in Business Settings.</p>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {companyHolidays.map((day: any) => (
                    <div key={day.id} className="flex items-center gap-2 py-1 px-2 rounded bg-muted/50">
                      <Globe className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                      <span className="text-xs font-medium">{day.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {new Date(day.date).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Holidays and client visibility are about a real job's dates */}
            {!isTemplate && (<>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-medium">Schedule-Specific Non-Working Days</Label>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setNewDay({ name: "", date: "" })}
                  disabled={!!newDay}
                  data-testid="button-add-non-working-day"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  Add Day
                </Button>
              </div>
              {newDay && (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newDay.name.trim() || !newDay.date) return;
                    addNonWorkingDayMutation.mutate(
                      { date: newDay.date, name: newDay.name.trim(), isRecurring: false, scheduleId: schedule?.id },
                      { onSuccess: () => setNewDay(null) },
                    );
                  }}
                >
                  <Input autoFocus value={newDay.name} onChange={(e) => setNewDay({ ...newDay, name: e.target.value })} placeholder="e.g. Site closure" aria-label="Name" className="h-8 min-w-[140px] flex-1 text-sm" data-testid="input-non-working-day-name" />
                  <DatePicker value={newDay.date} onChange={(date) => setNewDay({ ...newDay, date })} triggerClassName="h-8 w-[150px]" data-testid="input-non-working-day-date" />
                  <Button type="submit" size="sm" disabled={!newDay.name.trim() || !newDay.date || addNonWorkingDayMutation.isPending}>Add</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setNewDay(null)}>Cancel</Button>
                </form>
              )}
              {scheduleSpecificDays.length === 0 ? (
                <p className="text-xs text-muted-foreground">No schedule-specific non-working days. Add closures that only apply to this project's schedule.</p>
              ) : (
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {scheduleSpecificDays.map((day: any) => (
                    <div key={day.id} className="flex items-center justify-between py-1.5 px-2 rounded hover-elevate">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium">{day.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {new Date(day.date).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}
                        </span>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => deleteNonWorkingDayMutation.mutate(day.id)}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 pt-3 border-t">
              <Label className="text-sm font-medium">Client Visibility</Label>
              <p className="text-xs text-muted-foreground">
                Override how far ahead clients can see schedule items for this schedule.
                {companySettings?.defaultClientVisibilityWeeks
                  ? ` Company default: ${companySettings.defaultClientVisibilityWeeks} weeks.`
                  : " Company default: show all items."}
                {" "}Leave empty to use the company default.
              </p>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  max={52}
                  placeholder={companySettings?.defaultClientVisibilityWeeks ? `${companySettings.defaultClientVisibilityWeeks} (default)` : "All"}
                  value={schedule?.clientVisibilityWeeks ?? ""}
                  onChange={(e) => {
                    const val = e.target.value === "" ? null : parseInt(e.target.value);
                    updateWorkingDaysMutation.mutate({
                      includeSaturday: schedule?.includeSaturday ?? false,
                      includeSunday: schedule?.includeSunday ?? false,
                      clientVisibilityWeeks: val,
                    });
                  }}
                  className="h-8 w-24 text-sm"
                />
                <span className="text-xs text-muted-foreground">weeks ahead</span>
              </div>
            </div>
            </>)}

            <div className="space-y-3 pt-3 border-t">
              <Label className="text-sm font-medium">Business Auto-Assign</Label>
              <p className="text-xs text-muted-foreground">
                When a task is assigned to the business, automatically apply a Gantt bar colour and set a status.
              </p>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="text-sm text-muted-foreground">Gantt bar colour</Label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={(schedule as any)?.businessAssignColor ?? '#9ca3af'}
                      onChange={(e) => {
                        updateWorkingDaysMutation.mutate({ businessAssignColor: e.target.value });
                      }}
                      className="w-8 h-8 rounded cursor-pointer border border-border bg-transparent p-0.5"
                      title="Pick a colour for business-assigned tasks"
                    />
                    {(schedule as any)?.businessAssignColor && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-xs h-7 px-2 text-muted-foreground"
                        onClick={() => updateWorkingDaysMutation.mutate({ businessAssignColor: null })}
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <Label className="text-sm text-muted-foreground">Auto status</Label>
                  <Select
                    value={schedule?.businessAssignStatus || "none"}
                    onValueChange={(val) => {
                      updateWorkingDaysMutation.mutate({ businessAssignStatus: val === "none" ? null : val });
                    }}
                  >
                    <SelectTrigger className="w-[160px]">
                      <SelectValue placeholder="None" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {statusOptions.map((opt: any) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          <div className="flex items-center gap-2">
                            {opt.color && (
                              <div className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: opt.color }} />
                            )}
                            {opt.label}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Leave Guard Dialog */}
      <Dialog open={showLeaveGuardDialog} onOpenChange={setShowLeaveGuardDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>You're still editing this schedule</DialogTitle>
            <DialogDescription>
              You're in the middle of editing. Would you like to save your changes or discard them before leaving?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                pendingNavigationRef.current = null;
                setShowLeaveGuardDialog(false);
              }}
            >
              Stay on Page
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setShowLeaveGuardDialog(false);
                const target = pendingNavigationRef.current;
                pendingNavigationRef.current = null;
                if (target) {
                  finishEditAndNavigate(target, "discard");
                }
              }}
              data-testid="button-discard-leave"
            >
              Discard & Leave
            </Button>
            <Button
              variant="default"
              onClick={() => {
                setShowLeaveGuardDialog(false);
                const target = pendingNavigationRef.current;
                pendingNavigationRef.current = null;
                if (target) {
                  finishEditAndNavigate(target, "commit");
                }
              }}
              data-testid="button-save-leave"
            >
              Save & Leave
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Floating bulk action bar — list view only */}
      {selecting && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1.5 bg-card border border-border rounded-lg shadow-lg px-3 py-2" data-testid="bulk-action-bar">
          <span className="text-xs font-medium text-muted-foreground mr-1" data-testid="bulk-count">
            {selectedItems.size} selected
          </span>
          <div className="w-px h-4 bg-border" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={bulkStatusMutation.isPending || !selectedItems.size}
                data-testid="button-bulk-status"
              >
                <ChevronUp className="w-3 h-3 mr-1" />
                Set status
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="center" className="min-w-[160px]">
              {statusOptions.map((opt: any) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => bulkStatusMutation.mutate({ itemIds: Array.from(selectedItems), status: opt.value })}
                >
                  <div className="w-2 h-2 rounded-full mr-2 flex-shrink-0" style={{ backgroundColor: opt.color || '#6B7280' }} />
                  {opt.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => {
              bulkDoneMutation.mutate({ itemIds: Array.from(selectedItems), done: !allPickedDone });
            }}
            disabled={bulkDoneMutation.isPending || !selectedItems.size}
            data-testid="button-bulk-toggle-complete"
          >
            <Check className="w-3 h-3 mr-1" />
            {allPickedDone ? 'Mark incomplete' : 'Mark complete'}
          </Button>
          <div className="w-px h-4 bg-border" />
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-destructive"
            onClick={() => {
              if (!projectId && !isTemplate) {
                toast({ title: "Error", description: "No project selected", variant: "destructive" });
                return;
              }
              setConfirmAction({
                title: `Delete ${selectedItems.size} items?`,
                description: "This cannot be undone.",
                confirmLabel: "Delete",
                destructive: true,
                run: () => bulkDeleteMutation.mutate(Array.from(selectedItems)),
              });
            }}
            disabled={bulkDeleteMutation.isPending || locked || !selectedItems.size || (!projectId && !isTemplate)}
            data-testid="button-bulk-delete"
          >
            {bulkDeleteMutation.isPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Trash2 className="w-3 h-3 mr-1" />}
            {bulkDeleteMutation.isPending ? "Deleting..." : "Delete"}
          </Button>
          <div className="w-px h-4 bg-border" />
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={clearSelection}
            aria-label="Stop selecting"
            data-testid="button-clear-selection"
          >
            <X className="w-3 h-3" />
          </Button>
        </div>
      )}
    </ScheduleViewProvider>
  );
}
