import { isRealSplit } from "@shared/timesheetSplits";
import { personName, pickerLabel } from "@/lib/people";
import { usePeople } from "@/hooks/use-people";
import { useState, useEffect, useRef, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useParams } from "wouter";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Plus, Clock, Search, Calendar as CalendarIcon, X, CalendarRange, Download, Upload, ChevronDown, Settings2, Table2, Users2, CalendarDays, ChevronLeft, ChevronRight, Zap, Play, Square, CircleCheck, Trash2, HardHat, MoreHorizontal, Pencil, Copy, Filter, Wallet } from "lucide-react";
import { formatCents, timesheetHours, timesheetTotalExGstCents } from "@shared/money";
import { Button } from "@/components/ui/button";
import { BulkActionBar } from "@/components/BulkActionBar";
import { EmptyState } from "@/components/EmptyState";
import * as XLSX from "xlsx";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { format, startOfWeek, endOfWeek, addWeeks, isWithinInterval, parseISO, eachDayOfInterval, isSameDay, addDays, subWeeks, getDay } from "date-fns";
import { useTimesheetDateFormat, formatTimesheetDate } from "@/hooks/useTimesheetDateFormat";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { TimesheetDialog } from "@/components/TimesheetDialog";
import { RapidApprovalModal } from "@/components/RapidApprovalModal";
import { SubcontractorPODialog } from "@/components/SubcontractorPODialog";
import { TimesheetImportDialog } from "@/components/TimesheetImportDialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProjectSelect } from "@/components/ProjectSelect";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import type { Timesheet, Project, User as UserType, CostCode, CompanySettings } from "@shared/schema";
import { type ColumnDef } from "@tanstack/react-table";
import { type DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable, MoradaTableToolbar, fromColumnDefs, useMoradaTableState,
  type MoradaColumn, type MoradaGroupOption, type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { useWeekStartDay } from "@/hooks/useWeekStartDay";

const TABLE_STORAGE_KEY = "timesheets";
const LEGACY_STORAGE_KEY = "timesheets-column-config-v1";

// Calendar view geometry — shared by the render code and the scroll-to-hour
// effect so the two can never drift apart.
const CAL_START_HOUR = 5;     // 5 am
const CAL_END_HOUR = 22;      // 10 pm
const CAL_HOUR_PX = 64;       // px per hour
const CAL_GUTTER_W = 52;      // px time gutter on the left
const CAL_SCROLL_TO_HOUR = 7; // hour brought into view when the calendar opens

// A display row in the flat table — either a vanilla timesheet or one split
// sub-row from a multi-cost-code timesheet. The parent timesheet `id` is
// always preserved so click handlers and selection still target the real entry.
type TimesheetTableRow = Timesheet & {
  _rowKey: string;
  _isSplitRow?: true;
  _splitCostCodeId?: string;
  _splitDuration?: string;
  _splitTotal?: string;
  _splitIsFirst?: boolean;
  // Collapsed split timesheet: ONE row standing for all its splits.
  _isSplitSummary?: true;
  _splitCostCodeIds?: string[];
  _splitCount?: number;
};

const EXPAND_SPLITS_KEY = "timesheets.expandSplits";


export default function Timesheets({ embedded }: { embedded?: boolean } = {}) {
  const { toast } = useToast();
  const { user } = useAuth();
  const weekStartDay = useWeekStartDay();
  const tsDateFormat = useTimesheetDateFormat();
  const { projectId } = useParams<{ projectId?: string }>();
  const [searchTerm, setSearchTerm] = useState("");
  
  // Permission check for editing timesheets.
  // The `user` object exposes `roleName` (free-text, e.g. "Office Manager",
  // "General Manager", "Admin") — there is no `role` field. We treat any role
  // whose name contains owner/admin/manager as a manager-like role, and we
  // also let through anyone who has the existing approve-timesheets permission.
  const isManagerLikeRole = (roleName?: string | null): boolean => {
    if (!roleName) return false;
    const n = roleName.toLowerCase();
    return n.includes("owner") || n.includes("admin") || n.includes("manager");
  };
  const canEditTimesheet = (timesheet: Timesheet): boolean => {
    if (!user) return false;
    // User can edit their own timesheets
    if (timesheet.userId === user.id) return true;
    // Anyone allowed to approve timesheets can also edit them
    if (canApproveTimesheets) return true;
    // Manager-style roles can edit all timesheets
    if (isManagerLikeRole(user.roleName)) return true;
    return false;
  };
  const [selectedTimesheets, setSelectedTimesheets] = useState<string[]>([]);
  // Single-row delete confirmation (kept at page level so the dialog isn't
  // unmounted when the row's actions menu closes).
  const [deleteCandidateId, setDeleteCandidateId] = useState<string | null>(null);
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [selectedPhases, setSelectedPhases] = useState<string[]>([]);
  const [selectedCostCodes, setSelectedCostCodes] = useState<string[]>([]);
  // Split timesheets show as one row (codes comma-joined) unless expanded —
  // all at once from the toolbar (remembered per browser) or one at a time.
  const [expandAllSplits, setExpandAllSplits] = useState<boolean>(() => {
    try { return localStorage.getItem(EXPAND_SPLITS_KEY) === "1"; } catch { return false; }
  });
  const [expandedSplitIds, setExpandedSplitIds] = useState<Set<string>>(() => new Set());
  const toggleExpandAllSplits = () => {
    setExpandAllSplits((prev) => {
      const next = !prev;
      try { localStorage.setItem(EXPAND_SPLITS_KEY, next ? "1" : "0"); } catch { /* storage blocked */ }
      return next;
    });
    setExpandedSplitIds(new Set());
  };
  const toggleSplitRow = (id: string) => {
    setExpandedSplitIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  // In expand-all mode the per-row set holds the ones the user CLOSED.
  const isSplitExpanded = (id: string) => expandAllSplits !== expandedSplitIds.has(id);
  const [showInvoicedOnly, setShowInvoicedOnly] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isRapidApprovalOpen, setIsRapidApprovalOpen] = useState(false);
  const [isSubPODialogOpen, setIsSubPODialogOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [selectedTimesheet, setSelectedTimesheet] = useState<Timesheet | undefined>();
  const [dateRangeType, setDateRangeType] = useState<string>("all");
  const [customStartDate, setCustomStartDate] = useState<Date | undefined>();
  const [customEndDate, setCustomEndDate] = useState<Date | undefined>();
  
  // View state: table, weekly, calendar — restored from the URL (?view=&week=)
  // so a refresh or shared link lands on the same view and week.
  const [activeView, setActiveView] = useState<"table" | "weekly" | "calendar">(() => {
    if (!embedded) {
      const v = new URLSearchParams(window.location.search).get("view");
      if (v === "weekly" || v === "calendar" || v === "table") return v;
    }
    return "table";
  });
  const initialWeekFromUrl = (): Date => {
    if (!embedded) {
      const w = new URLSearchParams(window.location.search).get("week");
      if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) {
        const d = parseISO(w);
        if (!isNaN(d.getTime())) return startOfWeek(d, { weekStartsOn: weekStartDay });
      }
    }
    return startOfWeek(new Date(), { weekStartsOn: weekStartDay });
  };

  // Ref to the main content scroll container — used to jump to 7 am when calendar opens
  const contentScrollRef = useRef<HTMLDivElement>(null);
  // Calendar sticky-header refs: nav row + day-header row. Their combined
  // height is measured (not hardcoded) for the scroll offset and for pinning
  // block labels while a block is partially scrolled out of view.
  const calNavRef = useRef<HTMLDivElement>(null);
  const calHeadersRef = useRef<HTMLDivElement>(null);
  const calGridRef = useRef<HTMLDivElement>(null);
  const [calStickyOffset, setCalStickyOffset] = useState(88);
  // Re-render each minute while the calendar is open so the now-line moves.
  const [nowTick, setNowTick] = useState(() => new Date());
  
  // Weekly view state
  const [weeklyViewDate, setWeeklyViewDate] = useState<Date>(initialWeekFromUrl);

  // Calendar view state
  const [calendarWeek, setCalendarWeek] = useState<Date>(initialWeekFromUrl);

  // Reflect view + week back into the URL (replaceState — no nav churn).
  useEffect(() => {
    if (embedded) return;
    const params = new URLSearchParams(window.location.search);
    if (activeView === "table") params.delete("view");
    else params.set("view", activeView);
    const week = activeView === "weekly" ? weeklyViewDate : activeView === "calendar" ? calendarWeek : null;
    if (week) params.set("week", format(week, "yyyy-MM-dd"));
    else params.delete("week");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [embedded, activeView, weeklyViewDate, calendarWeek]);

  // Clock-in state
  const [isClockInOpen, setIsClockInOpen] = useState(false);
  const [clockInProjectId, setClockInProjectId] = useState<string>("");
  const [clockInCostCodeId, setClockInCostCodeId] = useState<string>("");
  const [elapsedTime, setElapsedTime] = useState<string>("00:00:00");

  // (Sort, column visibility, ordering, sizing handled by DataTable.)

  // Server-side fetch window. Weekly/calendar only need the visible week, and
  // the table only needs its active date filter — fetching the full history on
  // every visit paid a Neon round trip for years of rows. A ±1 day buffer
  // covers overnight spillover and legacy rows stored at non-UTC midnights;
  // the precise per-view filtering below stays client-side.
  const fetchRange = ((): { start: Date; end: Date } | null => {
    if (activeView === "weekly") return { start: weeklyViewDate, end: addDays(weeklyViewDate, 6) };
    if (activeView === "calendar") return { start: calendarWeek, end: addDays(calendarWeek, 6) };
    const now = new Date();
    if (dateRangeType === "this-week") {
      return { start: startOfWeek(now, { weekStartsOn: weekStartDay }), end: endOfWeek(now, { weekStartsOn: weekStartDay }) };
    }
    if (dateRangeType === "last-week") {
      const lastWeek = addWeeks(now, -1);
      return { start: startOfWeek(lastWeek, { weekStartsOn: weekStartDay }), end: endOfWeek(lastWeek, { weekStartsOn: weekStartDay }) };
    }
    if (dateRangeType === "custom" && customStartDate && customEndDate) {
      return { start: customStartDate, end: customEndDate };
    }
    return null; // table view, "All Time"
  })();
  const rangeQueryString = fetchRange
    ? `?startDate=${format(addDays(fetchRange.start, -1), "yyyy-MM-dd")}&endDate=${format(addDays(fetchRange.end, 1), "yyyy-MM-dd")}`
    : "";

  // Fetch timesheets - project-specific or all
  const { data: timesheets = [], isLoading: loadingTimesheets } = useQuery<Timesheet[]>({
    queryKey: projectId ? ["/api/projects", projectId, "timesheets"] : ["/api/timesheets", rangeQueryString],
    queryFn: async () => {
      const url = projectId
        ? `/api/projects/${projectId}/timesheets`
        : `/api/timesheets${rangeQueryString}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch timesheets");
      return res.json();
    },
    // Keep the previous week's rows on screen while the next range loads —
    // never flash an empty state during the round trip.
    placeholderData: (prev) => prev,
  });

  // Fetch projects for filter
  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  // Fetch users for filter
  // The user filter: staff A–Z (you first), archived staff collapsed below.
  const filterPeople = usePeople();
  const [showArchivedInFilter, setShowArchivedInFilter] = useState(false);

  const { data: users = [] } = useQuery<UserType[]>({
    queryKey: ["/api/users"],
  });

  // Archived team members are left out of `users` (filters, pickers), but their
  // past timesheets still need a name.
  const { data: allUsersInclArchived = [] } = useQuery<UserType[]>({
    queryKey: ["/api/users?status=all"],
  });

  // Fetch cost codes for display
  const { data: costCodes = [] } = useQuery<CostCode[]>({
    queryKey: ["/api/cost-codes"],
  });

  // Fetch company settings for brand colour fallback
  const { data: companySettings } = useQuery<CompanySettings>({
    queryKey: ["/api/company-settings"],
  });

  const { data: canApproveTimesheets = false } = useQuery<boolean>({
    queryKey: ["/api/user/can-approve-timesheets"],
  });

  const { data: canViewTimesheetRates = false } = useQuery<boolean>({
    queryKey: ["/api/user/can-view-timesheet-rates"],
  });

  // Fetch active timesheet for clock-in/out
  const { data: activeTimesheet } = useQuery<Timesheet | null>({
    queryKey: ["/api/timesheets/active"],
  });

  // ── Bulk "allocate to allowance" ─────────────────────────────────────────
  // Allowances belong to a project, so the action needs the selection to sit
  // on exactly one project; the button is disabled otherwise.
  const [isAllocateAllowanceOpen, setIsAllocateAllowanceOpen] = useState(false);
  const [allocateAllowanceId, setAllocateAllowanceId] = useState<string>("");
  const selectedTsObjects = timesheets.filter((ts) => selectedTimesheets.includes(ts.id));
  const selectedTsProjectIds = Array.from(
    new Set(selectedTsObjects.map((ts) => ts.projectId).filter(Boolean))
  ) as string[];
  const allocateProjectId = selectedTsProjectIds.length === 1 ? selectedTsProjectIds[0] : null;

  const { data: allocateAllowances = [], isLoading: loadingAllowances } = useQuery<any[]>({
    queryKey: ["/api/projects", allocateProjectId, "allowances"],
    enabled: isAllocateAllowanceOpen && !!allocateProjectId,
  });

  const allocateAllowanceMutation = useMutation({
    mutationFn: (data: { estimateItemId: string; projectId: string; timesheetIds: string[] }) =>
      apiRequest("/api/timesheet-allowances/bulk", "POST", data) as Promise<{
        allocated: number;
        skippedAlreadyAllocated: number;
        skippedWrongProject: number;
      }>,
    onSuccess: (result) => {
      const skipped: string[] = [];
      if (result.skippedAlreadyAllocated > 0) skipped.push(`${result.skippedAlreadyAllocated} already allocated`);
      if (result.skippedWrongProject > 0) skipped.push(`${result.skippedWrongProject} on another project`);
      toast({
        title: `${result.allocated} timesheet${result.allocated === 1 ? "" : "s"} allocated to allowance`,
        description: skipped.length > 0 ? `Skipped: ${skipped.join(", ")}` : undefined,
      });
      setIsAllocateAllowanceOpen(false);
      setAllocateAllowanceId("");
      setSelectedTimesheets([]);
      if (allocateProjectId) {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", allocateProjectId, "allowances"] });
      }
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to allocate to allowance",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Calculate elapsed time for active timesheet
  useEffect(() => {
    if (activeTimesheet?.clockInTime) {
      const updateElapsed = () => {
        const now = new Date();
        const clockIn = new Date(activeTimesheet.clockInTime!);
        const diffMs = now.getTime() - clockIn.getTime();
        
        const hours = Math.floor(diffMs / (1000 * 60 * 60));
        const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diffMs % (1000 * 60)) / 1000);
        
        setElapsedTime(
          `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
        );
      };

      updateElapsed();
      const interval = setInterval(updateElapsed, 1000);
      return () => clearInterval(interval);
    } else {
      setElapsedTime("00:00:00");
    }
  }, [activeTimesheet?.clockInTime]);

  // Keep the measured sticky-header height current (the day-header row grows
  // when per-user lane labels render, so it can change with the visible week).
  useEffect(() => {
    if (activeView !== "calendar") return;
    const sticky =
      (calNavRef.current?.offsetHeight || 44) + (calHeadersRef.current?.offsetHeight || 44);
    setCalStickyOffset(sticky);
  });

  // When the calendar opens, scroll so CAL_SCROLL_TO_HOUR sits at the top of
  // the visible grid area (below the sticky headers).
  useEffect(() => {
    if (activeView !== "calendar") return;
    const sc = contentScrollRef.current;
    const grid = calGridRef.current;
    const sticky =
      (calNavRef.current?.offsetHeight || 44) + (calHeadersRef.current?.offsetHeight || 44);
    if (sc && grid) {
      const gridTop =
        grid.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
      sc.scrollTop = gridTop - sticky + (CAL_SCROLL_TO_HOUR - CAL_START_HOUR) * CAL_HOUR_PX;
    }
  }, [activeView]);

  // Minute tick for the calendar's current-time line
  useEffect(() => {
    if (activeView !== "calendar") return;
    setNowTick(new Date());
    const t = setInterval(() => setNowTick(new Date()), 60_000);
    return () => clearInterval(t);
  }, [activeView]);

  // Clock-in mutation
  const clockInMutation = useMutation({
    mutationFn: async () => {
      if (!clockInProjectId) {
        throw new Error("Please select a project");
      }
      return apiRequest("/api/timesheets/clock-in", "POST", {
        projectId: clockInProjectId,
        costCodeId: clockInCostCodeId || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] });
      toast({
        title: "Clocked In",
        description: "Timer started successfully",
      });
      setIsClockInOpen(false);
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to clock in",
        variant: "destructive",
      });
    },
  });

  // Clock-out mutation
  const clockOutMutation = useMutation({
    mutationFn: async () => {
      if (!activeTimesheet) {
        throw new Error("No active timesheet");
      }
      return apiRequest("/api/timesheets/clock-out", "POST", {
        timesheetId: activeTimesheet.id,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "timesheets"] });
      }
      toast({
        title: "Clocked Out",
        description: "Timer stopped successfully",
      });
      setClockInProjectId("");
      setClockInCostCodeId("");
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to clock out",
        variant: "destructive",
      });
    },
  });

  // Status workflow mutations — must match the fetch query's key exactly
  // (including the range segment) or the optimistic update misses the cache.
  const tsQueryKey = projectId ? ["/api/projects", projectId, "timesheets"] : ["/api/timesheets", rangeQueryString];

  // Bulk edit (rate / cost code / project). Each field has a "change" tick so
  // "leave as is" and "clear" aren't confused.
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkEdit, setBulkEdit] = useState<{
    rateOn: boolean; rate: string; costOn: boolean; costCodeId: string; projectOn: boolean; projectId: string;
  }>({ rateOn: false, rate: "", costOn: false, costCodeId: "", projectOn: false, projectId: "" });
  const submitBulkEdit = () => {
    const fields: Record<string, unknown> = {};
    if (bulkEdit.rateOn) fields.hourlyRate = bulkEdit.rate === "" ? 0 : Number(bulkEdit.rate);
    if (bulkEdit.costOn) fields.costCodeId = bulkEdit.costCodeId || null;
    if (bulkEdit.projectOn) fields.projectId = bulkEdit.projectId && bulkEdit.projectId !== "none" ? bulkEdit.projectId : null;
    if (Object.keys(fields).length === 0) return;
    bulkActionMutation.mutate({ ids: selectedTimesheets, action: "edit", fields });
  };

  const bulkActionMutation = useMutation({
    mutationFn: (data: { ids: string[]; action: string; status?: string; fields?: Record<string, unknown> }) =>
      apiRequest("/api/timesheets/bulk-action", "POST", data),
    onMutate: async (variables) => {
      // Optimistically update the cache so the UI responds immediately
      await queryClient.cancelQueries({ queryKey: tsQueryKey });
      const previous = queryClient.getQueryData<Timesheet[]>(tsQueryKey);
      queryClient.setQueryData<Timesheet[]>(tsQueryKey, (old) => {
        if (!old) return old;
        const idSet = new Set(variables.ids);
        if (variables.action === "delete") {
          return old.filter((ts) => !idSet.has(ts.id));
        }
        if (variables.action === "changeStatus" && variables.status) {
          return old.map((ts) =>
            idSet.has(ts.id) ? { ...ts, status: variables.status as string } : ts
          );
        }
        return old;
      });
      return { previous };
    },
    onSuccess: (result: { success: number; errors: string[]; skippedSplitCostCode?: number }, variables) => {
      setSelectedTimesheets([]);
      setBulkEditOpen(false);
      const actionLabels: Record<string, string> = {
        changeStatus: "updated",
        delete: "deleted",
        edit: "updated",
      };
      const notes: string[] = [];
      if (result.errors?.length > 0) notes.push(`${result.errors.length} failed`);
      if (result.skippedSplitCostCode) {
        notes.push(`cost code left alone on ${result.skippedSplitCostCode} split timesheet${result.skippedSplitCostCode === 1 ? "" : "s"}`);
      }
      toast({
        title: `${result.success} timesheet${result.success !== 1 ? "s" : ""} ${actionLabels[variables.action] || "updated"}`,
        description: notes.length ? notes.join(" · ") : undefined,
      });
    },
    onError: (err: any, _variables, context: any) => {
      // Roll back optimistic update on failure
      if (context?.previous !== undefined) {
        queryClient.setQueryData(tsQueryKey, context.previous);
      }
      toast({
        title: "Bulk action failed",
        description: err?.payload?.error || undefined,
        variant: "destructive",
      });
    },
    onSettled: () => {
      // Always refetch to sync with server truth
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets/subcontractor/awaiting-po"] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "timesheets"] });
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "labour-hours-budget"] });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
    },
  });

  // Duplicate a single timesheet — copies the source's fields onto today's
  // date as a fresh submitted entry, then opens the dialog on the new entry
  // so the user can adjust before saving.
  const duplicateMutation = useMutation({
    mutationFn: async (source: Timesheet) => {
      const sourceSplits = ((source as any).costCodeSplits as any[] | undefined) || [];
      const isSplit = sourceSplits.length > 0;
      const payload = {
        projectId: source.projectId,
        userId: source.userId,
        costCodeId: isSplit ? null : source.costCodeId,
        // Date-only string — the server normalises to midnight in the company TZ
        date: format(new Date(), "yyyy-MM-dd"),
        startTime: source.startTime || "",
        endTime: source.endTime || "",
        duration: source.duration || "0",
        breakDuration: source.breakDuration || "0",
        breakStartTime: source.breakStartTime || "",
        breakEndTime: source.breakEndTime || "",
        hourlyRate: source.hourlyRate || "0",
        // Carry total over so the duplicate has the same hours/$ as the source
        total: source.total || "0",
        description: source.description || "",
        labels: Array.isArray(source.labels) ? (source.labels as string[]) : [],
        status: "submitted",
      };
      const created = (await apiRequest("/api/timesheets", "POST", payload)) as Timesheet;
      // Mirror the dialog's convention: every timesheet carries cost-code rows —
      // split entries get all their splits, plain entries get a single row.
      const splits = isSplit
        ? sourceSplits.map((s) => ({
            costCodeId: s.costCodeId,
            duration: s.duration?.toString() ?? "0",
            hourlyRate: s.hourlyRate?.toString() ?? "0",
            total: s.total?.toString() ?? "0",
          }))
        : [{
            costCodeId: source.costCodeId,
            duration: source.duration || "0",
            hourlyRate: source.hourlyRate || "0",
            total: source.total || "0",
          }];
      await apiRequest(`/api/timesheets/${created.id}/cost-codes`, "PUT", { splits });
      return created;
    },
    onSuccess: (newTs) => {
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "timesheets"] });
      }
      toast({
        title: "Timesheet duplicated",
        description: "New entry created for today.",
      });
      setSelectedTimesheet(newTs);
      setIsDialogOpen(true);
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to duplicate timesheet",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Clear the "Awaiting PO" state from a timesheet so it stops appearing
  // in the Generate Subcontractor PO modal.
  const clearPoStatusMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/timesheets/${id}`, "PATCH", { poStatus: null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets/subcontractor/awaiting-po"] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "timesheets"] });
      }
      toast({ title: "Removed from PO queue" });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to remove PO status",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Get date range based on selection
  const getDateRange = (): { start: Date; end: Date } | null => {
    const now = new Date();
    
    switch (dateRangeType) {
      case "this-week":
        return {
          start: startOfWeek(now, { weekStartsOn: weekStartDay }),
          end: endOfWeek(now, { weekStartsOn: weekStartDay }),
        };
      case "last-week":
        const lastWeek = addWeeks(now, -1);
        return {
          start: startOfWeek(lastWeek, { weekStartsOn: weekStartDay }),
          end: endOfWeek(lastWeek, { weekStartsOn: weekStartDay }),
        };
      case "custom":
        if (customStartDate && customEndDate) {
          return { start: customStartDate, end: customEndDate };
        }
        return null;
      default:
        return null;
    }
  };

  const getProjectName = (pId: string | null) => {
    if (!pId) return "Business";
    const project = projects.find((p) => p.id === pId);
    return project?.name || "Unknown Project";
  };

  const isValidHex = (hex: string): boolean => /^#[0-9A-Fa-f]{6}$/.test(hex);

  const hexToRgba = (hex: string, alpha: number): string => {
    if (!isValidHex(hex)) return `rgba(100,116,139,${alpha})`;
    const clean = hex.replace("#", "");
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  };

  const getProjectColor = (pId: string | null): string | null => {
    if (pId) {
      const project = projects.find((p) => p.id === pId);
      if (project?.color && isValidHex(project.color)) return project.color;
    }
    const brand = companySettings?.brandColor;
    if (brand && isValidHex(brand)) return brand;
    return null;
  };

  const getUserName = (userId: string) => {
    const u = users.find((usr) => usr.id === userId) ?? allUsersInclArchived.find((usr) => usr.id === userId);
    return u ? `${u.firstName} ${u.lastName}`.trim() || u.username : "Unknown User";
  };

  // Subcontractors are costed through their bills; their timesheets are
  // hours only, so rate and total read "—" instead of a misleading figure.
  const isSubbieUser = (userId: string) => {
    const u = users.find((usr) => usr.id === userId) ?? allUsersInclArchived.find((usr) => usr.id === userId);
    return (u as { isSubcontractor?: boolean } | undefined)?.isSubcontractor === true;
  };

  const getCostCodeName = (costCodeId: string | null) => {
    if (!costCodeId) return "-";
    const costCode = costCodes.find((c) => c.id === costCodeId);
    return costCode ? costCode.title : "-";
  };

  const formatDuration = (hours: number | null) => {
    if (!hours) return "0:00";
    const h = Math.floor(hours);
    const m = Math.round((hours - h) * 60);
    return `${h}:${m.toString().padStart(2, '0')}`;
  };

  const getNetHours = (timesheet: Timesheet): number => {
    return parseFloat(timesheet.duration) || 0;
  };

  // Filter timesheets
  const getProjectPhase = (projId: string | null): string => {
    if (!projId) return "business";
    const project = projects.find((p) => p.id === projId);
    return project?.currentSystemPhase || "lead";
  };

  const filteredTimesheets = timesheets.filter((timesheet) => {
    const matchesSearch = searchTerm === "" || 
      timesheet.description?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesProject = !projectId && selectedProjects.length > 0 
      ? selectedProjects.includes(timesheet.projectId || "business") 
      : true;
    const matchesUser = selectedUsers.length > 0 
      ? selectedUsers.includes(timesheet.userId) 
      : true;
    const matchesStatus = selectedStatuses.length > 0 
      ? selectedStatuses.includes(timesheet.status) 
      : true;
    const matchesPhase = selectedPhases.length > 0 
      ? selectedPhases.includes(getProjectPhase(timesheet.projectId)) 
      : true;
    const matchesCostCode = selectedCostCodes.length > 0 
      ? selectedCostCodes.includes(timesheet.costCodeId || "") ||
        ((timesheet as any).costCodeSplits as any[] || []).some((s: any) => selectedCostCodes.includes(s.costCodeId || ""))
      : true;
    const matchesInvoiced = !showInvoicedOnly || timesheet.invoiced;

    // Date range filter
    const dateRange = getDateRange();
    const matchesDateRange = !dateRange || isWithinInterval(parseISO(timesheet.date as unknown as string), {
      start: dateRange.start,
      end: dateRange.end,
    });

    return matchesSearch && matchesProject && matchesUser && matchesStatus && matchesPhase && matchesCostCode && matchesInvoiced && matchesDateRange;
  });

  // Expand split timesheets into per-split display rows
  const tableRows = useMemo<TimesheetTableRow[]>(() => {
    const rows: TimesheetTableRow[] = [];
    for (const ts of filteredTimesheets) {
      const splits = (ts as any).costCodeSplits as any[] | undefined;
      // One rate per timesheet: money always comes from the timesheet itself
      // (hours × its rate), never from a split's own stored total — a stale
      // split once showed $3,775 here for a $25 entry.
      const rate = parseFloat(String(ts.hourlyRate ?? "0")) || 0;
      if (isRealSplit(splits) && !isSplitExpanded(ts.id)) {
        rows.push({
          ...ts,
          _rowKey: `timesheet-${ts.id}`,
          _isSplitSummary: true,
          _splitCostCodeIds: splits!.map((sp) => sp.costCodeId || ""),
          _splitCount: splits!.length,
          _splitDuration: String(ts.duration ?? "0"),
          _splitTotal: String(ts.total ?? "0"),
        });
      } else if (isRealSplit(splits)) {
        splits!.forEach((split, idx) => {
          const hrs = parseFloat(split.duration ?? "0") || 0;
          rows.push({
            ...ts,
            _rowKey: `${ts.id}-split-${idx}`,
            _isSplitRow: true,
            _splitCostCodeId: split.costCodeId || "",
            _splitDuration: hrs.toString(),
            _splitTotal: (hrs * rate).toFixed(2),
            _splitIsFirst: idx === 0,
            _splitCount: splits!.length,
          });
        });
      } else {
        // No split, or the single legacy mirror row: a plain row, no arrow.
        // Fall back to the mirror's cost code when the timesheet has none.
        const mirrorCode = splits?.length === 1 ? splits[0].costCodeId : null;
        rows.push({
          ...ts,
          costCodeId: ts.costCodeId || mirrorCode || ts.costCodeId,
          _rowKey: `timesheet-${ts.id}`,
        });
      }
    }
    return rows;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredTimesheets, expandAllSplits, expandedSplitIds]);

  // Get current project if in project context
  const currentProject = projectId ? projects.find(p => p.id === projectId) : null;

  const pendingTimesheets = timesheets.filter(ts => ts.status === "submitted");

  // Weekly view calculations
  const weekDays = eachDayOfInterval({
    start: weeklyViewDate,
    end: addDays(weeklyViewDate, 6)
  });

  // Get weekly summary data grouped by user
  const getWeeklySummary = () => {
    const weekEnd = addDays(weeklyViewDate, 6);
    const weekTimesheets = timesheets.filter(ts => {
      const tsDate = new Date(ts.date);
      return tsDate >= weeklyViewDate && tsDate <= weekEnd;
    });

    // Group by user
    const userMap = new Map<string, { userId: string; userName: string; dailyHours: Map<string, number>; totalHours: number }>();
    
    weekTimesheets.forEach(ts => {
      const userId = ts.userId;
      const userName = getUserName(userId);
      const tsDate = format(new Date(ts.date), "yyyy-MM-dd");
      // `duration` is already net of break (the dialog stores (end−start)−break),
      // so don't subtract breakDuration again — that made Weekly disagree with
      // the table for any entry with a logged break.
      const netHours = getNetHours(ts);

      if (!userMap.has(userId)) {
        userMap.set(userId, {
          userId,
          userName,
          dailyHours: new Map(),
          totalHours: 0
        });
      }

      const user = userMap.get(userId)!;
      const currentDayHours = user.dailyHours.get(tsDate) || 0;
      user.dailyHours.set(tsDate, currentDayHours + netHours);
      user.totalHours += netHours;
    });

    return Array.from(userMap.values()).sort((a, b) => a.userName.localeCompare(b.userName));
  };

  const weeklySummary = getWeeklySummary();

  // Rolled-up active-filter count + clear-all helper for the Filters popover
  const activeFilterCount =
    selectedProjects.length +
    selectedUsers.length +
    selectedStatuses.length +
    selectedCostCodes.length +
    selectedPhases.length +
    (dateRangeType !== "all" ? 1 : 0);
  const clearAllFilters = () => {
    setSelectedProjects([]);
    setSelectedUsers([]);
    setSelectedStatuses([]);
    setSelectedCostCodes([]);
    setSelectedPhases([]);
    setDateRangeType("all");
    setCustomStartDate(undefined);
    setCustomEndDate(undefined);
  };

  // Export timesheets to Excel
  const handleExport = () => {
    // Column set mirrors the table: cost code + labels included, one net-hours
    // column ("duration" is already net of break), and rate/total only for
    // users with the rates permission.
    const exportData = filteredTimesheets.map((timesheet) => {
      const splits = ((timesheet as any).costCodeSplits as any[] | undefined) || [];
      const costCodeNames = splits.length > 1
        ? splits.map((s) => getCostCodeName(s.costCodeId)).filter((n) => n !== "-").join(", ")
        : getCostCodeName(timesheet.costCodeId);
      const row: Record<string, string> = {
        Date: format(new Date(timesheet.date), "dd/MM/yyyy"),
        User: getUserName(timesheet.userId),
        Project: getProjectName(timesheet.projectId),
        "Cost Code": costCodeNames || "-",
        "Start Time": timesheet.startTime || "-",
        "End Time": timesheet.endTime || "-",
        "Break (hrs)": timesheet.breakDuration ? parseFloat(timesheet.breakDuration).toFixed(2) : "0.00",
        "Hours (net)": getNetHours(timesheet).toFixed(2),
      };
      if (canViewTimesheetRates) {
        row["Hourly Rate"] = `$${parseFloat(timesheet.hourlyRate || "0").toFixed(2)}`;
        row["Total"] = `$${parseFloat(timesheet.total || "0").toFixed(2)}`;
      }
      row["Labels"] = Array.isArray(timesheet.labels) && (timesheet.labels as string[]).length > 0
        ? (timesheet.labels as string[]).join(", ")
        : "-";
      row["Status"] = timesheet.status.charAt(0).toUpperCase() + timesheet.status.slice(1);
      row["Invoiced"] = timesheet.invoiced ? "Yes" : "No";
      row["Description"] = timesheet.description || "-";
      return row;
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Timesheets");

    // Column widths keyed by header so they can never drift from the columns
    const widthByHeader: Record<string, number> = {
      Date: 12, User: 20, Project: 25, "Cost Code": 22,
      "Start Time": 12, "End Time": 12, "Break (hrs)": 12, "Hours (net)": 12,
      "Hourly Rate": 14, Total: 12, Labels: 20, Status: 12, Invoiced: 10, Description: 40,
    };
    const headers = exportData.length > 0 ? Object.keys(exportData[0]) : [];
    worksheet["!cols"] = headers.map((h) => ({ wch: widthByHeader[h] ?? 14 }));

    const fileName = currentProject
      ? `${currentProject.name}_Timesheets_${format(new Date(), "yyyy-MM-dd")}.xlsx`
      : `Timesheets_${format(new Date(), "yyyy-MM-dd")}.xlsx`;

    XLSX.writeFile(workbook, fileName);

    toast({
      title: "Export successful",
      description: `Exported ${filteredTimesheets.length} timesheets to ${fileName}`,
    });
  };

  // ── DataTable column defs ────────────────────────────────────────────────
  const toggleSelect = (id: string) => {
    setSelectedTimesheets((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    );
  };

  const timesheetColumns = useMemo<ColumnDef<TimesheetTableRow, unknown>[]>(() => {
    const cols: (ColumnDef<TimesheetTableRow, unknown> & { meta?: DataTableColumnMeta })[] = [
      {
        id: "select",
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
        size: 36,
        minSize: 36,
        maxSize: 36,
        meta: { defaultWidth: 36, pinned: true, align: "center" },
        header: () => (
          <div className="flex items-center justify-center w-full">
            <Checkbox
              checked={
                filteredTimesheets.length > 0 &&
                selectedTimesheets.length === filteredTimesheets.length
              }
              onCheckedChange={(checked) => {
                if (checked) setSelectedTimesheets(filteredTimesheets.map((t) => t.id));
                else setSelectedTimesheets([]);
              }}
              className="h-3.5 w-3.5"
              data-testid="checkbox-select-all"
            />
          </div>
        ),
        cell: ({ row }) => (
          <div
            className="flex items-center justify-center w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <Checkbox
              checked={selectedTimesheets.includes(row.original.id)}
              onCheckedChange={() => toggleSelect(row.original.id)}
              className="h-3.5 w-3.5"
              data-testid={`checkbox-row-${row.original.id}`}
            />
          </div>
        ),
      },
      {
        id: "date",
        accessorFn: (t) => new Date(t.date as unknown as string).getTime(),
        // Secondary sort by startTime in the same direction as the date sort,
        // so "oldest at bottom" and "earliest time at bottom" stay consistent.
        sortingFn: (rowA, rowB, columnId) => {
          const dateA = rowA.getValue<number>(columnId);
          const dateB = rowB.getValue<number>(columnId);
          if (dateA !== dateB) return dateA - dateB;
          const timeA = rowA.original.startTime || "";
          const timeB = rowB.original.startTime || "";
          return timeA.localeCompare(timeB);
        },
        header: "Date",
        meta: { headerLabel: "Date", defaultWidth: 70 },
        cell: ({ row }) => {
          const t = row.original;
          if (t._isSplitRow && !t._splitIsFirst) {
            return <span className="text-table truncate text-muted-foreground/30">—</span>;
          }
          return (
            <span className="text-table font-medium truncate">
              {formatTimesheetDate(t.date, tsDateFormat)}
            </span>
          );
        },
      },
      {
        id: "user",
        accessorFn: (t) => getUserName(t.userId),
        header: "User",
        meta: { headerLabel: "User", defaultWidth: 100 },
        cell: ({ row }) => {
          const t = row.original;
          if (t._isSplitRow && !t._splitIsFirst) {
            return <span className="text-table truncate text-muted-foreground/30">—</span>;
          }
          return (
            <span className="flex items-center gap-1 min-w-0">
              <span className="text-table truncate">{getUserName(t.userId)}</span>
              {isSubbieUser(t.userId) && (
                <span
                  className="shrink-0 text-[10px] leading-none px-1 py-0.5 rounded bg-muted text-muted-foreground"
                  title="Subcontractor — costed through their bills"
                  data-testid={`badge-subbie-${t.id}`}
                >
                  Subbie
                </span>
              )}
            </span>
          );
        },
      },
      {
        id: "project",
        accessorFn: (t) => getProjectName(t.projectId),
        header: "Project",
        meta: { headerLabel: "Project", defaultWidth: 140, defaultHidden: true },
        cell: ({ row }) => {
          const t = row.original;
          if (t._isSplitRow && !t._splitIsFirst) {
            return <span className="text-table truncate text-muted-foreground/30">—</span>;
          }
          const projColor = getProjectColor(t.projectId);
          const name = getProjectName(t.projectId);
          return (
            <span
              className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded text-table truncate max-w-full text-foreground"
              style={
                projColor
                  ? { backgroundColor: hexToRgba(projColor, 0.15), borderLeft: `2px solid ${projColor}` }
                  : { backgroundColor: "hsl(var(--muted))", borderLeft: "2px solid hsl(var(--border))" }
              }
              title={name}
            >
              <span className="truncate">{name}</span>
            </span>
          );
        },
      },
      {
        id: "costCode",
        accessorFn: (t) =>
          t._isSplitSummary
            ? (t._splitCostCodeIds || []).map(getCostCodeName).join(", ")
            : getCostCodeName(t._splitCostCodeId ?? t.costCodeId),
        header: "Cost Code",
        meta: { headerLabel: "Cost Code", defaultWidth: 100 },
        cell: ({ row }) => {
          const t = row.original;
          // Split timesheets get an arrow: on the collapsed row, or on the
          // first of its expanded rows. Clicking it never opens the dialog.
          const showToggle = t._isSplitSummary || (t._isSplitRow && t._splitIsFirst);
          const toggle = showToggle ? (
            <button
              type="button"
              className="shrink-0 h-4 w-4 -ml-0.5 rounded hover:bg-muted flex items-center justify-center"
              onClick={(e) => { e.stopPropagation(); toggleSplitRow(t.id); }}
              title={t._isSplitSummary ? `Show ${t._splitCount} split rows` : "Show as one row"}
              aria-label={t._isSplitSummary ? "Expand split" : "Collapse split"}
              data-testid={`button-toggle-split-${t.id}`}
            >
              {t._isSplitSummary
                ? <ChevronRight className="h-3 w-3 text-muted-foreground" />
                : <ChevronDown className="h-3 w-3 text-muted-foreground" />}
            </button>
          ) : null;
          if (t._isSplitSummary) {
            const ids = t._splitCostCodeIds || [];
            const title = ids.map(getCostCodeName).join(", ");
            return (
              <span className="flex items-center gap-1 min-w-0" title={title}>
                {toggle}
                <span className="text-table truncate text-muted-foreground">
                  {ids.map((id, i) => (
                    <span key={`${id}-${i}`}>
                      {i > 0 && ", "}
                      <span className={selectedCostCodes.includes(id) ? "text-foreground font-semibold" : undefined}>
                        {getCostCodeName(id)}
                      </span>
                    </span>
                  ))}
                </span>
              </span>
            );
          }
          const codeId = t._splitCostCodeId ?? t.costCodeId;
          return (
            <span className="flex items-center gap-1 min-w-0">
              {toggle}
              <span className={`text-table truncate text-muted-foreground ${t._isSplitRow && !t._splitIsFirst ? "pl-4" : ""}`}>
                {getCostCodeName(codeId)}
              </span>
            </span>
          );
        },
      },
      {
        id: "startTime",
        accessorKey: "startTime",
        header: "Start",
        enableSorting: false,
        meta: { headerLabel: "Start", defaultWidth: 60 },
        cell: ({ row }) => (
          <span className="text-table text-muted-foreground tabular-nums">
            {row.original.startTime || "-"}
          </span>
        ),
      },
      {
        id: "endTime",
        accessorKey: "endTime",
        header: "End",
        enableSorting: false,
        meta: { headerLabel: "End", defaultWidth: 60 },
        cell: ({ row }) => (
          <span className="text-table text-muted-foreground tabular-nums">
            {row.original.endTime || "-"}
          </span>
        ),
      },
      {
        id: "break",
        accessorFn: (t) => (t.breakDuration ? parseFloat(t.breakDuration) : 0),
        header: "Break",
        enableSorting: false,
        meta: { headerLabel: "Break", defaultWidth: 45 },
        cell: ({ row }) => {
          const brk = row.original.breakDuration ? parseFloat(row.original.breakDuration) : 0;
          if (brk > 0) {
            return (
              <span className="text-table text-muted-foreground tabular-nums">
                {formatDuration(brk)}
              </span>
            );
          }
          return <span className="text-table text-muted-foreground tabular-nums">&mdash;</span>;
        },
      },
      {
        id: "hours",
        accessorFn: (t) => t._splitDuration != null ? parseFloat(t._splitDuration) : getNetHours(t),
        header: "Hours",
        meta: { headerLabel: "Hours", defaultWidth: 50 },
        cell: ({ row }) => {
          const t = row.original;
          const hrs = t._splitDuration != null ? parseFloat(t._splitDuration) : getNetHours(t);
          if (hrs > 0) {
            return (
              <span className="font-semibold text-[13px] text-primary tabular-nums">
                {formatDuration(hrs)}
              </span>
            );
          }
          return <span className="text-table text-muted-foreground font-normal tabular-nums">&mdash;</span>;
        },
      },
      {
        id: "rate",
        accessorFn: (t) => (t.hourlyRate ? parseFloat(t.hourlyRate) : 0),
        header: "Rate",
        enableSorting: false,
        meta: { headerLabel: "Rate", defaultWidth: 50 },
        cell: ({ row }) => {
          const rate = isSubbieUser(row.original.userId) ? 0 : (row.original.hourlyRate ? parseFloat(row.original.hourlyRate) : 0);
          if (rate > 0) {
            return (
              <span className="text-table text-muted-foreground tabular-nums">
                ${rate.toFixed(0)}
              </span>
            );
          }
          return <span className="text-table text-muted-foreground tabular-nums">&mdash;</span>;
        },
      },
      {
        id: "total",
        accessorFn: (t) => t._splitTotal != null ? parseFloat(t._splitTotal) : (t.total ? parseFloat(t.total) : 0),
        header: "Total",
        enableSorting: false,
        meta: { headerLabel: "Total", defaultWidth: 60, align: "right" },
        cell: ({ row }) => {
          const t = row.original;
          if (isSubbieUser(t.userId)) {
            return <span className="text-table text-muted-foreground tabular-nums" title="Costed through their bills">&mdash;</span>;
          }
          if (t._splitTotal != null) {
            const val = parseFloat(t._splitTotal);
            return (
              <span className="text-table font-medium text-foreground tabular-nums">
                ${val.toFixed(2)}
              </span>
            );
          }
          const hasRate = t.hourlyRate && parseFloat(t.hourlyRate) > 0;
          if (!hasRate) {
            return <span className="text-table text-muted-foreground tabular-nums">&mdash;</span>;
          }
          const total = t.total ? parseFloat(t.total) : 0;
          return (
            <span className="text-table font-medium text-foreground tabular-nums">
              ${total.toFixed(2)}
            </span>
          );
        },
      },
      {
        id: "labels",
        accessorFn: (t) => (Array.isArray(t.labels) ? (t.labels as string[]).join(",") : ""),
        header: "Labels",
        enableSorting: false,
        meta: { headerLabel: "Labels", defaultWidth: 100, defaultHidden: true },
        cell: ({ row }) => {
          const labels = row.original.labels;
          if (Array.isArray(labels) && (labels as string[]).length > 0) {
            return (
              <div className="flex items-center gap-1 flex-wrap">
                {(labels as string[]).map((label, i) => (
                  <Badge key={i} variant="secondary" className="text-data font-medium">
                    {label}
                  </Badge>
                ))}
              </div>
            );
          }
          return <span className="text-table text-muted-foreground/50">&mdash;</span>;
        },
      },
      {
        id: "status",
        accessorKey: "status",
        header: "Status",
        meta: { headerLabel: "Status", defaultWidth: 70 },
        cell: ({ row }) => {
          const t = row.original;
          // Non-first split sub-rows: dim the status badge
          if (t._isSplitRow && !t._splitIsFirst) {
            return <span className="text-table text-muted-foreground/30">—</span>;
          }
          const s = t.status;
          if (s === "approved") {
            return (
              <Badge variant="outline" className="text-data font-medium bg-[hsl(var(--sage-bg))] text-[hsl(var(--sage))] border border-[hsl(var(--sage))]">
                Approved
              </Badge>
            );
          }
          if (s === "submitted") {
            return (
              <Badge variant="outline" className="text-data font-medium bg-primary/10 text-primary border border-primary/20">
                Submitted
              </Badge>
            );
          }
          if (s === "rejected") {
            return (
              <Badge variant="outline" className="text-data font-medium bg-[hsl(var(--coral-bg))] text-[hsl(var(--coral))] border border-[hsl(var(--coral))]">
                Rejected
              </Badge>
            );
          }
          return <Badge variant="secondary" className="text-data font-medium">{s}</Badge>;
        },
      },
      {
        id: "poStatus",
        accessorKey: "poStatus",
        header: "PO Status",
        enableSorting: false,
        meta: { headerLabel: "PO Status", defaultWidth: 90, defaultHidden: true },
        cell: ({ row }) => {
          const p = row.original.poStatus;
          if (p === "awaiting_po") return <Badge variant="outline" className="text-data font-medium bg-status-warning-bg text-status-warning border-status-warning/30">Awaiting PO</Badge>;
          if (p === "on_po") return <Badge variant="outline" className="text-data font-medium bg-status-info-bg text-status-info border-status-info/30">On PO</Badge>;
          if (p === "paid") return <Badge variant="outline" className="text-data font-medium bg-status-success-bg text-status-success border-status-success/30">Paid</Badge>;
          return <span className="text-table text-muted-foreground/50">&mdash;</span>;
        },
      },
      {
        id: "description",
        accessorKey: "description",
        header: "Description",
        enableSorting: false,
        // flex: soaks up the leftover width so the text runs to the actions
        // column instead of stopping short in front of a blank gap.
        meta: { headerLabel: "Description", defaultWidth: 180, flex: true },
        cell: ({ row }) => {
          const text = row.original.description;
          if (!text) return <span className="text-table text-muted-foreground">-</span>;
          return (
            <Tooltip delayDuration={500}>
              <TooltipTrigger asChild>
                <span className="block text-table text-muted-foreground truncate">{text}</span>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="start" className="max-w-sm whitespace-pre-wrap break-words">
                {text}
              </TooltipContent>
            </Tooltip>
          );
        },
      },
    ];
    // Hide cost columns from users without timesheets.rates permission
    return canViewTimesheetRates ? cols : cols.filter(c => c.id !== "rate" && c.id !== "total");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredTimesheets, selectedTimesheets, selectedCostCodes, projects, users, costCodes, tsDateFormat, canApproveTimesheets, canViewTimesheetRates, user?.id, user?.roleName, duplicateMutation.isPending]);

  // ── MoradaDataTable ──────────────────────────────────────────────────────
  const isMobile = useIsMobile();
  const descriptionMutation = useMutation({
    mutationFn: ({ id, description }: { id: string; description: string }) =>
      apiRequest(`/api/timesheets/${id}`, "PATCH", { description }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] });
      if (projectId) queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "timesheets"] });
    },
    onError: (error: Error) => {
      toast({ title: "Couldn't save the description", description: error.message, variant: "destructive" });
    },
  });
  const saveDescription = useRef(descriptionMutation.mutate);
  saveDescription.current = descriptionMutation.mutate;
  // Split rows of one timesheet must stay together, so the table only sorts by
  // the named sorts below (each ends on the timesheet id), not by any column.
  const tableColumns = useMemo<MoradaColumn<TimesheetTableRow>[]>(() =>
    fromColumnDefs(timesheetColumns).map((c) => {
      const col: MoradaColumn<TimesheetTableRow> = { ...c, sortValue: undefined };
      if (c.id === "user" || c.id === "project" || c.id === "status") col.groupedBy = c.id;
      if (c.id === "description") {
        col.edit = {
          value: (t) => t.description || "",
          placeholder: "Add a description",
          // Approved entries go through the dialog, which re-submits them.
          canEdit: (t) => canEditTimesheet(t) && t.status !== "approved" && !(t._isSplitRow && !t._splitIsFirst),
          save: (t, v) => saveDescription.current({ id: t.id, description: v }),
        };
      }
      return col;
    }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [timesheetColumns, canApproveTimesheets, user?.id, user?.roleName]);
  const tableGroups = useMemo<MoradaGroupOption<TimesheetTableRow>[]>(() => [
    { id: "user", label: "User", key: (t) => t.userId || "", groupLabel: (k) => (k ? getUserName(k) : "No user") },
    { id: "project", label: "Project", key: (t) => t.projectId || "", groupLabel: (k) => (k ? getProjectName(k) : "No project"), tone: (k) => getProjectColor(k) || undefined },
    {
      id: "status", label: "Status", key: (t) => t.status || "",
      groupLabel: (k) => (k ? k.charAt(0).toUpperCase() + k.slice(1) : "No status"),
      allKeys: () => ["submitted", "approved", "rejected"],
      tone: (k) => (k === "approved" ? "hsl(var(--sage))" : k === "rejected" ? "hsl(var(--coral))" : k === "submitted" ? "hsl(var(--primary))" : undefined),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [users, projects]);
  const tableSorts = useMemo<MoradaSortOption<TimesheetTableRow>[]>(() => {
    const day = (t: TimesheetTableRow) => new Date(t.date as unknown as string).getTime() || 0;
    const tie = (a: TimesheetTableRow, b: TimesheetTableRow) => (a.startTime || "").localeCompare(b.startTime || "") || a.id.localeCompare(b.id);
    return [
      { id: "newest", label: "Newest first", icon: CalendarDays, columnId: "date", descending: true, compare: (a, b) => day(b) - day(a) || -tie(a, b) || 0 },
      { id: "oldest", label: "Oldest first", icon: CalendarDays, columnId: "date", compare: (a, b) => day(a) - day(b) || tie(a, b) },
      { id: "user", label: "User (A–Z), newest first", icon: Users2, columnId: "user", compare: (a, b) => getUserName(a.userId).localeCompare(getUserName(b.userId)) || day(b) - day(a) || -tie(a, b) || 0 },
    ];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [users]);
  const tableState = useMoradaTableState({
    storageKey: TABLE_STORAGE_KEY,
    viewKey: "all",
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "newest",
    legacyScope: TABLE_STORAGE_KEY,
    legacyConfigKey: LEGACY_STORAGE_KEY,
  });
  // The page keeps the selection (timesheet ids) for its own bulk bar; the
  // table works in row keys, and a split timesheet has a row per split.
  const selectedKeys = useMemo(() => {
    const ids = new Set(selectedTimesheets);
    return new Set(tableRows.filter((r) => ids.has(r.id)).map((r) => r._rowKey));
  }, [tableRows, selectedTimesheets]);
  const onSelectedKeys = (next: Set<string>) => {
    const idOf = new Map(tableRows.map((r) => [r._rowKey, r.id]));
    const ids = new Set(selectedTimesheets);
    selectedKeys.forEach((k) => { if (!next.has(k)) { const id = idOf.get(k); if (id) ids.delete(id); } });
    next.forEach((k) => { if (!selectedKeys.has(k)) { const id = idOf.get(k); if (id) ids.add(id); } });
    setSelectedTimesheets(Array.from(ids));
  };
  const rowMenuItems = (ts: TimesheetTableRow) => {
    const canEdit = canEditTimesheet(ts);
    return (
      <>
      <DropdownMenuItem
        onClick={() => {
          setSelectedTimesheet(ts);
          setIsDialogOpen(true);
        }}
        data-testid={`menu-edit-${ts.id}`}
      >
        <Pencil className="h-3.5 w-3.5 mr-2" />
        {canEdit ? "Edit" : "View"}
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={() => duplicateMutation.mutate(ts)}
        disabled={duplicateMutation.isPending}
        data-testid={`menu-duplicate-${ts.id}`}
      >
        <Copy className="h-3.5 w-3.5 mr-2" />
        Duplicate
      </DropdownMenuItem>
      {canApproveTimesheets && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-data uppercase tracking-wider text-muted-foreground font-medium">
            Change status
          </DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => bulkActionMutation.mutate({ ids: [ts.id], action: "changeStatus", status: "submitted" })}
            data-testid={`menu-status-submitted-${ts.id}`}
          >
            <div className="w-2 h-2 rounded-full mr-2 bg-primary" />
            Submitted
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => bulkActionMutation.mutate({ ids: [ts.id], action: "changeStatus", status: "approved" })}
            data-testid={`menu-status-approved-${ts.id}`}
          >
            <div className="w-2 h-2 rounded-full mr-2 bg-[hsl(var(--sage))]" />
            Approved
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => bulkActionMutation.mutate({ ids: [ts.id], action: "changeStatus", status: "rejected" })}
            data-testid={`menu-status-rejected-${ts.id}`}
          >
            <div className="w-2 h-2 rounded-full mr-2 bg-[hsl(var(--coral))]" />
            Rejected
          </DropdownMenuItem>
        </>
      )}
      {ts.poStatus === "awaiting_po" && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => clearPoStatusMutation.mutate(ts.id)}
            disabled={clearPoStatusMutation.isPending}
            data-testid={`menu-clear-po-status-${ts.id}`}
          >
            <X className="h-3.5 w-3.5 mr-2" />
            Remove "Awaiting PO"
          </DropdownMenuItem>
        </>
      )}
      {canEdit && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onClick={() => setDeleteCandidateId(ts.id)}
            data-testid={`menu-delete-${ts.id}`}
          >
            <Trash2 className="h-3.5 w-3.5 mr-2" />
            Delete
          </DropdownMenuItem>
        </>
      )}
      </>
    );
  };

  return (
    <div className="flex flex-col h-full">
      {!embedded && (
        <div className="flex items-center gap-1 px-4 pt-3 pb-1 flex-shrink-0">
          <span className="text-xs text-muted-foreground">
            {projectId && currentProject ? currentProject.name : "All Projects"}
          </span>
          <ChevronRight className="h-3 w-3 text-muted-foreground/50 flex-shrink-0" />
          <div className="w-[3px] h-3.5 rounded-full flex-shrink-0" style={{ background: "hsl(var(--teal))" }} aria-hidden="true" />
          <span className="text-xs font-medium text-foreground" data-testid="text-page-title">Timesheets</span>
        </div>
      )}
      {/* Header Panel — single condensed row */}
      <div className="border border-border rounded-t-lg bg-card flex-shrink-0">
        <div className="h-8 flex items-center gap-2 px-3">
          {/* LEFT: Search + Filters + (Stop pill if running) */}
          <div className="relative w-40">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
            <Input
              placeholder="Search..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              data-testid="input-search-timesheets"
              className="pl-7 pr-2 py-0 h-6 text-xs border"
            />
          </div>

          {/* Filters popover — rolls up Project, User, Status, Cost Code, Phase, Date Range */}
          <Popover>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button
                    className={`relative h-6 w-6 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-center ${
                      activeFilterCount > 0
                        ? "bg-primary/10 text-[#8b7ab8] border-primary/40"
                        : ""
                    }`}
                    data-testid="button-filters"
                    aria-label="Filters"
                  >
                    <Filter className="w-3 h-3" />
                    {activeFilterCount > 0 && (
                      <span
                        className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-primary text-white text-[9px] leading-[14px] font-semibold text-center"
                        data-testid="badge-filters-count"
                      >
                        {activeFilterCount}
                      </span>
                    )}
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
              </TooltipContent>
            </Tooltip>
            <PopoverContent className="w-72 p-3" align="start">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Filters</span>
                  {activeFilterCount > 0 && (
                    <button
                      onClick={clearAllFilters}
                      className="text-xs text-muted-foreground hover:text-foreground hover-elevate active-elevate-2 px-1 rounded"
                      data-testid="button-filters-clear"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Project (only when not in project context) */}
                {!projectId && (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Project</label>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          className={`w-full h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-between ${
                            selectedProjects.length > 0 ? "bg-primary/10 border-primary/40" : ""
                          }`}
                          data-testid="button-filter-project"
                        >
                          <span className="truncate">
                            {selectedProjects.length === 0
                              ? "All projects"
                              : `${selectedProjects.length} selected`}
                          </span>
                          <ChevronDown className="w-3 h-3 opacity-50 shrink-0" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent className="max-h-72 overflow-auto">
                        {projects.map((project) => (
                          <DropdownMenuItem
                            key={project.id}
                            className="flex items-center"
                            onSelect={(e) => {
                              e.preventDefault();
                              const next = selectedProjects.includes(project.id)
                                ? selectedProjects.filter((p) => p !== project.id)
                                : [...selectedProjects, project.id];
                              setSelectedProjects(next);
                            }}
                          >
                            <Checkbox checked={selectedProjects.includes(project.id)} className="mr-2 pointer-events-none" />
                            {project.name}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}

                {/* User */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">User</label>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        className={`w-full h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-between ${
                          selectedUsers.length > 0 ? "bg-primary/10 border-primary/40" : ""
                        }`}
                        data-testid="button-filter-user"
                      >
                        <span className="truncate">
                          {selectedUsers.length === 0 ? "All users" : `${selectedUsers.length} selected`}
                        </span>
                        <ChevronDown className="w-3 h-3 opacity-50 shrink-0" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="max-h-72 overflow-auto">
                      {/* You first, then A–Z; staff only; archived people collapsed at the bottom. */}
                      {filterPeople.active.map((u: any) => (
                        <DropdownMenuItem
                          key={u.id}
                          className="flex items-center"
                          onSelect={(e) => {
                            e.preventDefault();
                            const next = selectedUsers.includes(u.id)
                              ? selectedUsers.filter((x) => x !== u.id)
                              : [...selectedUsers, u.id];
                            setSelectedUsers(next);
                          }}
                        >
                          <Checkbox checked={selectedUsers.includes(u.id)} className="mr-2 pointer-events-none" />
                          {pickerLabel(u, filterPeople.meId)}
                        </DropdownMenuItem>
                      ))}
                      {filterPeople.archived.length > 0 && (
                        // A plain button, not a menu item: a menu item's select
                        // fired twice on a real click, so the toggle undid itself.
                        <button
                          type="button"
                          className="w-full flex items-center px-2 py-1.5 text-muted-foreground text-xs border-t mt-1 rounded-sm hover-elevate"
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShowArchivedInFilter((v) => !v); }}
                          data-testid="button-filter-user-archived"
                        >
                          {showArchivedInFilter ? <ChevronDown className="w-3 h-3 mr-1.5" /> : <ChevronRight className="w-3 h-3 mr-1.5" />}
                          Archived ({filterPeople.archived.length})
                        </button>
                      )}
                      {showArchivedInFilter && filterPeople.archived.map((u: any) => (
                        <DropdownMenuItem
                          key={u.id}
                          className="flex items-center"
                          onSelect={(e) => {
                            e.preventDefault();
                            const next = selectedUsers.includes(u.id)
                              ? selectedUsers.filter((x) => x !== u.id)
                              : [...selectedUsers, u.id];
                            setSelectedUsers(next);
                          }}
                        >
                          <Checkbox checked={selectedUsers.includes(u.id)} className="mr-2 pointer-events-none" />
                          {personName(u)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {/* Status */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Status</label>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        className={`w-full h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-between ${
                          selectedStatuses.length > 0 ? "bg-primary/10 border-primary/40" : ""
                        }`}
                        data-testid="button-filter-status"
                      >
                        <span className="truncate">
                          {selectedStatuses.length === 0 ? "All statuses" : `${selectedStatuses.length} selected`}
                        </span>
                        <ChevronDown className="w-3 h-3 opacity-50 shrink-0" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      {[
                        { key: "submitted", name: "Submitted" },
                        { key: "approved", name: "Approved" },
                        { key: "rejected", name: "Rejected" },
                      ].map((status) => (
                        <DropdownMenuItem
                          key={status.key}
                          className="flex items-center"
                          onSelect={(e) => {
                            e.preventDefault();
                            const next = selectedStatuses.includes(status.key)
                              ? selectedStatuses.filter((s) => s !== status.key)
                              : [...selectedStatuses, status.key];
                            setSelectedStatuses(next);
                          }}
                        >
                          <Checkbox checked={selectedStatuses.includes(status.key)} className="mr-2 pointer-events-none" />
                          {status.name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {/* Cost Code */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Cost Code</label>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        className={`w-full h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-between ${
                          selectedCostCodes.length > 0 ? "bg-primary/10 border-primary/40" : ""
                        }`}
                        data-testid="button-filter-cost-code"
                      >
                        <span className="truncate">
                          {selectedCostCodes.length === 0 ? "All cost codes" : `${selectedCostCodes.length} selected`}
                        </span>
                        <ChevronDown className="w-3 h-3 opacity-50 shrink-0" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="max-h-72 overflow-auto">
                      {costCodes.map((costCode: any) => (
                        <DropdownMenuItem
                          key={costCode.id}
                          className="flex items-center"
                          onSelect={(e) => {
                            e.preventDefault();
                            const next = selectedCostCodes.includes(costCode.id)
                              ? selectedCostCodes.filter((c) => c !== costCode.id)
                              : [...selectedCostCodes, costCode.id];
                            setSelectedCostCodes(next);
                          }}
                        >
                          <Checkbox checked={selectedCostCodes.includes(costCode.id)} className="mr-2 pointer-events-none" />
                          {costCode.code} - {costCode.name ?? costCode.title}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {/* Phase */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Phase</label>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        className={`w-full h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-between ${
                          selectedPhases.length > 0 ? "bg-primary/10 border-primary/40" : ""
                        }`}
                        data-testid="button-filter-phase"
                      >
                        <span className="truncate">
                          {selectedPhases.length === 0 ? "All phases" : `${selectedPhases.length} selected`}
                        </span>
                        <ChevronDown className="w-3 h-3 opacity-50 shrink-0" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      {[
                        { key: "lead", name: "Lead" },
                        { key: "pre_construction", name: "Pre-Construction" },
                        { key: "construction", name: "Construction" },
                        { key: "post_construction", name: "Post-Construction" },
                        { key: "archive", name: "Archive" },
                      ].map((phase) => (
                        <DropdownMenuItem
                          key={phase.key}
                          className="flex items-center"
                          onSelect={(e) => {
                            e.preventDefault();
                            const next = selectedPhases.includes(phase.key)
                              ? selectedPhases.filter((p) => p !== phase.key)
                              : [...selectedPhases, phase.key];
                            setSelectedPhases(next);
                          }}
                        >
                          <Checkbox checked={selectedPhases.includes(phase.key)} className="mr-2 pointer-events-none" />
                          {phase.name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {/* Date Range */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Date Range</label>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        className={`w-full h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-between ${
                          dateRangeType !== "all" ? "bg-primary/10 border-primary/40" : ""
                        }`}
                        data-testid="button-filter-date"
                      >
                        <span className="truncate flex items-center gap-1">
                          <CalendarRange className="w-3 h-3" />
                          {dateRangeType === "all" ? "All Time" :
                            dateRangeType === "this-week" ? "This Week" :
                            dateRangeType === "last-week" ? "Last Week" :
                            "Custom"}
                        </span>
                        <ChevronDown className="w-3 h-3 opacity-50 shrink-0" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem onClick={() => {
                        setDateRangeType("all");
                        setCustomStartDate(undefined);
                        setCustomEndDate(undefined);
                      }}>All Time</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setDateRangeType("this-week")}>This Week</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setDateRangeType("last-week")}>Last Week</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setDateRangeType("custom")}>Custom Range</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {dateRangeType === "custom" && (
                    <div className="flex items-center gap-1 pt-1">
                      <Popover>
                        <PopoverTrigger asChild>
                          <button className="h-7 flex-1 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1" data-testid="button-start-date">
                            <CalendarIcon className="w-3 h-3" />
                            <span>{customStartDate ? format(customStartDate, "dd MMM") : "Start"}</span>
                          </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0">
                          <Calendar mode="single" selected={customStartDate} onSelect={setCustomStartDate} initialFocus />
                        </PopoverContent>
                      </Popover>
                      <span className="text-xs text-muted-foreground">to</span>
                      <Popover>
                        <PopoverTrigger asChild>
                          <button className="h-7 flex-1 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1" data-testid="button-end-date">
                            <CalendarIcon className="w-3 h-3" />
                            <span>{customEndDate ? format(customEndDate, "dd MMM") : "End"}</span>
                          </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0">
                          <Calendar mode="single" selected={customEndDate} onSelect={setCustomEndDate} initialFocus />
                        </PopoverContent>
                      </Popover>
                    </div>
                  )}
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {/* Running-timer Stop pill stays inline as a status indicator */}
          {activeTimesheet && (
            <button
              onClick={() => clockOutMutation.mutate()}
              disabled={clockOutMutation.isPending}
              className="h-6 w-auto px-2 text-xs border rounded-md bg-coral text-white border-coral/20 hover:bg-coral/90 active-elevate-2 flex items-center gap-1"
              data-testid="button-clock-out"
            >
              <Square className="w-3 h-3" />
              <span className="font-mono">{elapsedTime}</span>
              <span>Stop</span>
            </button>
          )}

          <div className="flex-1" />

          {/* RIGHT: View · Columns · | · Add Entry · Options */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className="h-6 w-auto px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1"
                data-testid="button-view"
              >
                {activeView === "table" && <Table2 className="w-3 h-3" />}
                {activeView === "weekly" && <Users2 className="w-3 h-3" />}
                {activeView === "calendar" && <CalendarDays className="w-3 h-3" />}
                <span className="capitalize">{activeView}</span>
                <ChevronDown className="w-3 h-3 opacity-50" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setActiveView("table")} data-testid="menu-view-table">
                <Table2 className="w-3.5 h-3.5 mr-2" />
                Table
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setActiveView("weekly")} data-testid="menu-view-weekly">
                <Users2 className="w-3.5 h-3.5 mr-2" />
                Weekly
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setActiveView("calendar")} data-testid="menu-view-calendar">
                <CalendarDays className="w-3.5 h-3.5 mr-2" />
                Calendar
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {activeView === "table" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleExpandAllSplits}
                  aria-pressed={expandAllSplits}
                  className={`h-6 px-2 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center gap-1 ${expandAllSplits ? "bg-primary/10 text-primary border-primary/30" : ""}`}
                  data-testid="button-toggle-expand-splits"
                >
                  {expandAllSplits ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  Splits
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {expandAllSplits ? "Show each split timesheet as one row" : "Show every cost-code split as its own row"}
              </TooltipContent>
            </Tooltip>
          )}


          <div className="w-px h-4 bg-border" />

          <button
            onClick={() => {
              setSelectedTimesheet(undefined);
              setIsDialogOpen(true);
            }}
            className="h-6 w-auto px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5"
            data-testid="button-add-timesheet"
          >
            <Plus className="w-3 h-3" />
            Add Entry
          </button>

          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <button
                    className="h-6 w-6 text-xs border rounded-md hover-elevate active-elevate-2 flex items-center justify-center"
                    data-testid="button-options"
                    aria-label="Options"
                  >
                    <MoreHorizontal className="w-3 h-3" />
                  </button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">Options</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-52">
              {!activeTimesheet && (
                <DropdownMenuItem
                  onClick={() => setIsClockInOpen(true)}
                  data-testid="menu-clock-in"
                >
                  <Play className="w-3.5 h-3.5 mr-2" />
                  Clock In
                </DropdownMenuItem>
              )}
              {canApproveTimesheets && pendingTimesheets.length > 0 && (
                <DropdownMenuItem
                  onClick={() => setIsRapidApprovalOpen(true)}
                  data-testid="menu-rapid-approval"
                >
                  <Zap className="w-3.5 h-3.5 mr-2" />
                  <span className="flex-1">Approve</span>
                  <Badge variant="secondary" className="h-4 px-1 text-data ml-2">
                    {pendingTimesheets.length}
                  </Badge>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => setIsSubPODialogOpen(true)}
                data-testid="menu-sub-po"
              >
                <HardHat className="w-3.5 h-3.5 mr-2" />
                Sub PO
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setIsImportOpen(true)}
                data-testid="menu-import-timesheets"
              >
                <Upload className="w-3.5 h-3.5 mr-2" />
                Import
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={handleExport}
                disabled={filteredTimesheets.length === 0}
                data-testid="menu-export-timesheets"
              >
                <Download className="w-3.5 h-3.5 mr-2" />
                Export
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Clock In dialog — opened from the Options menu */}
      <Dialog open={isClockInOpen} onOpenChange={setIsClockInOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Start Timer</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium mb-1 block">
                Project <span className="text-destructive">*</span>
              </label>
              <ProjectSelect
                value={clockInProjectId}
                onValueChange={setClockInProjectId}
                placeholder="Select a project"
                allowNone={false}
              />
            </div>
            <div>
              <label className="text-xs font-medium mb-1 block">Cost Code (Optional)</label>
              <CostCodeSelect
                value={clockInCostCodeId}
                onValueChange={setClockInCostCodeId}
                placeholder="Select a cost code"
              />
            </div>
            <Button
              onClick={() => clockInMutation.mutate()}
              disabled={!clockInProjectId || clockInMutation.isPending}
              className="w-full bg-sage text-white hover:bg-sage/90"
              size="sm"
            >
              <Play className="w-3 h-3 mr-1" />
              {clockInMutation.isPending ? "Starting..." : "Start Timer"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Content Area */}
      <div ref={contentScrollRef} className="flex-1 overflow-auto min-h-0 border-x border-b border-border rounded-b-lg bg-card">
        {loadingTimesheets ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-sm text-muted-foreground">Loading timesheets...</div>
          </div>
        ) : activeView === "weekly" ? (
          /* Weekly Team Hours View */
          <div className="p-3">
            {/* Week Navigation */}
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => setWeeklyViewDate(subWeeks(weeklyViewDate, 1))}
                  data-testid="button-prev-week"
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <span className="text-sm font-medium min-w-[180px] text-center">
                  {format(weeklyViewDate, "dd MMM")} - {format(addDays(weeklyViewDate, 6), "dd MMM yyyy")}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => setWeeklyViewDate(addWeeks(weeklyViewDate, 1))}
                  data-testid="button-next-week"
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => setWeeklyViewDate(startOfWeek(new Date(), { weekStartsOn: weekStartDay }))}
                >
                  Today
                </Button>
              </div>
            </div>

            {/* Weekly Matrix */}
            <div className="border border-border rounded-md overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow className="h-7 bg-muted/30 dark:bg-muted/10 border-b-2 border-border">
                    <TableHead className="text-data font-medium text-muted-foreground w-[140px] px-2">Team Member</TableHead>
                    {weekDays.map((day) => (
                      <TableHead key={day.toISOString()} className="text-data font-medium text-muted-foreground text-center w-[70px] px-1">
                        <div>{format(day, "EEE")}</div>
                        <div className="text-label">{format(day, "dd/MM")}</div>
                      </TableHead>
                    ))}
                    <TableHead className="text-data font-medium text-muted-foreground text-center w-[70px] px-2 bg-muted/50">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {weeklySummary.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9}>
                        <EmptyState
                          icon={Clock}
                          title="No timesheets for this week"
                          description="Log hours against a project and they'll appear here."
                          action={{
                            label: "Add Timesheet",
                            onClick: () => {
                              setSelectedTimesheet(undefined);
                              setIsDialogOpen(true);
                            },
                            icon: Plus,
                            "data-testid": "button-add-first-timesheet-week",
                          }}
                          variant="inline"
                          data-testid="empty-state-timesheets-week"
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    weeklySummary.map((user) => (
                      <TableRow key={user.userId} className="h-7 border-b border-border">
                        <TableCell className="text-table font-medium px-2 py-1 truncate max-w-[140px]">
                          {user.userName}
                        </TableCell>
                        {weekDays.map((day) => {
                          const dayKey = format(day, "yyyy-MM-dd");
                          const hours = user.dailyHours.get(dayKey) || 0;
                          return (
                            <TableCell key={dayKey} className="text-table text-center tabular-nums px-1 py-1">
                              {hours > 0 ? (
                                <span className={hours >= 8 ? "font-medium text-status-success" : ""}>
                                  {formatDuration(hours)}
                                </span>
                              ) : (
                                <span className="text-muted-foreground/40">-</span>
                              )}
                            </TableCell>
                          );
                        })}
                        <TableCell className="text-table font-semibold text-center tabular-nums px-2 py-1 bg-muted/30">
                          {formatDuration(user.totalHours)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                  {/* Totals Row */}
                  {weeklySummary.length > 0 && (
                    <TableRow className="h-7 bg-muted/20 border-t-2 border-border">
                      <TableCell className="text-data font-semibold px-2 py-1">TOTAL</TableCell>
                      {weekDays.map((day) => {
                        const dayKey = format(day, "yyyy-MM-dd");
                        const dayTotal = weeklySummary.reduce((sum, user) => sum + (user.dailyHours.get(dayKey) || 0), 0);
                        return (
                          <TableCell key={dayKey} className="text-data font-semibold text-center tabular-nums px-1 py-1">
                            {dayTotal > 0 ? formatDuration(dayTotal) : "-"}
                          </TableCell>
                        );
                      })}
                      <TableCell className="text-data font-bold text-center tabular-nums px-2 py-1 bg-muted/50">
                        {formatDuration(weeklySummary.reduce((sum, user) => sum + user.totalHours, 0))}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : activeView === "calendar" ? (
          /* Calendar Week View - Time Scale */
          (() => {
            const totalHours = CAL_END_HOUR - CAL_START_HOUR;

            const parseHHmm = (t: string | null | undefined): number | null => {
              if (!t) return null;
              const [h, m] = t.split(":").map(Number);
              if (isNaN(h)) return null;
              return h + (m || 0) / 60;
            };

            // One visual block. Overnight entries produce two segments —
            // start→midnight on the entry's day, midnight→end on the next day.
            type CalSegment = {
              ts: Timesheet;
              segKey: string;
              start: number;
              end: number;
              contFromPrev: boolean;
              contToNext: boolean;
            };

            // Within a set of same-lane segments, compute sub-lane (column) assignments
            // so overlapping entries render side-by-side instead of stacked.
            const computeBlockLanes = (segs: CalSegment[]): Map<string, { subLane: number; totalSubLanes: number }> => {
              const intervals = segs.map(sg => {
                return { id: sg.segKey, start: sg.start, end: Math.max(sg.end, sg.start + 0.25) };
              });
              intervals.sort((a, b) => a.start - b.start);
              const result = new Map<string, { subLane: number; totalSubLanes: number }>();
              let i = 0;
              while (i < intervals.length) {
                const cluster: typeof intervals = [intervals[i]];
                let clusterEnd = intervals[i].end;
                let j = i + 1;
                while (j < intervals.length && intervals[j].start < clusterEnd) {
                  clusterEnd = Math.max(clusterEnd, intervals[j].end);
                  cluster.push(intervals[j]);
                  j++;
                }
                const laneTails: number[] = [];
                cluster.forEach(iv => {
                  let lane = -1;
                  for (let l = 0; l < laneTails.length; l++) {
                    if (iv.start >= laneTails[l]) { lane = l; laneTails[l] = iv.end; break; }
                  }
                  if (lane === -1) { lane = laneTails.length; laneTails.push(iv.end); }
                  result.set(iv.id, { subLane: lane, totalSubLanes: 0 });
                });
                const total = laneTails.length;
                cluster.forEach(iv => { const e = result.get(iv.id)!; result.set(iv.id, { subLane: e.subLane, totalSubLanes: total }); });
                i = j;
              }
              return result;
            };

            const calendarDays = eachDayOfInterval({
              start: calendarWeek,
              end: addDays(calendarWeek, 6),
            });

            const weekEnd = addDays(calendarWeek, 6);
            const calendarTimesheets = filteredTimesheets.filter(ts => {
              const tsDateLocal = format(parseISO(ts.date), "yyyy-MM-dd");
              const weekStartKey = format(calendarWeek, "yyyy-MM-dd");
              const weekEndKey = format(weekEnd, "yyyy-MM-dd");
              return tsDateLocal >= weekStartKey && tsDateLocal <= weekEndKey;
            });

            // Split into timed vs untimed
            const timedSheets = calendarTimesheets.filter(ts => ts.startTime);
            const untimedSheets = calendarTimesheets.filter(ts => !ts.startTime);

            // Build per-day render segments, splitting entries that cross
            // midnight (the old renderer silently dropped them: end < start
            // clamped to nothing).
            const segmentsByDay = new Map<string, CalSegment[]>();
            const pushSeg = (dk: string, seg: CalSegment) => {
              if (!segmentsByDay.has(dk)) segmentsByDay.set(dk, []);
              segmentsByDay.get(dk)!.push(seg);
            };
            timedSheets.forEach(ts => {
              const start = parseHHmm(ts.startTime);
              if (start === null) return;
              let end = parseHHmm(ts.endTime);
              // Legacy entries saved before an end time was required: duration
              // is NET of the break, but the block occupies wall-clock time, so
              // the break has to be added back or the block renders short and
              // stops meeting the hour gridlines. New entries always have an
              // end time and take the branch above.
              if (end === null) {
                end = start + getNetHours(ts) + (parseFloat(ts.breakDuration || "0") || 0);
              }
              if (end <= start) end += 24; // overnight (e.g. 22:00 → 06:00)
              const dk = format(parseISO(ts.date as unknown as string), "yyyy-MM-dd");
              if (end > 24) {
                pushSeg(dk, { ts, segKey: `${ts.id}-a`, start, end: 24, contFromPrev: false, contToNext: true });
                const nextDk = format(addDays(parseISO(ts.date as unknown as string), 1), "yyyy-MM-dd");
                pushSeg(nextDk, { ts, segKey: `${ts.id}-b`, start: 0, end: end - 24, contFromPrev: true, contToNext: false });
              } else {
                pushSeg(dk, { ts, segKey: ts.id as string, start, end, contFromPrev: false, contToNext: false });
              }
            });

            // Group untimed by day (timezone-safe)
            const untimedByDay = new Map<string, Timesheet[]>();
            untimedSheets.forEach(ts => {
              const dk = format(parseISO(ts.date), "yyyy-MM-dd");
              if (!untimedByDay.has(dk)) untimedByDay.set(dk, []);
              untimedByDay.get(dk)!.push(ts);
            });

            const hasUntimed = untimedSheets.length > 0;

            const statusDotColor = (status: string): string => {
              if (status === "approved") return "#22c55e";
              if (status === "submitted") return "#f59e0b";
              if (status === "rejected") return "#ef4444";
              return "transparent";
            };

            // Derive sorted unique users from visible timesheets (capped at 5)
            const uniqueUserIds = Array.from(
              new Set(calendarTimesheets.map(ts => ts.userId))
            ).sort((a, b) => getUserName(a).localeCompare(getUserName(b)));
            const laneUsers = uniqueUserIds.slice(0, 5);
            const tooManyUsers = uniqueUserIds.length > 5;
            const useLanes = laneUsers.length >= 2 && !tooManyUsers;

            // Helper: get first name or initials for a userId
            const getUserLabel = (userId: string) => {
              const name = getUserName(userId);
              const parts = name.trim().split(/\s+/);
              if (parts[0] && parts[0].length > 0) return parts[0];
              return name.substring(0, 2).toUpperCase();
            };

            // flex weight per day: Sunday = 0.5, others = 1
            const dayFlex = (day: Date) => getDay(day) === 0 ? 0.5 : 1;

            return (
              <div className="flex flex-col">
                {/* Week Navigation — sticks to top of outer scroll container */}
                <div ref={calNavRef} className="sticky top-0 z-30 flex items-center gap-2 px-3 py-2 border-b border-border bg-card">
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => setCalendarWeek(subWeeks(calendarWeek, 1))}
                    data-testid="button-prev-cal-week"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <span className="text-sm font-medium min-w-[180px] text-center">
                    {format(calendarWeek, "dd MMM")} – {format(addDays(calendarWeek, 6), "dd MMM yyyy")}
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => setCalendarWeek(addWeeks(calendarWeek, 1))}
                    data-testid="button-next-cal-week"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => setCalendarWeek(startOfWeek(new Date(), { weekStartsOn: weekStartDay }))}
                  >
                    Today
                  </Button>
                </div>

                {/* Day headers — sticks just below the nav (nav = py-2 + h-7 = 44px) */}
                <div ref={calHeadersRef} className="sticky top-[44px] z-20 flex border-b border-border bg-card">
                  <div style={{ width: CAL_GUTTER_W, minWidth: CAL_GUTTER_W }} className="border-r border-border" />
                  {calendarDays.map(day => {
                    const isToday = isSameDay(day, new Date());
                    const flex = dayFlex(day);
                    return (
                      <div
                        key={day.toISOString()}
                        style={{ flex }}
                        className="text-center py-1.5 border-r border-border/60 last:border-r-0 min-w-0"
                      >
                        {/* Notion-style single line: "Mon 26", today's date in a filled circle */}
                        <div className="flex items-center justify-center gap-1 text-[12px] leading-5">
                          <span className={isToday ? "text-destructive font-medium" : "text-muted-foreground"}>
                            {format(day, "EEE")}
                          </span>
                          <span
                            className={isToday
                              ? "inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-destructive text-destructive-foreground font-semibold"
                              : "text-foreground font-medium"}
                          >
                            {format(day, "d")}
                          </span>
                        </div>
                        {/* Per-user lane labels (only when 2–5 users) */}
                        {useLanes && (
                          <div className="flex border-t border-border/50 mt-0.5 pt-0.5">
                            {laneUsers.map(uid => (
                              <div
                                key={uid}
                                className="flex-1 text-2xs text-muted-foreground truncate px-0.5 text-center border-r border-border/30 last:border-r-0"
                                title={getUserName(uid)}
                              >
                                {getUserLabel(uid)}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Too-many-users notice (supplemental, calendar still renders with overlap) */}
                {tooManyUsers && (
                  <div className="flex items-center justify-center py-1.5 bg-muted/20 border-b border-border text-data text-muted-foreground italic">
                    Filter to 5 or fewer users to enable lanes
                  </div>
                )}

                {/* All-day / untimed row */}
                {hasUntimed && (
                  <div className="flex border-b border-border bg-muted/10">
                    <div
                      style={{ width: CAL_GUTTER_W, minWidth: CAL_GUTTER_W }}
                      className="text-label text-muted-foreground text-right pr-2 pt-1 leading-tight border-r border-border"
                    >
                      no<br />time
                    </div>
                    {calendarDays.map(day => {
                      const dk = format(day, "yyyy-MM-dd");
                      const dayUntimed = untimedByDay.get(dk) || [];
                      const isToday = isSameDay(day, new Date());
                      const flex = dayFlex(day);
                      return (
                        <div
                          key={dk}
                          style={{ flex }}
                          className="border-r border-border/60 last:border-r-0 min-h-[28px] min-w-0 flex"
                        >
                          {useLanes ? (
                            laneUsers.map(uid => {
                              const userEntries = dayUntimed.filter(ts => ts.userId === uid);
                              return (
                                <div key={uid} className="flex-1 p-0.5 border-r border-border/30 last:border-r-0 min-w-0">
                                  {userEntries.map(ts => {
                                    const projColor = getProjectColor(ts.projectId);
                                    const dotColor = statusDotColor(ts.status);
                                    return (
                                      <div
                                        key={ts.id}
                                        onClick={() => { setSelectedTimesheet(ts); setIsDialogOpen(true); }}
                                        className={`text-label px-1 py-0.5 mb-0.5 rounded cursor-pointer truncate hover-elevate relative text-foreground${projColor ? "" : " bg-muted/60 border-l-2 border-border"}`}
                                        style={projColor ? { backgroundColor: hexToRgba(projColor, 0.15), borderLeft: `2px solid ${projColor}` } : undefined}
                                        title={`${getUserName(ts.userId)} — ${getProjectName(ts.projectId)} (${formatDuration(getNetHours(ts))})`}
                                      >
                                        {dotColor !== "transparent" && (
                                          <span className="absolute top-0.5 right-0.5 inline-block w-1.5 h-1.5 rounded-full" style={{ backgroundColor: dotColor }} />
                                        )}
                                        <span className="font-bold">{getProjectName(ts.projectId)}</span>
                                        {getCostCodeName(ts.costCodeId) !== "-" && (
                                          <span className="opacity-70"> · {getCostCodeName(ts.costCodeId)}</span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              );
                            })
                          ) : (
                            <div className="flex-1 p-1">
                              {dayUntimed.map(ts => {
                                const projColor = getProjectColor(ts.projectId);
                                const dotColor = statusDotColor(ts.status);
                                return (
                                  <div
                                    key={ts.id}
                                    onClick={() => { setSelectedTimesheet(ts); setIsDialogOpen(true); }}
                                    className={`text-label px-1 py-0.5 mb-0.5 rounded cursor-pointer truncate hover-elevate relative text-foreground${projColor ? "" : " bg-muted/60 border-l-2 border-border"}`}
                                    style={projColor ? { backgroundColor: hexToRgba(projColor, 0.15), borderLeft: `2px solid ${projColor}` } : undefined}
                                    title={`${getUserName(ts.userId)} — ${getProjectName(ts.projectId)} (${formatDuration(getNetHours(ts))})`}
                                  >
                                    {dotColor !== "transparent" && (
                                      <span className="absolute top-0.5 right-0.5 inline-block w-1.5 h-1.5 rounded-full" style={{ backgroundColor: dotColor }} />
                                    )}
                                    <span className="font-bold">{getProjectName(ts.projectId)}</span>
                                    {getCostCodeName(ts.costCodeId) !== "-" && (
                                      <span className="opacity-70"> · {getCostCodeName(ts.costCodeId)}</span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Time grid — natural height, outer container scrolls */}
                <div ref={calGridRef} className="flex" style={{ height: totalHours * CAL_HOUR_PX }}>
                  {/* Hour labels */}
                  <div style={{ width: CAL_GUTTER_W, minWidth: CAL_GUTTER_W }} className="relative select-none border-r border-border">
                    {Array.from({ length: totalHours }, (_, i) => {
                      if (i === 0) return null; // the top edge label would sit half under the header
                      const h = CAL_START_HOUR + i;
                      return (
                        <div
                          key={h}
                          className="absolute right-0 pr-2 text-[11px] text-muted-foreground leading-none tabular-nums"
                          style={{ top: i * CAL_HOUR_PX - 5 }}
                        >
                          {String(h).padStart(2, "0")}:00
                        </div>
                      );
                    })}
                    {/* Current time, Notion-style, in the gutter (when this week includes today) */}
                    {calendarDays.some((d) => isSameDay(d, nowTick)) && (() => {
                      const nowDec = nowTick.getHours() + nowTick.getMinutes() / 60;
                      if (nowDec < CAL_START_HOUR || nowDec > CAL_END_HOUR) return null;
                      return (
                        <div
                          className="absolute right-0 pr-1.5 text-[11px] font-medium text-destructive leading-none tabular-nums bg-card z-10"
                          style={{ top: (nowDec - CAL_START_HOUR) * CAL_HOUR_PX - 5 }}
                          data-testid="cal-now-label"
                        >
                          {format(nowTick, "HH:mm")}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Day columns */}
                  {calendarDays.map(day => {
                    const dk = format(day, "yyyy-MM-dd");
                    const isToday = isSameDay(day, new Date());
                    const daySegs = segmentsByDay.get(dk) || [];
                    const flex = dayFlex(day);

                    return (
                      <div
                        key={dk}
                        style={{ flex }}
                        className="border-r border-border/60 last:border-r-0 relative min-w-0"
                      >
                        {/* Hour lines only (Notion-style — no half-hour rules) */}
                        {Array.from({ length: totalHours }, (_, i) => (
                          <div
                            key={i}
                            className="absolute left-0 right-0 border-t border-border/60"
                            style={{ top: i * CAL_HOUR_PX }}
                          />
                        ))}

                        {/* Lane dividers when in lane mode */}
                        {useLanes && laneUsers.map((uid, laneIdx) => laneIdx > 0 && (
                          <div
                            key={`lane-div-${uid}`}
                            className="absolute top-0 bottom-0 border-l border-border/30 pointer-events-none"
                            style={{ left: `${(laneIdx / laneUsers.length) * 100}%` }}
                          />
                        ))}

                        {/* Timesheet blocks — with collision-aware sub-lane placement */}
                        {(() => {
                          // Compute sub-lanes per user lane (or for the whole column if not using lanes)
                          const blockLanesMap = new Map<string, Map<string, { subLane: number; totalSubLanes: number }>>();
                          if (useLanes) {
                            laneUsers.forEach(uid => {
                              const userSegs = daySegs.filter(sg => sg.ts.userId === uid);
                              blockLanesMap.set(String(uid), computeBlockLanes(userSegs));
                            });
                          } else {
                            blockLanesMap.set("all", computeBlockLanes(daySegs));
                          }
                          const INSET = 2;
                          const hhmm = (dec: number) => {
                            const d = ((dec % 24) + 24) % 24;
                            const h = Math.floor(d);
                            const m = Math.round((d - h) * 60);
                            return `${String(m === 60 ? h + 1 : h).padStart(2, "0")}:${String(m === 60 ? 0 : m).padStart(2, "0")}`;
                          };
                          return daySegs.map(sg => {
                            const { ts } = sg;
                            // Segments fully outside the 5am–10pm window are no
                            // longer dropped — they pin as a thin marker at the
                            // nearest window edge so the entry stays discoverable.
                            const fullyAbove = sg.end <= CAL_START_HOUR;
                            const fullyBelow = sg.start >= CAL_END_HOUR;
                            let top: number;
                            let height: number;
                            if (fullyAbove) {
                              top = 0;
                              height = 18;
                            } else if (fullyBelow) {
                              top = totalHours * CAL_HOUR_PX - 18;
                              height = 18;
                            } else {
                              const clampedStart = Math.max(sg.start, CAL_START_HOUR);
                              const clampedEnd = Math.min(sg.end, CAL_END_HOUR);
                              top = (clampedStart - CAL_START_HOUR) * CAL_HOUR_PX;
                              height = Math.max((clampedEnd - clampedStart) * CAL_HOUR_PX, 18);
                            }
                            // Continuation / clipping indicators
                            const clippedTop = sg.contFromPrev || sg.start < CAL_START_HOUR || fullyAbove;
                            const clippedBottom = sg.contToNext || sg.end > CAL_END_HOUR || fullyBelow;

                            const projColor = getProjectColor(ts.projectId);
                            const dotColor = statusDotColor(ts.status);

                            // User lane: which horizontal slice this user occupies
                            let userLaneLeftPct = 0;
                            let userLaneWidthPct = 100;
                            if (useLanes) {
                              const laneIdx = laneUsers.indexOf(ts.userId);
                              if (laneIdx !== -1) {
                                userLaneWidthPct = 100 / laneUsers.length;
                                userLaneLeftPct = laneIdx * userLaneWidthPct;
                              }
                            }

                            // Sub-lane: collision detection within the user's lane
                            const laneKey = useLanes ? String(ts.userId) : "all";
                            const subLaneInfo = blockLanesMap.get(laneKey)?.get(sg.segKey) ?? { subLane: 0, totalSubLanes: 1 };
                            const subWidthPct = userLaneWidthPct / subLaneInfo.totalSubLanes;
                            const leftPct = userLaneLeftPct + subLaneInfo.subLane * subWidthPct;
                            const widthPct = subWidthPct;

                            // Tall blocks hide their label once the top scrolls
                            // out of view — pin it below the sticky headers
                            // instead so the block stays identified. (Secondary
                            // lines are height-gated, so nothing can overflow a
                            // short block even without overflow-hidden.)
                            return (
                              <div
                                key={sg.segKey}
                                onClick={() => { setSelectedTimesheet(ts); setIsDialogOpen(true); }}
                                className={`absolute rounded-md px-1.5 py-1 cursor-pointer hover-elevate text-foreground text-[11px] leading-[14px] overflow-clip${projColor ? "" : " bg-muted/70 border-l-[3px] border-border"}`}
                                style={projColor ? {
                                  top: top + 1,
                                  height: height - 2,
                                  left: `calc(${leftPct}% + ${INSET}px)`,
                                  width: `calc(${widthPct}% - ${INSET * 2}px)`,
                                  backgroundColor: hexToRgba(projColor, 0.2),
                                  borderLeft: `3px solid ${projColor}`,
                                } : {
                                  top: top + 1,
                                  height: height - 2,
                                  left: `calc(${leftPct}% + ${INSET}px)`,
                                  width: `calc(${widthPct}% - ${INSET * 2}px)`,
                                }}
                                title={`${getUserName(ts.userId)} — ${getProjectName(ts.projectId)}\n${ts.startTime}–${ts.endTime || ""} (${formatDuration(getNetHours(ts))})`}
                              >
                                {dotColor !== "transparent" && (
                                  <span
                                    className="absolute top-0.5 right-0.5 inline-block w-1.5 h-1.5 rounded-full flex-shrink-0"
                                    style={{ backgroundColor: dotColor }}
                                  />
                                )}
                                <div
                                  className="font-semibold truncate pr-2"
                                  style={{ position: "sticky", top: calStickyOffset + 2 }}
                                >
                                  {clippedTop ? "↑ " : ""}{getProjectName(ts.projectId)}{clippedBottom ? " ↓" : ""}
                                </div>
                                {/* Time range, Notion-style, right under the title */}
                                {height > 30 && (
                                  <div className="truncate text-muted-foreground tabular-nums" data-testid={`cal-time-${sg.segKey}`}>
                                    {hhmm(sg.start)}–{hhmm(sg.end)}
                                    <span className="opacity-70"> · {formatDuration(getNetHours(ts))}</span>
                                  </div>
                                )}
                                {height > 46 && getCostCodeName(ts.costCodeId) !== "-" && (
                                  <div className="truncate opacity-80">
                                    {getCostCodeName(ts.costCodeId)}
                                  </div>
                                )}
                                {height > 62 && ts.description && (
                                  <div className="opacity-60 line-clamp-2 whitespace-pre-wrap break-words">
                                    {ts.description}
                                  </div>
                                )}
                              </div>
                            );
                          });
                        })()}

                        {/* Current-time line (today only) */}
                        {isToday && (() => {
                          const nowDec = nowTick.getHours() + nowTick.getMinutes() / 60;
                          if (nowDec < CAL_START_HOUR || nowDec > CAL_END_HOUR) return null;
                          return (
                            <div
                              className="absolute left-0 right-0 z-10 pointer-events-none"
                              style={{ top: (nowDec - CAL_START_HOUR) * CAL_HOUR_PX }}
                            >
                              <div className="h-[2px] bg-destructive" />
                              <div className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full bg-destructive" />
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })}

                </div>
              </div>
            );
          })()
        ) : filteredTimesheets.length === 0 ? (
          <EmptyState
            icon={Clock}
            title={timesheets.length === 0 ? "No timesheets yet" : "No timesheets found"}
            description={
              timesheets.length === 0
                ? "Track your team's hours against projects. Logged time flows through to job costs and payroll."
                : "Try adjusting your search or filter criteria."
            }
            action={
              timesheets.length === 0
                ? {
                    label: "Add Your First Timesheet",
                    onClick: () => {
                      setSelectedTimesheet(undefined);
                      setIsDialogOpen(true);
                    },
                    icon: Plus,
                    "data-testid": "button-add-first-timesheet",
                  }
                : undefined
            }
            variant="inline"
            className="h-full"
            data-testid="empty-state-timesheets"
          />
        ) : (
          <div className="mdt-scope h-full flex flex-col min-h-0" data-testid="timesheets-list">
            <MoradaTableToolbar
              state={tableState}
              columns={tableColumns}
              groups={tableGroups}
              sorts={tableSorts}
              testIdPrefix="timesheets"
              className={isMobile ? "pt-3" : "px-3 pt-1"}
            />
            <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-3 pt-3 pb-3"}>
              <MoradaDataTable
                rows={tableRows}
                rowKey={(t) => t._rowKey}
                columns={tableColumns}
                state={tableState}
                groups={tableGroups}
                sorts={tableSorts}
                testId="timesheets-table"
                selected={selectedKeys}
                onSelectedChange={onSelectedKeys}
                onRowClick={(t) => {
                  // Always open the parent timesheet even when clicking a split sub-row
                  const parent = filteredTimesheets.find((ts) => ts.id === t.id) ?? t;
                  setSelectedTimesheet(parent as Timesheet);
                  setIsDialogOpen(true);
                }}
                rowMenu={rowMenuItems}
                mobileCard={{
                  title: (t) => (
                    <span className="truncate">
                      {formatTimesheetDate(t.date, tsDateFormat)} · {getUserName(t.userId)}
                    </span>
                  ),
                  meta: (t) => (
                    <span className="truncate">
                      {[getProjectName(t.projectId), getCostCodeName(t._splitCostCodeId ?? t.costCodeId), t.status].filter(Boolean).join(" · ")}
                    </span>
                  ),
                  trailing: (t) => {
                    const hrs = t._splitDuration != null ? parseFloat(t._splitDuration) : getNetHours(t);
                    return <span className="text-[13px] font-semibold text-primary tabular-nums">{hrs > 0 ? formatDuration(hrs) : "—"}</span>;
                  },
                }}
              />
            </div>
          </div>
        )}
      </div>

      {filteredTimesheets.length > 0 && (
        <div className="flex-none sticky bottom-0 z-50 border-t border-border bg-muted/30">
          {(() => {
            const submittedEntries = filteredTimesheets.filter(ts => ts.status === "submitted");
            const approvedEntries  = filteredTimesheets.filter(ts => ts.status === "approved");
            const rejectedEntries  = filteredTimesheets.filter(ts => ts.status === "rejected");
            const submittedHrs = submittedEntries.reduce((s, ts) => s + getNetHours(ts), 0);
            const approvedHrs  = approvedEntries.reduce((s, ts) => s + getNetHours(ts), 0);
            const rejectedHrs  = rejectedEntries.reduce((s, ts) => s + getNetHours(ts), 0);
            const totalHrs     = filteredTimesheets.reduce((s, ts) => s + getNetHours(ts), 0);
            const entryCount   = filteredTimesheets.length;
            return (
              <div className="flex items-center justify-between gap-4 h-11 px-4">
                <div className="flex items-center gap-2">
                  <div className="w-[3px] h-3.5 rounded-full flex-shrink-0" style={{ background: "hsl(var(--teal))" }} aria-hidden="true" />
                  <span className="text-table text-muted-foreground">
                    {entryCount} {entryCount === 1 ? "entry" : "entries"}
                  </span>
                </div>
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-1.5">
                    <span className="text-data uppercase tracking-wider text-muted-foreground">Submitted</span>
                    <span className="text-table tabular-nums text-primary font-medium">
                      {submittedEntries.length} &middot; {formatDuration(submittedHrs)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-data uppercase tracking-wider text-muted-foreground">Approved</span>
                    <span className="text-table tabular-nums text-[hsl(var(--sage))] font-medium">
                      {approvedEntries.length} &middot; {formatDuration(approvedHrs)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-data uppercase tracking-wider text-muted-foreground">Rejected</span>
                    <span className="text-table tabular-nums text-[hsl(var(--coral))] font-medium">
                      {rejectedEntries.length} &middot; {formatDuration(rejectedHrs)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-data uppercase tracking-wider text-muted-foreground">Total</span>
                    <span className="text-table tabular-nums font-semibold text-foreground">
                      {formatDuration(totalHrs)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      <Dialog open={bulkEditOpen} onOpenChange={setBulkEditOpen}>
        <DialogContent className="sm:max-w-md" data-testid="dialog-bulk-edit-timesheets">
          <DialogHeader>
            <DialogTitle>Edit {selectedTimesheets.length} timesheet{selectedTimesheets.length === 1 ? "" : "s"}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground -mt-1">Tick what to change — everything else stays as it is.</p>
          <div className="space-y-3">
            {canViewTimesheetRates && (
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Checkbox checked={bulkEdit.rateOn} onCheckedChange={(v) => setBulkEdit((b) => ({ ...b, rateOn: v === true }))} data-testid="check-bulk-rate" />
                  Rate ($ per hour)
                </label>
                <Input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="e.g. 75"
                  value={bulkEdit.rate}
                  disabled={!bulkEdit.rateOn}
                  onChange={(e) => setBulkEdit((b) => ({ ...b, rate: e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1") }))}
                  data-testid="input-bulk-rate"
                />
                <p className="text-[11px] text-muted-foreground">Totals are recalculated. Split timesheets get the rate on every split; subcontractors stay $0.</p>
              </div>
            )}
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox checked={bulkEdit.costOn} onCheckedChange={(v) => setBulkEdit((b) => ({ ...b, costOn: v === true }))} data-testid="check-bulk-costcode" />
                Cost code
              </label>
              <CostCodeSelect
                value={bulkEdit.costCodeId}
                onValueChange={(v) => setBulkEdit((b) => ({ ...b, costCodeId: v }))}
                disabled={!bulkEdit.costOn}
                placeholder="Select cost code"
                data-testid="select-bulk-costcode"
              />
              <p className="text-[11px] text-muted-foreground">Not applied to split timesheets (they have several cost codes).</p>
            </div>
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox checked={bulkEdit.projectOn} onCheckedChange={(v) => setBulkEdit((b) => ({ ...b, projectOn: v === true }))} data-testid="check-bulk-project" />
                Project
              </label>
              <ProjectSelect
                value={bulkEdit.projectId || undefined}
                onValueChange={(v) => setBulkEdit((b) => ({ ...b, projectId: v }))}
                disabled={!bulkEdit.projectOn}
                data-testid="select-bulk-project"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setBulkEditOpen(false)}>Cancel</Button>
            <Button
              onClick={submitBulkEdit}
              disabled={
                bulkActionMutation.isPending ||
                (!bulkEdit.rateOn && !bulkEdit.costOn && !bulkEdit.projectOn) ||
                (bulkEdit.rateOn && bulkEdit.rate === "")
              }
              data-testid="button-bulk-edit-apply"
            >
              {bulkActionMutation.isPending ? "Saving…" : "Apply"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Floating bulk action bar (fixed at bottom, doesn't push layout) ── */}
      <BulkActionBar
        count={selectedTimesheets.length}
        summary={formatDuration(
          filteredTimesheets
            .filter(ts => selectedTimesheets.includes(ts.id))
            .reduce((s, ts) => s + getNetHours(ts), 0)
        )}
        onClear={() => setSelectedTimesheets([])}
        data-testid="bulk-action-bar-timesheets"
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-7 text-xs">
              <CircleCheck className="h-3.5 w-3.5 mr-1" />
              Change Status
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={() => bulkActionMutation.mutate({ ids: selectedTimesheets, action: "changeStatus", status: "submitted" })}>
              <div className="w-2 h-2 rounded-full mr-2 bg-muted-foreground" />
              Submitted
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => bulkActionMutation.mutate({ ids: selectedTimesheets, action: "changeStatus", status: "approved" })}>
              <div className="w-2 h-2 rounded-full mr-2 bg-sage" />
              Approved
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => bulkActionMutation.mutate({ ids: selectedTimesheets, action: "changeStatus", status: "rejected" })}>
              <div className="w-2 h-2 rounded-full mr-2 bg-coral" />
              Rejected
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          onClick={() => {
            setBulkEdit({ rateOn: false, rate: "", costOn: false, costCodeId: "", projectOn: false, projectId: "" });
            setBulkEditOpen(true);
          }}
          data-testid="button-bulk-edit-timesheets"
        >
          <Pencil className="h-3.5 w-3.5 mr-1" />
          Bulk edit
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={!allocateProjectId}
                onClick={() => setIsAllocateAllowanceOpen(true)}
                data-testid="button-bulk-allocate-allowance"
              >
                <Wallet className="h-3.5 w-3.5 mr-1" />
                Allowance
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">
            {allocateProjectId
              ? "Allocate selected timesheets to an allowance"
              : "Select entries from a single project to allocate"}
          </TooltipContent>
        </Tooltip>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs text-destructive border-destructive/30"
              disabled={bulkActionMutation.isPending}
              data-testid="button-bulk-delete-timesheets"
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" />
              Delete
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Delete {selectedTimesheets.length} timesheet{selectedTimesheets.length === 1 ? "" : "s"}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes the selected {selectedTimesheets.length === 1 ? "entry" : "entries"} and cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel data-testid="button-bulk-delete-cancel">Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => bulkActionMutation.mutate({ ids: selectedTimesheets, action: "delete" })}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                data-testid="button-bulk-delete-confirm"
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </BulkActionBar>

      <TimesheetDialog
        open={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        timesheet={selectedTimesheet}
        defaultProjectId={projectId}
        readonly={selectedTimesheet ? !canEditTimesheet(selectedTimesheet) : false}
        hasPrev={(() => {
          if (!selectedTimesheet) return false;
          const idx = filteredTimesheets.findIndex((t) => t.id === selectedTimesheet.id);
          return idx > 0;
        })()}
        hasNext={(() => {
          if (!selectedTimesheet) return false;
          const idx = filteredTimesheets.findIndex((t) => t.id === selectedTimesheet.id);
          return idx >= 0 && idx < filteredTimesheets.length - 1;
        })()}
        onNavigatePrev={() => {
          if (!selectedTimesheet) return;
          const idx = filteredTimesheets.findIndex((t) => t.id === selectedTimesheet.id);
          if (idx > 0) setSelectedTimesheet(filteredTimesheets[idx - 1]);
        }}
        onNavigateNext={() => {
          if (!selectedTimesheet) return;
          const idx = filteredTimesheets.findIndex((t) => t.id === selectedTimesheet.id);
          if (idx >= 0 && idx < filteredTimesheets.length - 1) {
            setSelectedTimesheet(filteredTimesheets[idx + 1]);
          }
        }}
      />

      <AlertDialog
        open={!!deleteCandidateId}
        onOpenChange={(o) => { if (!o) setDeleteCandidateId(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this timesheet?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the entry and cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-row-delete-cancel">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteCandidateId) {
                  bulkActionMutation.mutate({ ids: [deleteCandidateId], action: "delete" });
                }
                setDeleteCandidateId(null);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-row-delete-confirm"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <RapidApprovalModal
        open={isRapidApprovalOpen}
        onOpenChange={setIsRapidApprovalOpen}
        pendingTimesheets={pendingTimesheets}
        projects={projects}
        users={allUsersInclArchived.length ? allUsersInclArchived : users}
        costCodes={costCodes}
      />

      <SubcontractorPODialog
        open={isSubPODialogOpen}
        onOpenChange={setIsSubPODialogOpen}
        projectId={projectId}
        userIdFilter={selectedUsers.length > 0 ? selectedUsers : undefined}
        allowedTimesheetIds={filteredTimesheets.map((t) => t.id)}
      />

      {/* Allocate selected timesheets to a PC/PS allowance */}
      <Dialog
        open={isAllocateAllowanceOpen}
        onOpenChange={(o) => {
          setIsAllocateAllowanceOpen(o);
          if (!o) setAllocateAllowanceId("");
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Allocate to Allowance</DialogTitle>
          </DialogHeader>
          {(() => {
            const totalHrs = selectedTsObjects.reduce((s, ts) => s + timesheetHours(ts), 0);
            const totalCents = selectedTsObjects.reduce((s, ts) => s + timesheetTotalExGstCents(ts), 0);
            return (
              <div className="space-y-3">
                <div className="text-xs text-muted-foreground">
                  {selectedTsObjects.length} {selectedTsObjects.length === 1 ? "entry" : "entries"} ·{" "}
                  {formatDuration(totalHrs)} hrs
                  {canViewTimesheetRates && <> · {formatCents(totalCents)} ex GST</>}
                  {" — "}
                  {getProjectName(allocateProjectId)}
                </div>
                <div className="max-h-64 overflow-auto space-y-1">
                  {loadingAllowances ? (
                    <div className="text-sm text-muted-foreground py-4 text-center">Loading allowances…</div>
                  ) : allocateAllowances.length === 0 ? (
                    <div className="text-sm text-muted-foreground py-4 text-center">
                      No allowances on this project
                    </div>
                  ) : (
                    allocateAllowances.map((a: any) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setAllocateAllowanceId(a.id)}
                        className={`w-full text-left px-2 py-1.5 border rounded-md text-xs hover-elevate flex items-center justify-between gap-2 ${
                          allocateAllowanceId === a.id ? "bg-primary/10 border-primary/40" : ""
                        }`}
                        data-testid={`allowance-option-${a.id}`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate">{a.description}</span>
                          {a.groupName && (
                            <span className="block truncate text-muted-foreground/70 text-[10px]">{a.groupName}</span>
                          )}
                        </span>
                        <Badge variant="secondary" className="text-data shrink-0">
                          {a.allowance === "Prime Cost" ? "PC" : "PS"}
                        </Badge>
                      </button>
                    ))
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setIsAllocateAllowanceOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    disabled={!allocateAllowanceId || allocateAllowanceMutation.isPending}
                    onClick={() => {
                      if (allocateProjectId) {
                        allocateAllowanceMutation.mutate({
                          estimateItemId: allocateAllowanceId,
                          projectId: allocateProjectId,
                          timesheetIds: selectedTimesheets,
                        });
                      }
                    }}
                    data-testid="button-confirm-allocate-allowance"
                  >
                    {allocateAllowanceMutation.isPending ? "Allocating…" : "Allocate"}
                  </Button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      <TimesheetImportDialog
        open={isImportOpen}
        onOpenChange={setIsImportOpen}
        projects={projects}
        users={users}
        costCodes={costCodes}
        defaultProjectId={projectId}
        onImported={() => queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] })}
      />
    </div>
  );
}
