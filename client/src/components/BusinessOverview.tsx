import { useState, useEffect, useMemo } from "react";
import type { AssignablePerson } from "@shared/assignable";
import { createPortal } from "react-dom";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
  Plus, 
  Settings, 
  SlidersHorizontal,
  ChevronDown, 
  MoreHorizontal,
  Check, 
  PlusCircle,
  Trash2,
  GripVertical,
  X,
  Building2,
  Palette,
  Pencil,
  Users,
  Lock,
  Globe,
  Shield,
  LayoutGrid,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { type KPIPeriod } from "./business-widgets/kpiDefinitions";
import {
  Dialog,
  DialogContent,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { Widget } from "@/types/widgets";
import type { UserRole, User } from "@shared/schema";
import { dashboardConfigs, dashboardPersistence, getAvailableWidgets } from "./dashboard/DashboardWidgetRegistry";
import { GstBasisProvider, GstBasisToggle } from "./business-widgets/gstBasis";
import DashboardWidgetContainer from "./dashboard/DashboardWidgetContainer";

// Per-dashboard config: widget registry + persisted-layout keys (unchanged)
const businessDashboard = dashboardConfigs.business;
const businessPersistence = dashboardPersistence.business;
import {
  BusinessFinancialsMenuItems,
  FinancialSummaryFoldedRow,
} from "./business-widgets/BusinessFinancialsWidget";
import {
  ActiveProjectsFoldedRow,
  ActiveProjectsMenuItems,
} from "./business-widgets/BusinessActiveProjectsWidget";
import { LeadsFoldedRow, LeadsMenuItems } from "./business-widgets/BusinessLeadsWidget";
import {
  BusinessPnLHeaderExtra,
  BusinessPnLMenuItems,
} from "./business-widgets/BusinessPnLWidget";
import { BusinessRevenuePeriodTabs } from "./business-widgets/BusinessRevenueWidget";
import { BusinessCashFlowViewToggle } from "./business-widgets/BusinessCashFlowWidget";
import DashboardThemeSettings from "./DashboardThemeSettings";
import { useAuth } from "@/hooks/use-auth";
import { useFinancialPermission, usePermission } from "@/hooks/use-permission";
import type { DashboardTheme, Company, BusinessDashboardView } from "@shared/schema";
import { useToast } from "@/hooks/use-toast";
import { AddWidgetPicker } from "@/components/business-widgets/AddWidgetPicker";
import { migrateRetiredWidgets } from "@shared/dashboardRetired";
import { 
  DndContext, 
  closestCenter, 
  KeyboardSensor, 
  PointerSensor, 
  useSensor, 
  useSensors,
  DragEndEvent
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  rectSortingStrategy
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

const DEFAULT_WIDGETS: Widget[] = [
  { id: "1", type: "businessKPIs", title: "Business KPIs", size: "xl", dimensions: { columns: 8 } },
  { id: "2", type: "businessQuickActions", title: "Quick Actions", size: "sm", dimensions: { columns: 2 } },
  { id: "3", type: "businessActivity", title: "Recent Activity", size: "md", dimensions: { columns: 3 } },
  { id: "4", type: "businessAlerts", title: "Alerts & Reminders", size: "md", dimensions: { columns: 3 } },
  // Figma 36:590: KPI row → Active Projects board full width → Financial
  // Summary; Leads folded underneath.
  { id: "5", type: "businessProjects", title: "Active Projects", size: "xl", dimensions: { columns: 8 } },
  { id: "6", type: "businessFinancials", title: "Financial Summary", size: "xl", dimensions: { columns: 8 } },
  { id: "8", type: "businessLeads", title: "Leads", size: "xl", dimensions: { columns: 8 }, config: { folded: true } },
  { id: "7", type: "businessTimesheets", title: "Timesheets", size: "md", dimensions: { columns: 4 } },
];

function BusinessKpisPeriodTabs({
  widget,
  onUpdate,
}: {
  widget: Widget;
  onUpdate: (widget: Widget) => void;
}) {
  const period = ((widget.config?.period as KPIPeriod) || "month") as KPIPeriod;
  const setPeriod = (p: KPIPeriod) => {
    onUpdate({ ...widget, config: { ...(widget.config || {}), period: p } });
  };
  const options: { value: KPIPeriod; label: string; aria: string }[] = [
    { value: "month", label: "M", aria: "Month to date" },
    { value: "quarter", label: "Q", aria: "Quarter to date" },
    { value: "year", label: "FY", aria: "Financial year to date" },
  ];
  return (
    <div className="flex items-center gap-1" data-testid="kpi-period-tabs">
      {options.map((o) => {
        const active = period === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => setPeriod(o.value)}
            aria-label={o.aria}
            title={o.aria}
            className={cn(
              "text-[12px] transition-colors pb-0.5 min-w-5 text-center",
              active
                ? "text-bp-purple font-medium border-b-2 border-bp-purple"
                : "text-bp-muted hover:text-bp-card-foreground",
            )}
            data-testid={`kpi-period-${o.value}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function BusinessKpisMenuItems({
  widget,
  onUpdate,
  onOpenEdit,
}: {
  widget: Widget;
  onUpdate: (widget: Widget) => void;
  onOpenEdit: () => void;
}) {
  // Unset = Auto (tiles fill the width); see BusinessKPIsWidget.
  const columns = ([1, 2, 3, 4].includes(widget.config?.columns)
    ? widget.config!.columns
    : "auto") as "auto" | 1 | 2 | 3 | 4;
  const setColumns = (n: "auto" | 1 | 2 | 3 | 4) => {
    const { columns: _old, ...rest } = widget.config || {};
    onUpdate({ ...widget, config: n === "auto" ? rest : { ...rest, columns: n } });
  };
  // Saved per widget in its config, like Columns. No value = Tiles, so
  // existing dashboards don't change.
  const view: "tiles" | "list" = widget.config?.view === "list" ? "list" : "tiles";
  const setView = (v: "tiles" | "list") => {
    const { view: _old, ...rest } = widget.config || {};
    onUpdate({ ...widget, config: v === "tiles" ? rest : { ...rest, view: v } });
  };
  return (
    <>
      <DropdownMenuItem onClick={onOpenEdit} data-testid="kpi-menu-edit">
        <Pencil className="h-3.5 w-3.5 mr-2" />
        Edit KPIs
      </DropdownMenuItem>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid="kpi-menu-view">
          View: {view === "list" ? "List" : "Tiles"}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {(["tiles", "list"] as const).map((v) => (
            <DropdownMenuItem key={v} onClick={() => setView(v)} data-testid={`kpi-menu-view-${v}`}>
              <Check className={cn("h-3.5 w-3.5 mr-2", view === v ? "opacity-100" : "opacity-0")} />
              {v === "list" ? "List" : "Tiles"}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {view === "tiles" && (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid="kpi-menu-columns">
          Columns
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {(["auto", 1, 2, 3, 4] as const).map((n) => (
            <DropdownMenuItem
              key={n}
              onClick={() => setColumns(n)}
              data-testid={`kpi-menu-columns-${n}`}
            >
              <Check
                className={cn(
                  "h-3.5 w-3.5 mr-2",
                  columns === n ? "opacity-100" : "opacity-0",
                )}
              />
              {n === "auto" ? "Auto" : n}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      )}
    </>
  );
}

function SortableWidget({
  widget,
  onUpdate,
  onRemove,
  isConfiguring,
  onConfigure,
  themeStyle,
  readOnly,
  viewId,
}: {
  widget: Widget;
  onUpdate: (widget: Widget) => void;
  onRemove: (id: string) => void;
  isConfiguring: boolean;
  onConfigure: (id: string | null) => void;
  themeStyle?: { className: string; style?: React.CSSProperties };
  /** The viewer can't save this view's layout, so hide arrange controls. */
  readOnly: boolean;
  /** Saved dashboard view this widget sits on (null = the built-in default). */
  viewId: string | null;
}) {
  const [isResizing, setIsResizing] = useState(false);
  const hasFinancialAccess = useFinancialPermission();
  const definitionForPerm = businessDashboard.getDefinition(widget.type);
  const reqPerm = definitionForPerm?.requiredPermission;
  const hasSpecificPermission = usePermission(
    reqPerm?.key ?? "__noop__",
    reqPerm?.action ?? "view",
  );

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: widget.id, disabled: isResizing || readOnly });

  const definition = businessDashboard.getDefinition(widget.type);
  if (!definition) return null;

  const WidgetComponent = definition.component;
  const isLocked = definition.requiredPermission
    ? !hasSpecificPermission
    : !!definition.financialGated && !hasFinancialAccess;
  const isFinancialSummary = widget.type === "businessFinancials";
  // Financial Summary isn't shown at all without the permission (the server
  // won't send its figures either), rather than as a locked card.
  if (isFinancialSummary && isLocked) return null;

  const sizeClasses: Record<string, string> = {
    sm: "md:col-span-2",
    md: "md:col-span-4",
    lg: "md:col-span-6",
    xl: "md:col-span-8",
  };

  const getColSpanClass = () => {
    if (widget.dimensions?.columns) {
      const colSpanMap: Record<number, string> = {
        1: 'md:col-span-1',
        2: 'md:col-span-2', 
        3: 'md:col-span-3',
        4: 'md:col-span-4',
        5: 'md:col-span-5',
        6: 'md:col-span-6',
        7: 'md:col-span-7',
        8: 'md:col-span-8',
      };
      return colSpanMap[widget.dimensions.columns] || sizeClasses[widget.size];
    }
    return sizeClasses[widget.size];
  };

  const handleResizeEnd = (columns: number, height: number) => {
    onUpdate({
      ...widget,
      dimensions: { columns, height }
    });
  };

  const style = {
    transform: CSS.Transform.toString(transform),
    transition: isResizing ? 'none' : transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const isActiveProjects = widget.type === "businessProjects";
  const isLeads = widget.type === "businessLeads";
  if ((isActiveProjects || isLeads) && widget.config?.folded === true) {
    const Folded = isActiveProjects ? ActiveProjectsFoldedRow : LeadsFoldedRow;
    return (
      <div ref={setNodeRef} style={style} className="md:col-span-8">
        <Folded widget={widget} onUpdate={onUpdate} onRemove={readOnly ? undefined : () => onRemove(widget.id)} />
      </div>
    );
  }

  // Widgets that bring their own folded row (registry FoldedRow).
  if (definition.FoldedRow && widget.config?.folded === true) {
    const Folded = definition.FoldedRow;
    return (
      <div ref={setNodeRef} style={style} className="md:col-span-8">
        <Folded
          widget={widget}
          onUpdate={onUpdate}
          dashboardViewId={viewId ?? undefined}
          onRemove={readOnly ? undefined : () => onRemove(widget.id)}
        />
      </div>
    );
  }

  if (isFinancialSummary && widget.config?.folded === true) {
    return (
      <div ref={setNodeRef} style={style} className="md:col-span-8">
        <FinancialSummaryFoldedRow
          widget={widget}
          dashboardViewId={viewId ?? undefined}
          onUpdate={onUpdate}
          onRemove={readOnly ? undefined : () => onRemove(widget.id)}
        />
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={getColSpanClass()}
    >
      <DashboardWidgetContainer
        variant="business"
        title={widget.title}
        icon={<definition.icon className="h-3.5 w-3.5" />}
        onRemove={readOnly ? undefined : () => onRemove(widget.id)}
        onConfigure={
          // These two open their own Edit dialog from the ⋮ menu.
          readOnly || widget.type === "businessKPIs" || isFinancialSummary || isActiveProjects || isLeads || definition.ownEdit
            ? undefined
            : definition.configurable
            ? () => onConfigure(widget.id)
            : undefined
        }
        dragHandleProps={readOnly ? undefined : { ...attributes, ...listeners }}
        onResizeEnd={readOnly ? undefined : handleResizeEnd}
        // Same per-field fallback as the personal dashboard: the default
        // layouts and any saved one carry columns but no height, so without
        // this the registry's defaultRowSpan only ever applied to widgets
        // added by hand from the picker.
        dimensions={{
          columns: widget.dimensions?.columns ?? definition.defaultColumns,
          // The KPI List view sizes to its rows (no empty space under the
          // last one); a saved height still applies to Tiles.
          height:
            // Active Projects is a fixed-height strip and Leads sizes to its
            // rows: neither takes a saved height.
            (widget.type === "businessKPIs" && widget.config?.view === "list") || isFinancialSummary || isActiveProjects || isLeads || definition.ownEdit
              ? undefined
              : widget.dimensions?.height ??
                (definition.defaultRowSpan ? definition.defaultRowSpan * 120 : undefined),
        }}
        isResizing={isResizing}
        setIsResizing={setIsResizing}
        themeClassName={themeStyle?.className}
        themeStyleOverride={themeStyle?.style}
        accent={definition.accent}
        locked={isLocked}
        headerExtra={
          widget.type === "businessKPIs" ? (
            <BusinessKpisPeriodTabs widget={widget} onUpdate={onUpdate} />
          ) : widget.type === "businessPnL" ? (
            <BusinessPnLHeaderExtra widget={widget} onUpdate={onUpdate} />
          ) : widget.type === "businessRevenue" ? (
            // The tabs emit a partial ({ config }) with no id, which matched no
            // widget in handleWidgetUpdate — so the range never changed.
            <BusinessRevenuePeriodTabs
              widget={widget}
              onUpdate={(updates) => onUpdate({ ...widget, ...updates })}
            />
          ) : widget.type === "businessCashFlow" && hasFinancialAccess ? (
            <BusinessCashFlowViewToggle
              widget={widget}
              onUpdate={(updates) => onUpdate({ ...widget, ...updates })}
            />
          ) : undefined
        }
        extraMenuItems={
          readOnly ? undefined : widget.type === "businessKPIs" ? (
            <BusinessKpisMenuItems
              widget={widget}
              onUpdate={onUpdate}
              onOpenEdit={() => onConfigure(widget.id)}
            />
          ) : widget.type === "businessFinancials" ? (
            <BusinessFinancialsMenuItems
              widget={widget}
              dashboardViewId={viewId ?? undefined}
              onUpdate={onUpdate}
              onOpenEdit={() => onConfigure(widget.id)}
            />
          ) : widget.type === "businessPnL" ? (
            <BusinessPnLMenuItems widget={widget} onUpdate={onUpdate} />
          ) : isActiveProjects ? (
            <ActiveProjectsMenuItems widget={widget} onUpdate={onUpdate} onOpenEdit={() => onConfigure(widget.id)} />
          ) : isLeads ? (
            <LeadsMenuItems widget={widget} onUpdate={onUpdate} />
          ) : definition.MenuItems ? (
            <definition.MenuItems
              widget={widget}
              onUpdate={onUpdate}
              dashboardViewId={viewId ?? undefined}
              onOpenEdit={() => onConfigure(widget.id)}
            />
          ) : undefined
        }
      >
        <WidgetComponent
          widget={widget}
          onUpdate={onUpdate}
          onRemove={onRemove}
          isConfiguring={isConfiguring}
          onCloseConfig={() => onConfigure(null)}
          dashboardViewId={viewId ?? undefined}
        />
      </DashboardWidgetContainer>
    </div>
  );
}

export default function BusinessOverview() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [widgets, setWidgets] = useState<Widget[]>(DEFAULT_WIDGETS);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [isAddingWidget, setIsAddingWidget] = useState(false);
  const [configuringWidget, setConfiguringWidget] = useState<string | null>(null);
  const [isCreatingView, setIsCreatingView] = useState(false);
  const [newViewName, setNewViewName] = useState("");
  const [isThemeSettingsOpen, setIsThemeSettingsOpen] = useState(false);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const findSlot = () => {
      const el = document.getElementById("business-toolbar-slot");
      setToolbarSlot(el);
    };
    findSlot();
    const id = window.setTimeout(findSlot, 0);
    return () => window.clearTimeout(id);
  }, []);
  const [editingView, setEditingView] = useState<BusinessDashboardView | null>(null);
  const [editViewName, setEditViewName] = useState("");
  const [editVisibility, setEditVisibility] = useState<"everyone" | "roles" | "users" | "private">("everyone");
  const [editAllowedRoleIds, setEditAllowedRoleIds] = useState<string[]>([]);
  const [editAllowedUserIds, setEditAllowedUserIds] = useState<string[]>([]);
  const [viewPendingDelete, setViewPendingDelete] = useState<BusinessDashboardView | null>(null);
  // Mirror the server's rules in routes.ts (PATCH/DELETE business-dashboard-views).
  const isCompanyAdminEdit = usePermission("admin.company", "edit");
  const isCompanyAdminDelete = usePermission("admin.company", "delete");

  const { data: company } = useQuery<Company>({
    queryKey: [`/api/companies/${user?.companyId}`],
    enabled: !!user?.companyId,
  });

  const { data: theme } = useQuery<DashboardTheme | null>({
    queryKey: ["/api/dashboard-themes/business"],
  });

  // Fetch views from database
  const { data: savedViews = [], isLoading: viewsLoading } = useQuery<BusinessDashboardView[]>({
    queryKey: businessPersistence.viewsQueryKey,
  });

  // Fetch roles and users for access control
  const { data: roles = [] } = useQuery<UserRole[]>({
    queryKey: ["/api/user-roles"],
  });

  const { data: users = [] } = useQuery<AssignablePerson[]>({
    queryKey: ["/api/users/assignable"],
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Active view key for localStorage (just stores which view is selected)
  const activeViewKey = businessPersistence.activeViewStorageKey(user?.id);

  /**
   * Show a saved view's widgets. Widgets retired in the picker rebuild are
   * swapped in place for their replacement (or dropped if it's already
   * there), saved back when this person may edit the view, and a one-off
   * note says where each went.
   */
  const loadViewWidgets = (view: BusinessDashboardView) => {
    const raw = (view.widgets as Widget[]) || DEFAULT_WIDGETS;
    const m = migrateRetiredWidgets(raw);
    setWidgets(m.widgets);
    if (!m.changed) return;
    if (canEditLayout(view)) {
      apiRequest(`/api/business-dashboard-views/${view.id}`, "PATCH", { widgets: m.widgets })
        .then(() => queryClient.invalidateQueries({ queryKey: businessPersistence.viewsQueryKey }))
        .catch(() => {});
    }
    const seenKey = `morada:retired-widget-notes:${user?.id ?? "anon"}`;
    const seen = new Set<string>(JSON.parse(localStorage.getItem(seenKey) || "[]"));
    const fresh = m.notes.filter((n) => !seen.has(n));
    if (fresh.length) {
      fresh.forEach((n) => seen.add(n));
      localStorage.setItem(seenKey, JSON.stringify(Array.from(seen)));
      toast({ title: "Dashboard updated", description: fresh.join(" ") });
    }
  };

  // Initialize active view when views are loaded
  useEffect(() => {
    if (savedViews.length > 0 && !activeViewId) {
      const storedActiveId = localStorage.getItem(activeViewKey);
      const storedView = storedActiveId ? savedViews.find(v => v.id === storedActiveId) : null;
      const defaultView = savedViews.find(v => v.isDefault) || savedViews[0];
      const viewToUse = storedView || defaultView;
      
      if (viewToUse) {
        setActiveViewId(viewToUse.id);
        loadViewWidgets(viewToUse);
      }
    }
  }, [savedViews, activeViewId]);

  // Mutation to update a view
  const updateViewMutation = useMutation({
    mutationFn: async ({ viewId, updates }: { viewId: string; updates: Partial<BusinessDashboardView> }) => {
      return apiRequest(`/api/business-dashboard-views/${viewId}`, "PATCH", updates);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: businessPersistence.viewsQueryKey });
    },
    onError: (error) => {
      toast({ title: "Failed to save changes", variant: "destructive" });
      console.error("Failed to update view:", error);
    },
  });

  // Mutation to create a view
  const createViewMutation = useMutation({
    mutationFn: async (data: { name: string; widgets: Widget[] }) => {
      return apiRequest("/api/business-dashboard-views", "POST", {
        name: data.name,
        widgets: data.widgets,
        visibility: "everyone",
        displayOrder: savedViews.length,
      });
    },
    onSuccess: (newView) => {
      queryClient.invalidateQueries({ queryKey: businessPersistence.viewsQueryKey });
      setActiveViewId(newView.id);
      setWidgets((newView.widgets as Widget[]) || DEFAULT_WIDGETS);
      localStorage.setItem(activeViewKey, newView.id);
      setIsCreatingView(false);
      setNewViewName("");
      toast({ title: "View created successfully" });
    },
    onError: (error) => {
      toast({ title: "Failed to create view", variant: "destructive" });
      console.error("Failed to create view:", error);
    },
  });

  // Mutation to delete a view
  const deleteViewMutation = useMutation({
    mutationFn: async (viewId: string) => {
      return apiRequest(`/api/business-dashboard-views/${viewId}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: businessPersistence.viewsQueryKey });
      toast({ title: "View deleted" });
    },
    onError: (error: any) => {
      const message = error?.message || "Failed to delete view";
      toast({ title: message, variant: "destructive" });
    },
  });

  const handleWidgetUpdate = (updatedWidget: Widget) => {
    const newWidgets = widgets.map(w =>
      w.id === updatedWidget.id ? updatedWidget : w
    );
    setWidgets(newWidgets);
    // A viewer who can't save this view can still flip a period tab for
    // themselves; it just isn't persisted (the server would 403 it).
    if (layoutEditable) updateCurrentView(newWidgets);
  };

  const handleWidgetRemove = (widgetId: string) => {
    const newWidgets = widgets.filter(w => w.id !== widgetId);
    setWidgets(newWidgets);
    updateCurrentView(newWidgets);
  };

  const handleAddWidget = (type: string): string | null => {
    const definition = businessDashboard.getDefinition(type);
    if (!definition || definition.retired || definition.comingSoon) return null;

    const fallbackColumns =
      definition.defaultSize === 'xl' ? 8 :
      definition.defaultSize === 'lg' ? 6 :
      definition.defaultSize === 'md' ? 4 : 2;

    const newWidget: Widget = {
      id: Date.now().toString(),
      type,
      title: definition.name,
      size: definition.defaultSize,
      dimensions: {
        columns: definition.defaultColumns ?? fallbackColumns,
        ...(definition.defaultRowSpan ? { height: definition.defaultRowSpan * 120 } : {}),
      },
    };

    const newWidgets = [...widgets, newWidget];
    setWidgets(newWidgets);
    updateCurrentView(newWidgets);
    return newWidget.id;
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = widgets.findIndex(w => w.id === active.id);
    const newIndex = widgets.findIndex(w => w.id === over.id);
    
    const newWidgets = arrayMove(widgets, oldIndex, newIndex);
    setWidgets(newWidgets);
    updateCurrentView(newWidgets);
  };

  const updateCurrentView = (newWidgets: Widget[]) => {
    if (!activeViewId) return;
    updateViewMutation.mutate({ viewId: activeViewId, updates: { widgets: newWidgets } });
  };

  const switchView = (viewId: string) => {
    const view = savedViews.find(v => v.id === viewId);
    if (view) {
      setActiveViewId(viewId);
      loadViewWidgets(view);
      localStorage.setItem(activeViewKey, viewId);
    }
  };

  const createNewView = () => {
    if (!newViewName.trim()) return;
    createViewMutation.mutate({
      name: newViewName.trim(),
      widgets: [...DEFAULT_WIDGETS],
    });
  };

  const createEmptyView = () => {
    const baseName = "New View";
    const existing = new Set(savedViews.map(v => v.name));
    let n = savedViews.length + 1;
    let name = `${baseName} ${n}`;
    while (existing.has(name)) {
      n++;
      name = `${baseName} ${n}`;
    }
    createViewMutation.mutate({ name, widgets: [] });
  };

  const deleteView = (viewId: string) => {
    const view = savedViews.find(v => v.id === viewId);
    if (!view || view.isDefault) {
      toast({ title: "Cannot delete the default view", variant: "destructive" });
      return;
    }
    
    deleteViewMutation.mutate(viewId);
    
    if (activeViewId === viewId) {
      const defaultView = savedViews.find(v => v.isDefault) || savedViews.find(v => v.id !== viewId);
      if (defaultView) {
        setActiveViewId(defaultView.id);
        loadViewWidgets(defaultView);
        localStorage.setItem(activeViewKey, defaultView.id);
      }
    }
  };

  const openEditView = (view: BusinessDashboardView) => {
    setEditingView(view);
    setEditViewName(view.name);
    setEditVisibility((view.visibility as "everyone" | "roles" | "users" | "private") || "everyone");
    setEditAllowedRoleIds(view.allowedRoleIds || []);
    setEditAllowedUserIds(view.allowedUserIds || []);
  };

  const closeEditView = () => {
    setEditingView(null);
    setEditViewName("");
    setEditVisibility("everyone");
    setEditAllowedRoleIds([]);
    setEditAllowedUserIds([]);
  };

  const saveEditView = () => {
    if (!editingView || !editViewName.trim()) return;
    
    const updates: Partial<BusinessDashboardView> = {
      name: editViewName.trim(),
      visibility: editVisibility,
      allowedRoleIds: editVisibility === "roles" ? editAllowedRoleIds : null,
      allowedUserIds: editVisibility === "users" ? editAllowedUserIds : null,
    };
    
    updateViewMutation.mutate(
      { viewId: editingView.id, updates },
      {
        onSuccess: () => {
          toast({ title: "View updated successfully" });
          closeEditView();
        },
      }
    );
  };

  /** Rename / change who can see it. */
  const canEditView = (view: BusinessDashboardView) => {
    if (!user) return false;
    return view.createdById === user.id || isCompanyAdminEdit;
  };

  /** Arrange widgets. Anyone may arrange the company's default view. */
  const canEditLayout = (view: BusinessDashboardView | undefined) => {
    if (!view) return false;
    return canEditView(view) || (view.isDefault && view.visibility === "everyone");
  };

  const canDeleteView = (view: BusinessDashboardView) => {
    if (!user || view.isDefault) return false;
    return view.createdById === user.id || isCompanyAdminDelete;
  };

  const activeView = savedViews.find(v => v.id === activeViewId);
  const layoutEditable = canEditLayout(activeView);
  const canFinancialDashboard = usePermission("dashboard.financial", "view");
  // Financial Summary isn't offered without the permission.
  const availableWidgets = getAvailableWidgets("business").filter(
    (d) => d.type !== "businessFinancials" || canFinancialDashboard,
  );
  const addedWidgetTypes = new Set(
    widgets
      .filter(w => !businessDashboard.getDefinition(w.type)?.multiInstance)
      .map(w => w.type)
  );

  const getBackgroundStyle = () => {
    if (!theme) return {};

    if (theme.backgroundType === "color" && theme.backgroundColor && theme.backgroundColor !== "#f8fafc") {
      return { backgroundColor: theme.backgroundColor };
    } else if (theme.backgroundType === "gradient" && theme.backgroundGradient) {
      return { background: theme.backgroundGradient };
    } else if (theme.backgroundType === "image" && theme.backgroundImage) {
      return { 
        backgroundImage: `url(${theme.backgroundImage})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
      };
    }
    return {};
  };

  const getWidgetStyle = (): { className: string; style?: React.CSSProperties } => {
    if (!theme) return { className: "" };
    const opacity = (theme.widgetOpacity ?? 100) / 100;
    if (theme.widgetBackgroundType === "frosted") {
      return { 
        className: "backdrop-blur-sm", 
        style: { backgroundColor: `hsl(var(--card) / ${opacity * 0.8})` }
      };
    }
    if (theme.widgetBackgroundType === "transparent") {
      return { 
        className: "border-white/20", 
        style: { backgroundColor: 'transparent' }
      };
    }
    if (opacity < 1) {
      return { 
        className: "", 
        style: { backgroundColor: `hsl(var(--card) / ${opacity})` }
      };
    }
    return { className: "" };
  };

  const hexToRgba = (hex: string, opacity: number) => {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${opacity / 100})`;
  };

  // Show loading state while views are loading
  const isInitializing = viewsLoading || (savedViews.length > 0 && !activeViewId);

  if (isInitializing) {
    return (
      <div className="flex flex-col h-full items-center justify-center" data-testid="business-overview-loading">
        <div className="text-muted-foreground text-sm">Loading dashboard...</div>
      </div>
    );
  }

  const toolbar = (
    <>
        <div className="flex items-center gap-1 mr-1 max-w-[60vw] overflow-x-auto self-stretch">
          {savedViews.map((view) => {
            const isActive = view.id === activeViewId;
            const VisIcon =
              view.visibility === "private" ? Lock :
              view.visibility === "roles" ? Shield :
              view.visibility === "users" ? Users : null;
            return (
              <div key={view.id} className="relative group flex items-center flex-shrink-0 self-stretch">
                <button
                  type="button"
                  onClick={() => switchView(view.id)}
                  className={`relative h-full pl-2 pr-1 text-xs flex items-center gap-1.5 transition-colors bg-transparent border-0 ${
                    isActive
                      ? 'text-primary font-semibold'
                      : 'text-muted-foreground hover:text-foreground font-medium'
                  }`}
                  data-testid={`tab-view-${view.id}`}
                >
                  {VisIcon && <VisIcon className="w-3 h-3 text-muted-foreground" />}
                  <span className="truncate max-w-[140px]">{view.name}</span>
                  {isActive && (
                    <div className="absolute -bottom-px left-0 right-0 h-0.5 bg-primary" />
                  )}
                </button>
                {isActive && (canEditView(view) || canDeleteView(view)) ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="h-5 w-4 flex items-center justify-center rounded hover-elevate active-elevate-2 mr-1 opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 transition-opacity"
                        data-testid={`view-menu-${view.id}`}
                        aria-label="View options"
                      >
                        <MoreHorizontal className="w-3 h-3 text-muted-foreground" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-40">
                      {canEditView(view) && (
                        <DropdownMenuItem
                          className="text-xs flex items-center gap-2"
                          onClick={() => openEditView(view)}
                          data-testid={`edit-view-${view.id}`}
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Rename</span>
                        </DropdownMenuItem>
                      )}
                      {canDeleteView(view) && (
                        <DropdownMenuItem
                          className="text-xs flex items-center gap-2 text-destructive focus:text-destructive"
                          onClick={() => setViewPendingDelete(view)}
                          data-testid={`delete-view-${view.id}`}
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <div className="w-4 mr-1" aria-hidden />
                )}
              </div>
            );
          })}
        </div>

        <GstBasisToggle />

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={createEmptyView}
              disabled={createViewMutation.isPending}
              className="h-6 w-6 flex items-center justify-center rounded-md border border-border/50 hover-elevate active-elevate-2 disabled:opacity-50"
              data-testid="button-new-view"
              aria-label="New view"
            >
              <Plus className="h-3 w-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">New view</TooltipContent>
        </Tooltip>

        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <button
                  className="h-6 w-6 flex items-center justify-center rounded-md border border-border/50 hover-elevate active-elevate-2"
                  data-testid="button-dashboard-settings"
                  aria-label="Customize dashboard"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                </button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">Customize dashboard</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-44">
            {layoutEditable && (
              <>
                <DropdownMenuItem
                  className="text-xs flex items-center gap-2"
                  onClick={() => setIsAddingWidget(true)}
                  data-testid="menu-add-widget"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Widget</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              className="text-xs flex items-center gap-2"
              onClick={() => setIsThemeSettingsOpen(true)}
              data-testid="menu-theme-settings"
            >
              <Palette className="w-3 h-3" />
              <span>Theme Settings</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
    </>
  );

  return (
    <GstBasisProvider>
    <div className="flex flex-col h-full px-4 pt-2" data-testid="business-overview">
      {toolbarSlot && createPortal(toolbar, toolbarSlot)}

      {/* Widget Grid with Theme Background */}
      <div 
        className="flex-1 overflow-auto rounded-lg relative"
        style={getBackgroundStyle()}
      >
        {/* Overlay for image backgrounds */}
        {theme?.backgroundType === "image" && theme.overlayEnabled && (
          <div 
            className="absolute inset-0 pointer-events-none rounded-lg"
            style={{ 
              backgroundColor: hexToRgba(theme.overlayColor || '#000000', theme.overlayOpacity || 40),
              backdropFilter: theme.blurStrength ? `blur(${theme.blurStrength}px)` : undefined,
            }}
          />
        )}
        
        <div className="relative p-1 md:p-4">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={widgets.map(w => w.id)} strategy={rectSortingStrategy}>
              {/* Phones (< md) stack every widget full width; the 8-column grid starts at md. */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-8">
                {widgets.map(widget => (
                  <SortableWidget
                    key={widget.id}
                    widget={widget}
                    onUpdate={handleWidgetUpdate}
                    onRemove={handleWidgetRemove}
                    isConfiguring={configuringWidget === widget.id}
                    onConfigure={setConfiguringWidget}
                    themeStyle={getWidgetStyle()}
                    readOnly={!layoutEditable}
                    viewId={activeViewId}
                  />
                ))}
                {widgets.length === 0 && (
                  <div className="col-span-full flex items-center justify-center py-16">
                    <div className="flex flex-col items-center text-center gap-3 max-w-sm">
                      <div className="h-10 w-10 rounded-md bg-muted flex items-center justify-center">
                        <LayoutGrid className="h-5 w-5 text-muted-foreground" />
                      </div>
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold">This view is empty</h3>
                        <p className="text-xs text-muted-foreground">Add widgets to build your business overview.</p>
                      </div>
                      {layoutEditable && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setIsAddingWidget(true)}
                          data-testid="button-add-first-widget"
                        >
                          <Plus className="h-3.5 w-3.5 mr-1.5" />
                          Add widget
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      </div>

      <AddWidgetPicker
        open={isAddingWidget}
        onOpenChange={setIsAddingWidget}
        definitions={availableWidgets}
        addedTypes={new Set(widgets.map((w) => w.type))}
        viewName={activeView?.name ?? "Overview"}
        onAdd={handleAddWidget}
        onUndo={handleWidgetRemove}
      />

      <Dialog open={isCreatingView} onOpenChange={setIsCreatingView}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create New View</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="view-name">View Name</Label>
              <Input
                id="view-name"
                value={newViewName}
                onChange={(e) => setNewViewName(e.target.value)}
                placeholder="Enter view name..."
                data-testid="new-view-name-input"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsCreatingView(false)}>
              Cancel
            </Button>
            <Button onClick={createNewView} disabled={!newViewName.trim()} data-testid="create-view-button">
              Create View
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!viewPendingDelete} onOpenChange={(open) => !open && setViewPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{viewPendingDelete?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the view and its layout for everyone who can see it. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="cancel-delete-view">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (viewPendingDelete) deleteView(viewPendingDelete.id);
                setViewPendingDelete(null);
              }}
              data-testid="confirm-delete-view"
            >
              Delete view
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <DashboardThemeSettings
        open={isThemeSettingsOpen}
        onOpenChange={setIsThemeSettingsOpen}
        dashboardType="business"
      />

      {/* Edit View Dialog */}
      <Dialog open={!!editingView} onOpenChange={(open) => !open && closeEditView()}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit View</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-view-name">View Name</Label>
              <Input
                id="edit-view-name"
                value={editViewName}
                onChange={(e) => setEditViewName(e.target.value)}
                placeholder="Enter view name..."
                data-testid="edit-view-name-input"
              />
            </div>

            {editingView?.isDefault ? (
              <p className="text-xs text-muted-foreground">
                This is the company's default view, so everyone can always see it.
              </p>
            ) : (
            <div className="space-y-3">
              <Label>Who can view this?</Label>
              <RadioGroup 
                value={editVisibility} 
                onValueChange={(value) => setEditVisibility(value as typeof editVisibility)}
                className="space-y-2"
              >
                <div className="flex items-center space-x-3 p-2 rounded-md border hover-elevate cursor-pointer">
                  <RadioGroupItem value="everyone" id="visibility-everyone" />
                  <Label htmlFor="visibility-everyone" className="flex items-center gap-2 cursor-pointer flex-1">
                    <Globe className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="text-sm font-medium">Everyone</div>
                      <div className="text-xs text-muted-foreground">All team members can see this view</div>
                    </div>
                  </Label>
                </div>

                <div className="flex items-center space-x-3 p-2 rounded-md border hover-elevate cursor-pointer">
                  <RadioGroupItem value="roles" id="visibility-roles" />
                  <Label htmlFor="visibility-roles" className="flex items-center gap-2 cursor-pointer flex-1">
                    <Shield className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="text-sm font-medium">Specific Roles</div>
                      <div className="text-xs text-muted-foreground">Only selected roles can see this view</div>
                    </div>
                  </Label>
                </div>

                <div className="flex items-center space-x-3 p-2 rounded-md border hover-elevate cursor-pointer">
                  <RadioGroupItem value="users" id="visibility-users" />
                  <Label htmlFor="visibility-users" className="flex items-center gap-2 cursor-pointer flex-1">
                    <Users className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="text-sm font-medium">Specific Users</div>
                      <div className="text-xs text-muted-foreground">Only selected users can see this view</div>
                    </div>
                  </Label>
                </div>

                <div className="flex items-center space-x-3 p-2 rounded-md border hover-elevate cursor-pointer">
                  <RadioGroupItem value="private" id="visibility-private" />
                  <Label htmlFor="visibility-private" className="flex items-center gap-2 cursor-pointer flex-1">
                    <Lock className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="text-sm font-medium">Private</div>
                      <div className="text-xs text-muted-foreground">Only you can see this view</div>
                    </div>
                  </Label>
                </div>
              </RadioGroup>
            </div>
            )}

            {!editingView?.isDefault && editVisibility === "roles" && (
              <div className="space-y-2">
                <Label>Select Roles</Label>
                <ScrollArea className="h-32 border rounded-md p-2">
                  <div className="space-y-2">
                    {roles.map((role) => (
                      <label key={role.id} className="flex items-center gap-2 cursor-pointer">
                        <Checkbox
                          checked={editAllowedRoleIds.includes(role.id)}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setEditAllowedRoleIds([...editAllowedRoleIds, role.id]);
                            } else {
                              setEditAllowedRoleIds(editAllowedRoleIds.filter(id => id !== role.id));
                            }
                          }}
                        />
                        <span className="text-sm">{role.name}</span>
                      </label>
                    ))}
                    {roles.length === 0 && (
                      <div className="text-xs text-muted-foreground">No roles available</div>
                    )}
                  </div>
                </ScrollArea>
              </div>
            )}

            {!editingView?.isDefault && editVisibility === "users" && (
              <div className="space-y-2">
                <Label>Select Users</Label>
                <ScrollArea className="h-32 border rounded-md p-2">
                  <div className="space-y-2">
                    {users.filter(u => u.id !== user?.id).map((u) => (
                      <label key={u.id} className="flex items-center gap-2 cursor-pointer">
                        <Checkbox
                          checked={editAllowedUserIds.includes(u.id)}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setEditAllowedUserIds([...editAllowedUserIds, u.id]);
                            } else {
                              setEditAllowedUserIds(editAllowedUserIds.filter(id => id !== u.id));
                            }
                          }}
                        />
                        <span className="text-sm">{u.firstName} {u.lastName || ''}</span>
                      </label>
                    ))}
                    {users.filter(u => u.id !== user?.id).length === 0 && (
                      <div className="text-xs text-muted-foreground">No other users available</div>
                    )}
                  </div>
                </ScrollArea>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeEditView}>
              Cancel
            </Button>
            <Button 
              onClick={saveEditView} 
              disabled={!editViewName.trim() || updateViewMutation.isPending}
              data-testid="save-view-button"
            >
              {updateViewMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </GstBasisProvider>
  );
}
