import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import {
  ArrowLeft, CheckSquare, ChevronsDownUp, ChevronsUpDown, FolderPlus, Layers, MoreHorizontal, Pencil, Plus,
  Search, Settings, Trash2,
} from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { usePageCrumbs } from "@/components/layout/PageFrame";
import { PageToolbar, ToolbarPrimaryButton } from "@/components/layout/PageToolbar";
import { templateSaveQueue, type TemplateItemsSaveQueue, type TemplateSaveStatus } from "@/components/estimates/TemplateItemsSaveQueue";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToastAction } from "@/components/ui/toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { toast as toastFn, useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { auDate } from "@shared/auDate";
import type { ScopeTemplate } from "@shared/schema";
import { scopeLoadSummary, type ScopeLoadResult } from "@shared/scopeTemplateLoad";
import { AddToProjectDialog } from "@/components/scope/AddToProjectDialog";
import { ChecklistEditor } from "@/components/scope/ChecklistEditor";
import { InlineAddItemRow } from "@/components/scope/InlineAddItemRow";
import { AddItemDialog, AddStageDialog } from "@/components/scope/ScopeDialogs";
import { DrawerHeading, ScopeItemDrawer } from "@/components/scope/ScopeItemDrawer";
import { ScopeItemRow, type RowActions } from "@/components/scope/ScopeItemRow";
import { ScopeStageSection } from "@/components/scope/ScopeStageSection";
import {
  CollapseStagesButton, CollapsingSearch, FAINT_TEXT, PhoneSearchRow, PhoneStagePicker, SLIM_SCROLL,
  SaveStatePill, ScopeFilter, StageRail, useStageScroll, type SaveState,
} from "@/components/scope/ScopeUI";
import { checklistLineMatches, isChecklistItem, normaliseSearch } from "@/components/scope/checklistCollapse";
import { dropStageId, noShift, scopeCollision } from "@/components/scope/scopeDnd";
import { moveInTemplate, parseScopeTemplateData, scopeTemplateBlob, settingsChange, type ScopeTemplateBlob } from "@/components/scope/scopeTemplateSave";
import { buildStageViews, countsLabel, itemNeighbours, plural, scopeTotals } from "@/components/scope/scopeView";
import type { ChecklistItem } from "@/components/scope/types";
import { useItemExpansion } from "@/components/scope/useItemExpansion";
import { normaliseType, useScopeVisibility } from "@/components/scope/useScopeVisibility";

interface TemplateStage {
  id: string;
  name: string;
  sortOrder: number;
  /** Crew type set before it left the screens. Kept as saved. */
  type?: string;
}

interface TemplateItem {
  id: string;
  title: string;
  description?: string;
  itemType?: string;
  quantity?: number;
  rate?: number;
  stageId?: string;
  sortOrder: number;
  /** Checklist items only: the lines, in order. Templates have no ticks. */
  checklistItems?: Array<{ id: string; text: string }>;
  /** Crew tag set before it left the screens. Kept as saved; Load Template still reads it. */
  crewType?: string | null;
}

interface TemplateData {
  stages: TemplateStage[];
  items: TemplateItem[];
}

const SAVE_STATE: Record<TemplateSaveStatus, SaveState> = { idle: "saved", saving: "saving", retrying: "saving", failed: "failed" };

/** Template lines ⇄ the shared editor's shape (always unticked). */
const toEditorLines = (lines?: Array<{ id: string; text: string }>): ChecklistItem[] =>
  (lines || []).map((l) => ({ id: l.id, text: l.text, completed: false }));
const fromEditorLines = (lines: ChecklistItem[]) => lines.map((l) => ({ id: l.id, text: l.text }));

type OpenDialog =
  | { kind: "stage" }
  | { kind: "item" }
  | { kind: "itemsToProject" }
  | { kind: "stageToProject"; stageId: string };

export default function ScopeTemplateDetail() {
  const params = useParams<{ templateId: string }>();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const phone = useIsMobile();

  // ── Saving (round 9 follow-up) ─────────────────────────────────────────────
  // Every change is an updater on the LATEST cached template: it shows at once
  // and the complete state goes through one save queue per template: one
  // PATCH at a time, newest state only, failed edits kept with a Retry.
  // "Saved" shows only while that queue is empty, so only once the server has
  // confirmed everything.
  const detailKey = ["/api/scope-templates", params.templateId];
  const [saveStatus, setSaveStatus] = useState<TemplateSaveStatus>("idle");
  const saveQueue = useMemo(() => {
    if (!params.templateId) return null;
    const id = params.templateId;
    const q: TemplateItemsSaveQueue<ScopeTemplateBlob> = templateSaveQueue<ScopeTemplateBlob>(`scope-template:${id}`, () => ({
      send: (blob) => apiRequest(`/api/scope-templates/${id}`, "PATCH", blob),
      // For "Last updated".
      onSent: () => queryClient.setQueryData<ScopeTemplate>(["/api/scope-templates", id], (old) => old && { ...old, updatedAt: new Date() }),
      onRetrying: () => toastFn({
        title: "Couldn't save — your changes are kept; retrying",
        variant: "destructive",
      }),
      onGaveUp: () => toastFn({
        title: "Couldn't save — your changes are kept",
        description: "Check your connection, then try again.",
        variant: "destructive",
        action: <ToastAction altText="Retry" onClick={() => { void q.retry(); }}>Retry</ToastAction>,
      }),
      // The cache already holds what was sent; only the list needs the new name / updatedAt.
      onDrained: () => { queryClient.invalidateQueries({ queryKey: ["/api/scope-templates"], exact: true }); },
    }));
    return q;
  }, [params.templateId]);
  useEffect(() => {
    if (!saveQueue) return;
    setSaveStatus(saveQueue.getStatus());
    return saveQueue.subscribe(() => setSaveStatus(saveQueue.getStatus()));
  }, [saveQueue]);

  const { data: template, isLoading, isError, refetch } = useQuery<ScopeTemplate | null>({
    queryKey: detailKey,
    queryFn: async () => {
      // Read after anything still being sent, and keep edits that failed to
      // send: the next save would otherwise start from a copy without them.
      await saveQueue?.whenIdle();
      const res = await fetch(`/api/scope-templates/${params.templateId}`, { credentials: "include" });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to fetch template");
      const row = await res.json();
      const kept = saveQueue?.peekPending();
      return kept ? { ...row, ...kept } : row;
    },
    enabled: !!params.templateId,
  });

  usePageCrumbs([
    { label: "Templates", href: "/templates" },
    { label: "Scope templates", href: "/scope-templates" },
    { label: template?.name ?? (isLoading ? "Scope template" : "Not found"), pending: isLoading },
  ]);

  /** Apply a change to the newest cached template, show it, and queue the full state. Null = nothing changed. */
  const commitTemplate = (change: (cur: ScopeTemplateBlob) => Partial<ScopeTemplateBlob> | null) => {
    const cached = queryClient.getQueryData<ScopeTemplate>(detailKey);
    if (!cached || !saveQueue) return;
    const cur = scopeTemplateBlob(cached as any);
    const changed = change(cur);
    if (!changed) return;
    const next: ScopeTemplateBlob = { ...cur, ...changed };
    // A refetch landing now would put the old copy back over this edit.
    void queryClient.cancelQueries({ queryKey: detailKey, exact: true });
    queryClient.setQueryData<ScopeTemplate>(detailKey, {
      ...cached,
      name: next.name,
      category: next.category,
      description: next.description,
      templateData: next.templateData as any,
    });
    void saveQueue.push(next);
  };

  /** Structural edits: each one starts from the newest stages + items, never a render-time copy. */
  const updateTemplateData = (fn: (d: TemplateData) => TemplateData) =>
    commitTemplate((cur) => {
      const now = cur.templateData as unknown as TemplateData;
      const next = fn(now);
      return next === now ? null : { templateData: next as any };
    });

  const templateData = useMemo(() => parseScopeTemplateData(template?.templateData) as unknown as TemplateData, [template?.templateData]);
  const { items } = templateData;
  const stageById = new Map(templateData.stages.map((s) => [s.id, s]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const { canSee, typeLabel, typeOptions, typeGroups } = useScopeVisibility();

  // ── What's on screen ──────────────────────────────────────────────────────
  const [search, setSearch] = useState("");
  const [types, setTypes] = useState<ReadonlySet<string>>(new Set());
  const [hideEmpty, setHide] = useState(false);
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [railOpen, setRailOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 1100);
  const [searching, setSearching] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [selectedItems, setSelectedItems] = useState<ReadonlySet<string>>(new Set());
  const closeDialog = () => setDialog(null);
  const setHideEmpty = (on: boolean) => { setHide(on); if (on) setRevealed(new Set()); };
  const searchActive = normaliseSearch(search) !== "";
  const narrowed = searchActive || types.size > 0;

  const itemsByStage = useMemo(() => {
    const map = new Map<string, TemplateItem[]>();
    for (const item of items) {
      const key = item.stageId ?? "";
      const list = map.get(key);
      if (list) list.push(item); else map.set(key, [item]);
    }
    map.forEach((list) => list.sort((a, b) => a.sortOrder - b.sortOrder));
    return map;
  }, [items]);

  const views = useMemo(() => buildStageViews(
    templateData.stages.map((s) => ({ id: s.id, name: s.name, order: s.sortOrder })),
    { canSee, itemsOf: (id) => itemsByStage.get(id) ?? [], search, types, typeGroups, hideEmpty, revealed },
  ), [templateData.stages, canSee, itemsByStage, search, types, typeGroups, hideEmpty, revealed]);
  const shown = views.filter((v) => v.visible);
  const totals = scopeTotals(views);

  const [closedDuringSearch, setClosedDuringSearch] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { if (!searchActive) setClosedDuringSearch(new Set()); }, [searchActive]);
  const searchOpened = useMemo(
    () => new Set(searchActive ? items.filter((i) => isChecklistItem(i as any) && checklistLineMatches(i as any, search)).map((i) => i.id) : []),
    [items, searchActive, search],
  );
  const expansion = useItemExpansion({ searchOpened, closedDuringSearch });
  /** A row's chevron. View only: the template is never touched. */
  const toggleItem = (id: string) => {
    const open = expansion.isOpen(id);
    if (searchOpened.has(id)) {
      setClosedDuringSearch((prev) => { const next = new Set(prev); if (open) next.add(id); else next.delete(id); return next; });
    } else expansion.override(id, !open);
  };

  const { activeId, jump, sync, scrollerProps } = useStageScroll();
  useEffect(() => { sync(); }, [sync, shown.length, collapsed, phone]);
  const openStage = (id: string) => {
    setRevealed((prev) => new Set(prev).add(id));
    setCollapsed((prev) => { const next = new Set(prev); next.delete(id); return next; });
  };
  const jumpTo = (id: string) => {
    openStage(id);
    jump(id);
  };
  const allStagesOpen = shown.every((v) => !collapsed.has(v.stage.id));
  const toggleAllStages = () => setCollapsed(allStagesOpen ? new Set(templateData.stages.map((s) => s.id)) : new Set());
  const toggleStage = (id: string) => setCollapsed((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  // ── Edits ─────────────────────────────────────────────────────────────────
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const handleDragEnd = (event: DragEndEvent) => {
    setDragId(null);
    setOverId(null);
    if (!event.over) return;
    const from = String(event.active.id);
    const to = dropStageId(String(event.over.id)) ?? String(event.over.id);
    updateTemplateData(d => moveInTemplate(d, from, to));
  };

  const handleAddStage = (name: string) => {
    const id = crypto.randomUUID();
    updateTemplateData(d => ({ ...d, stages: [...d.stages, { id, name, sortOrder: d.stages.length }] }));
    closeDialog();
    openStage(id);
    jump(id);
  };

  const handleRenameStage = (stageId: string, name: string) => {
    updateTemplateData(d => ({ ...d, stages: d.stages.map((s) => (s.id === stageId ? { ...s, name } : s)) }));
  };

  const handleDeleteStage = (stageId: string) => {
    if ((itemsByStage.get(stageId)?.length ?? 0) > 0) {
      toast({
        title: "Cannot delete stage",
        description: "Stage must be empty before deleting. Move or delete items first.",
        variant: "destructive",
      });
      return;
    }
    updateTemplateData(d => ({
      ...d,
      stages: d.stages.filter((s) => s.id !== stageId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((s, sortOrder) => ({ ...s, sortOrder })),
    }));
  };

  const handleAddItem = (item: { title: string; itemType: string; stageId: string }) => {
    const id = crypto.randomUUID();
    updateTemplateData(d => ({
      ...d,
      items: [...d.items, {
        id,
        description: "",
        ...item,
        ...(item.itemType === "checklist" ? { checklistItems: [] } : {}),
        sortOrder: Math.max(-1, ...d.items.filter((i) => i.stageId === item.stageId).map((i) => i.sortOrder)) + 1,
      }],
    }));
    openStage(item.stageId);
    return id;
  };

  /** One item's changed fields only: quantity, rate and everything else on it stay as they are. */
  const handleSaveEdit = (itemId: string, patch: Partial<TemplateItem>) => {
    updateTemplateData(d => ({
      ...d,
      items: d.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)),
    }));
  };

  const handleMoveToStage = (itemId: string, stageId: string) => {
    updateTemplateData(d => moveInTemplate(d, itemId, stageId));
  };

  const handleChangeLines = (itemId: string, lines: Array<{ id: string; text: string }>) => {
    updateTemplateData(d => ({ ...d, items: d.items.map((i) => (i.id === itemId ? { ...i, checklistItems: lines } : i)) }));
  };

  const handleDeleteItem = (itemId: string) => {
    if (detailId === itemId) setDetailId(null);
    setSelectedItems((prev) => { const next = new Set(prev); next.delete(itemId); return next; });
    updateTemplateData(d => ({ ...d, items: d.items.filter((i) => i.id !== itemId) }));
  };

  // Settings: typed into a local draft, saved once when you leave the field.
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState({ name: "", category: "", description: "" });
  useEffect(() => {
    if (settingsDialogOpen && template) {
      setSettingsDraft({ name: template.name ?? "", category: template.category ?? "", description: template.description ?? "" });
    }
    // Only when the dialog opens: a save landing while it is open must not reset what you are typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsDialogOpen]);
  const saveSetting = (field: "name" | "category" | "description") => {
    const cached = queryClient.getQueryData<ScopeTemplate>(detailKey);
    if (!cached) return;
    const change = settingsChange(field, settingsDraft[field], scopeTemplateBlob(cached as any));
    if (change) commitTemplate(() => change);
    else if (field === "name") setSettingsDraft(d => ({ ...d, name: cached.name ?? "" }));
  };
  /** Closing the dialog (Done, Esc, outside click) saves whatever is still typed — Esc skips the field's blur. */
  const closeSettings = () => {
    const cached = queryClient.getQueryData<ScopeTemplate>(detailKey);
    if (cached) {
      const cur = scopeTemplateBlob(cached as any);
      const change = (["name", "category", "description"] as const)
        .reduce<Partial<ScopeTemplateBlob>>((acc, f) => ({ ...acc, ...(settingsChange(f, settingsDraft[f], cur) ?? {}) }), {});
      if (Object.keys(change).length > 0) commitTemplate(() => change);
    }
    setSettingsDialogOpen(false);
  };

  // ── Bulk select and Add to project ────────────────────────────────────────
  const onScreen = shown.flatMap((v) => v.shown.map((r) => r.item.id));
  const allSelected = onScreen.length > 0 && onScreen.every((id) => selectedItems.has(id));
  const toggleSelectAll = () => setSelectedItems(allSelected ? new Set() : new Set(onScreen));

  // The same safe load as Scope › Load Template: adds only, skips what's
  // already there, one transaction.
  const addToProject = useMutation({
    mutationFn: async ({ project, ...what }: { project: { id: string; name: string }; itemIds?: string[]; stageName?: string }): Promise<ScopeLoadResult> => {
      // The server copies its own saved template, so send any edits first.
      if (saveQueue?.hasUnsaved() && !(await saveQueue.retry())) throw new Error("The template has changes that aren't saved yet.");
      await saveQueue?.whenIdle();
      const path = what.stageName ? "apply-stage" : "apply";
      return apiRequest(`/api/scope-templates/${params.templateId}/${path}`, "POST", { projectId: project.id, ...what });
    },
    onSuccess: (result, { project, itemIds }) => {
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${project.id}/scope`] });
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${project.id}/scope-stages`] });
      if (itemIds) setSelectedItems(new Set());
      closeDialog();
      toast({ title: `Added to ${project.name}`, description: scopeLoadSummary(result) });
    },
    onError: (err: any) => toast({ title: "Not added to the project", description: err?.message || "Nothing was added. Try again.", variant: "destructive" }),
  });

  // ── Row actions: one object for the life of the page, always current ──────
  const openItem = (id: string) => setDetailId(id);
  const checkItem = (id: string) => setSelectedItems((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const latest = useRef({ openItem, toggleItem, checkItem, handleChangeLines, handleDeleteItem });
  latest.current = { openItem, toggleItem, checkItem, handleChangeLines, handleDeleteItem };
  const actions = useMemo<RowActions>(() => ({
    open: (id) => latest.current.openItem(id),
    toggle: (id) => latest.current.toggleItem(id),
    check: (id) => latest.current.checkItem(id),
    changeLines: (id, lines) => latest.current.handleChangeLines(id, fromEditorLines(lines)),
    menu: (id) => (
      <>
        <DropdownMenuItem onClick={() => latest.current.openItem(id)} data-testid={`menu-edit-${id}`}><Pencil className="mr-2 h-3.5 w-3.5" />Edit</DropdownMenuItem>
        <DropdownMenuItem className="text-destructive" onClick={() => latest.current.handleDeleteItem(id)} data-testid={`menu-delete-${id}`}><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>
      </>
    ),
  }), []);

  const neighbours = itemNeighbours(views, detailId);
  const stepTo = (id: string) => {
    const stageId = itemById.get(id)?.stageId;
    if (stageId) openStage(stageId);
    setDetailId(id);
  };
  // Stepping with ↑ ↓ keeps the open item's row in view.
  useEffect(() => {
    if (detailId) document.querySelector(`[data-testid="scope-item-row-${detailId}"]`)?.scrollIntoView({ block: "nearest" });
  }, [detailId]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const collision = useMemo(() => {
    const ids = new Set(templateData.stages.map((s) => s.id));
    return scopeCollision((id) => ids.has(id));
  }, [templateData.stages]);
  const sortableIds = useMemo(() => [...templateData.stages.map((s) => s.id), ...items.map((i) => i.id)], [templateData.stages, items]);

  if (isLoading) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading template…</div>;
  }
  if (!template) {
    return (
      <EmptyState
        variant="inline"
        icon={Layers}
        title={isError ? "Template didn't load" : "Template not found"}
        action={isError
          ? { label: "Try again", onClick: () => void refetch() }
          : { label: "Back to scope templates", onClick: () => navigate("/scope-templates"), icon: ArrowLeft }}
        className="py-16"
      />
    );
  }

  const saveState = SAVE_STATE[saveStatus];
  const savePill = <SaveStatePill state={saveState} onRetry={() => { void saveQueue?.retry(); }} testId="scope-template" />;
  const emptyHidden = narrowed ? 0 : views.length - shown.length;
  const counts = countsLabel(totals.stages, totals.items);
  const updated = auDate(template.updatedAt ?? template.createdAt);
  const currentStage = shown.some((v) => v.stage.id === activeId) ? activeId : shown[0]?.stage.id ?? null;
  const dragKind = dragId ? (stageById.has(dragId) ? "stage" as const : "item" as const) : null;
  const detail = detailId ? itemById.get(detailId) : undefined;
  const detailView = detail ? views.find((v) => v.stage.id === detail.stageId) : undefined;
  const orderedStages = views.map((v) => v.stage);

  const pageMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn("flex items-center justify-center rounded-md text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]", phone ? "h-10 w-10" : "h-7 w-7")} aria-label="More" data-testid="button-template-options">
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {phone && (
          <>
            <DropdownMenuItem onClick={() => setDialog({ kind: "stage" })} data-testid="option-add-stage"><Plus className="mr-2 h-3.5 w-3.5" />Add stage</DropdownMenuItem>
            <DropdownMenuItem onClick={toggleAllStages} data-testid="option-collapse-stages">
              {allStagesOpen ? <ChevronsDownUp className="mr-2 h-3.5 w-3.5" /> : <ChevronsUpDown className="mr-2 h-3.5 w-3.5" />}{allStagesOpen ? "Collapse all stages" : "Expand all stages"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onClick={toggleSelectAll} disabled={onScreen.length === 0} data-testid="option-select-all"><CheckSquare className="mr-2 h-3.5 w-3.5" />{allSelected ? "Clear selection" : "Select all items"}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setDialog({ kind: "itemsToProject" })} disabled={selectedItems.size === 0} data-testid="option-add-to-project"><FolderPlus className="mr-2 h-3.5 w-3.5" />Add selected to project</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setSettingsDialogOpen(true)} data-testid="option-settings"><Settings className="mr-2 h-3.5 w-3.5" />Settings</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const dropFor = (item: TemplateItem): "above" | "below" | null => {
    const moving = dragId ? itemById.get(dragId) : undefined;
    if (!moving || overId !== item.id || moving.id === item.id) return null;
    return moving.stageId === item.stageId && moving.sortOrder > item.sortOrder ? "above" : "below";
  };

  return (
    <div className="mdt-scope relative flex h-full min-h-0 flex-col overflow-hidden bg-[hsl(var(--sheet))]" data-testid="page-scope-template">
      {phone ? (
        <>
          <div className="flex min-h-[52px] shrink-0 items-center gap-1 border-b border-[hsl(var(--sheet-border))] pr-1">
            <button type="button" className="flex h-11 w-10 shrink-0 items-center justify-center text-muted-foreground" onClick={() => navigate("/scope-templates")} aria-label="Back to scope templates" data-testid="button-back"><ArrowLeft className="h-5 w-5" /></button>
            <div className="min-w-0 flex-1 py-1.5">
              <h1 className="break-words text-[15px] font-semibold leading-5" data-testid="text-template-name">{template.name}</h1>
              {/* Wraps rather than truncates: the year must never be cut off. */}
              <div className="flex flex-wrap items-center gap-x-2">
                <p className={cn("text-[11px] leading-4 tracking-tight tabular-nums", FAINT_TEXT)} data-testid="text-template-subtitle">
                  {counts}{updated && <> · <span className="whitespace-nowrap">{updated}</span></>}
                </p>
                {savePill}
              </div>
            </div>
            <ScopeFilter groups={typeGroups} picked={types} onChange={setTypes} phone />
            <button type="button" className="flex h-10 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground" aria-label="Search" onClick={() => setSearching(true)} data-testid="button-open-search"><Search className="h-4 w-4" /></button>
            {pageMenu}
          </div>
          {(searching || searchActive) && <PhoneSearchRow value={search} onChange={setSearch} onClose={() => setSearching(false)} placeholder="Search template" />}
          <PhoneStagePicker views={shown} emptyHidden={emptyHidden} hideEmpty={hideEmpty} onHideEmpty={setHideEmpty} activeId={currentStage} onJump={jumpTo} mode="count" />
        </>
      ) : (
        <>
          <header className="shrink-0 px-5 pb-2.5 pt-3.5">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-[19px] font-semibold leading-6" data-testid="text-template-name">{template.name}</h1>
              {savePill}
            </div>
            <p className={cn("text-xs tabular-nums", FAINT_TEXT)} data-testid="text-template-subtitle">{[counts, updated && `Last updated ${updated}`].filter(Boolean).join(" · ")}</p>
          </header>
          <PageToolbar
            className="border-t"
            filter={(
              <>
                <ScopeFilter groups={typeGroups} picked={types} onChange={setTypes} />
                <CollapsingSearch value={search} onChange={setSearch} placeholder="Search template" />
                <CollapseStagesButton allOpen={allStagesOpen} onToggle={toggleAllStages} />
              </>
            )}
            action={(
              <>
                <button type="button" className="inline-flex h-7 items-center gap-1 rounded-md border border-[hsl(var(--sheet-border))] px-2 text-[11.5px] font-medium text-foreground hover:bg-[hsl(var(--mdt-hover))]" onClick={() => setDialog({ kind: "stage" })} data-testid="button-add-stage"><Plus className="h-3.5 w-3.5" />Stage</button>
                <ToolbarPrimaryButton icon={Plus} onClick={() => setDialog({ kind: "item" })} data-testid="button-add-item">Item</ToolbarPrimaryButton>
                {pageMenu}
              </>
            )}
          />
        </>
      )}

      {selectedItems.size > 0 && (
        <div className="flex min-h-[36px] shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[hsl(var(--sheet-border))] bg-[#F3EFF7] px-4 py-1 text-xs dark:bg-[#3A3344]" data-testid="template-selection-bar">
          <span className="font-semibold tabular-nums">{selectedItems.size} selected</span>
          <button type="button" className="min-h-[28px] font-medium text-primary hover:underline" onClick={() => setDialog({ kind: "itemsToProject" })} data-testid="button-add-to-project">Add to project</button>
          {!allSelected && <button type="button" className="min-h-[28px] text-muted-foreground hover:underline" onClick={toggleSelectAll} data-testid="button-select-all">Select all</button>}
          <button type="button" className="min-h-[28px] text-muted-foreground hover:underline" onClick={() => setSelectedItems(new Set())} data-testid="button-clear-selection">Clear</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {!phone && (
          <StageRail views={shown} emptyHidden={emptyHidden} activeId={currentStage} onJump={jumpTo} hideEmpty={hideEmpty} onHideEmpty={setHideEmpty} mode="count" open={railOpen} onOpenChange={setRailOpen} />
        )}
        <div {...scrollerProps} className={cn("relative min-w-0 flex-1 overflow-y-auto overflow-x-hidden", SLIM_SCROLL, phone && "pb-24")} data-testid="scope-scroller">
          {shown.length === 0 && narrowed ? (
            <EmptyState
              variant="inline"
              icon={Search}
              title="No matching scope items"
              action={searchActive
                ? { label: "Clear search", onClick: () => { setSearch(""); setTypes(new Set()); }, "data-testid": "button-clear-search" }
                : { label: "Clear filter", onClick: () => setTypes(new Set()), "data-testid": "button-clear-filter" }}
              className="py-16"
            />
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={collision}
              onDragStart={(e) => setDragId(String(e.active.id))}
              onDragOver={(e) => setOverId(e.over ? String(e.over.id) : null)}
              onDragEnd={handleDragEnd}
              onDragCancel={() => { setDragId(null); setOverId(null); }}
            >
              <SortableContext items={sortableIds} strategy={noShift}>
                {shown.map((v) => {
                  const stage = stageById.get(v.stage.id)!;
                  const adding = addingTo === stage.id;
                  return (
                    <ScopeStageSection
                      key={stage.id}
                      view={v}
                      mode="template"
                      phone={phone}
                      collapsed={!narrowed && collapsed.has(stage.id)}
                      onToggle={() => toggleStage(stage.id)}
                      onAddItem={() => { openStage(stage.id); setAddingTo(stage.id); }}
                      addItemTestId={`button-add-item-${stage.id}`}
                      onRename={(name) => handleRenameStage(stage.id, name)}
                      editing={renaming === stage.id}
                      onEditing={(on) => setRenaming(on ? stage.id : null)}
                      dragging={dragKind}
                      menu={(
                        <>
                          {phone && <DropdownMenuItem onClick={() => { openStage(stage.id); setAddingTo(stage.id); }} data-testid={`menu-add-item-${stage.id}`}><Plus className="mr-2 h-3.5 w-3.5" />Add item</DropdownMenuItem>}
                          <DropdownMenuItem onClick={() => setRenaming(stage.id)} data-testid={`menu-rename-stage-${stage.id}`}><Pencil className="mr-2 h-3.5 w-3.5" />Rename stage</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setDialog({ kind: "stageToProject", stageId: stage.id })} data-testid={`menu-add-stage-to-project-${stage.id}`}><FolderPlus className="mr-2 h-3.5 w-3.5" />Add to project</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive" onClick={() => handleDeleteStage(stage.id)} data-testid={`menu-delete-stage-${stage.id}`}><Trash2 className="mr-2 h-3.5 w-3.5" />Delete stage</DropdownMenuItem>
                        </>
                      )}
                    >
                      {(v.shown.length > 0 || adding) && (
                        <>
                          {v.shown.map(({ item }) => (
                            <ScopeItemRow
                              key={item.id}
                              item={item}
                              mode="template"
                              depth={0}
                              open={expansion.isOpen(item.id)}
                              typeLabel={typeLabel(item.itemType)}
                              active={detailId === item.id}
                              checked={selectedItems.has(item.id)}
                              phone={phone}
                              drop={dropFor(item)}
                              actions={actions}
                            />
                          ))}
                          {adding && <InlineAddItemRow kind="select" stage={stage.name} typeOptions={typeOptions} onSave={(title, itemType) => handleAddItem({ title, itemType, stageId: stage.id })} onCancel={() => setAddingTo(null)} />}
                        </>
                      )}
                    </ScopeStageSection>
                  );
                })}
              </SortableContext>
              <DragOverlay dropAnimation={null}>
                {dragId && (
                  <div className="flex h-9 w-[360px] max-w-[80vw] items-center rounded-md border border-[#87749A] bg-[hsl(var(--sheet))] px-3 text-[12.5px] font-medium shadow-lg">
                    <span className="truncate">{stageById.get(dragId)?.name ?? itemById.get(dragId)?.title}</span>
                  </div>
                )}
              </DragOverlay>
            </DndContext>
          )}
        </div>
      </div>

      {phone && !detail && (
        <button type="button" className="absolute bottom-[calc(1.25rem+env(safe-area-inset-bottom))] right-4 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-primary text-white shadow-lg" aria-label="Add item" onClick={() => setDialog({ kind: "item" })} data-testid="button-phone-add-item">
          <Plus className="h-5 w-5" />
        </button>
      )}

      {detail && !phone && <div className="pointer-events-none absolute inset-0 z-20 bg-[#2C2825]/[0.04]" aria-hidden />}
      {detail && (
        <ScopeItemDrawer
          item={detail}
          meta={[detailView && `Stage ${detailView.position} · ${detailView.stage.name}`, updated && `Template updated ${updated}`].filter(Boolean).join(" · ")}
          typeLabel={typeLabel(detail.itemType)}
          typeOptions={typeOptions}
          saveState={saveState}
          onRetry={() => { void saveQueue?.retry(); }}
          onSave={(patch) => handleSaveEdit(detail.id, patch)}
          onClose={() => setDetailId(null)}
          onPrev={neighbours.prev ? () => stepTo(neighbours.prev!) : undefined}
          onNext={neighbours.next ? () => stepTo(neighbours.next!) : undefined}
          phone={phone}
          testId="template-item-detail-panel"
        >
          {normaliseType(detail.itemType) === "checklist" && (
            <>
              <DrawerHeading>Checklist</DrawerHeading>
              <ChecklistEditor
                itemId={detail.id}
                lines={toEditorLines(detail.checklistItems)}
                scope="template"
                large={phone}
                onChange={(lines) => handleChangeLines(detail.id, fromEditorLines(lines))}
              />
            </>
          )}
          <div className="mt-5">
              <Label className="text-xs">Stage</Label>
              <Select value={detail.stageId ?? ""} onValueChange={(v) => { if (v && v !== detail.stageId) handleMoveToStage(detail.id, v); }}>
                <SelectTrigger className="mt-1 [&>span]:text-left" data-testid="select-edit-stage"><SelectValue placeholder="Pick a stage" /></SelectTrigger>
                <SelectContent>{orderedStages.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
          </div>
        </ScopeItemDrawer>
      )}

      {dialog?.kind === "stage" && <AddStageDialog pending={false} onAdd={handleAddStage} onClose={closeDialog} />}
      {dialog?.kind === "item" && (
        <AddItemDialog
          stages={orderedStages}
          initialStageId={currentStage}
          typeOptions={typeOptions}
          onAdd={(item) => setDetailId(handleAddItem(item))}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "itemsToProject" && (
        <AddToProjectDialog
          title="Add Items to Project"
          description={`Add ${plural(selectedItems.size, "selected item")} to a project's scope.`}
          pending={addToProject.isPending}
          onAdd={(project) => addToProject.mutate({ project, itemIds: Array.from(selectedItems) })}
          onClose={closeDialog}
          testId="dialog-add-to-project"
        >
          <ul className="max-h-40 space-y-1 overflow-auto text-sm text-muted-foreground">
            {items.filter((i) => selectedItems.has(i.id)).map((i) => <li key={i.id}>{i.title}</li>)}
          </ul>
        </AddToProjectDialog>
      )}
      {dialog?.kind === "stageToProject" && (
        <AddToProjectDialog
          title="Add Stage to Project"
          description={`Add "${stageById.get(dialog.stageId)?.name}" (${plural(itemsByStage.get(dialog.stageId)?.length ?? 0, "item")}) to a project's scope.`}
          pending={addToProject.isPending}
          onAdd={(project) => addToProject.mutate({ project, stageName: stageById.get(dialog.stageId)?.name })}
          onClose={closeDialog}
          testId="dialog-add-stage-to-project"
        />
      )}

      <Dialog open={settingsDialogOpen} onOpenChange={(o) => (o ? setSettingsDialogOpen(true) : closeSettings())}>
        <DialogContent data-testid="dialog-settings">
          <DialogHeader>
            <DialogTitle>Template Settings</DialogTitle>
            <DialogDescription>{updated ? `Last updated ${updated}. ` : ""}Changes save when you leave a field.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Template Name</Label>
              <Input
                value={settingsDraft.name}
                onChange={(e) => setSettingsDraft(d => ({ ...d, name: e.target.value }))}
                onBlur={() => saveSetting("name")}
                data-testid="input-settings-name"
              />
            </div>
            <div className="space-y-2">
              <Label>Category</Label>
              <Input
                value={settingsDraft.category}
                onChange={(e) => setSettingsDraft(d => ({ ...d, category: e.target.value }))}
                onBlur={() => saveSetting("category")}
                placeholder="e.g., Residential, Commercial"
                data-testid="input-settings-category"
              />
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                value={settingsDraft.description}
                onChange={(e) => setSettingsDraft(d => ({ ...d, description: e.target.value }))}
                onBlur={() => saveSetting("description")}
                placeholder="Describe this template..."
                rows={3}
                data-testid="input-settings-description"
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={closeSettings}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
