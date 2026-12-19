import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "wouter";
import { useIsMutating, useMutation, useQuery } from "@tanstack/react-query";
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import {
  CheckCircle2, ChevronsDownUp, ChevronsUpDown, Circle, Clock, Download, Eye, EyeOff, FileText, Link2,
  ListTree, MoreHorizontal, Paperclip, Pencil, Plus, Search, Trash2, WrapText, Flag, FolderPlus,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/EmptyState";
import { usePageCrumbs } from "@/components/layout/PageFrame";
import { PageToolbar, ToolbarPrimaryButton } from "@/components/layout/PageToolbar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/use-auth";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { useUpload } from "@/hooks/use-upload";
import { usePageTitle } from "@/hooks/usePageTitle";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { auDate } from "@shared/auDate";
import type { Project, ScopeItem, ScopeStage, ScopeTemplate } from "@shared/schema";
import type { ScopeLabourCode } from "@shared/scopeLabour";
import { normName, scopeTemplateCounts } from "@shared/scopeTemplateLoad";
import { AddToTemplateDialog } from "@/components/scope/AddToTemplateDialog";
import { ChecklistEditor } from "@/components/scope/ChecklistEditor";
import { ExportScopePdfDialog } from "@/components/scope/ExportScopePdfDialog";
import { GearDialog } from "@/components/scope/GearDialog";
import { ImportStagesDialog } from "@/components/scope/ImportStagesDialog";
import { InlineAddItemRow } from "@/components/scope/InlineAddItemRow";
import { StageChecklists, StageLinkedRecords, useProjectChecklists, type LinkHandlers } from "@/components/scope/LinkedRecords";
import { LoadTemplateDialog } from "@/components/scope/LoadTemplateDialog";
import { AddItemDialog, AddStageDialog, FilePreviewDialog } from "@/components/scope/ScopeDialogs";
import { DrawerDisclosure, DrawerHeading, ScopeItemDrawer, drawerPill, type DrawerPatch } from "@/components/scope/ScopeItemDrawer";
import { ScopeItemRow, type RowActions } from "@/components/scope/ScopeItemRow";
import { ScopeStageSection, StageBarButton } from "@/components/scope/ScopeStageSection";
import {
  CollapseStagesButton, CollapsingSearch, ExpandItemsToggle, FAINT_TEXT, HAIRLINE, PhoneSearchRow, PhoneStagePicker,
  ScopeFilter, StageRail, TypeChips, useStageScroll,
} from "@/components/scope/ScopeUI";
import { StageCrewTypeChip } from "@/components/scope/StageCrewTypeChip";
import { AddFile, FileChips, StageFilesButton, type StageFile } from "@/components/scope/StageFiles";
import { StageLabourLine } from "@/components/scope/StageLabourLine";
import { TrackLabourDialog, stageTrackers } from "@/components/scope/TrackLabourDialog";
import {
  checklistLineMatches, isChecklistItem, normaliseSearch, parseScopeChecklistPref, scopeChecklistPrefKey,
} from "@/components/scope/checklistCollapse";
import { scopeCollision, dropStageId, noShift } from "@/components/scope/scopeDnd";
import { buildStageViews, countsLabel, flattenStages, plural, reorderItems, scopeTotals } from "@/components/scope/scopeView";
import { useItemExpansion } from "@/components/scope/useItemExpansion";
import { scopeItemMutationKey, useScopeMutations } from "@/components/scope/useScopeMutations";
import { normaliseType, useScopeVisibility } from "@/components/scope/useScopeVisibility";

const MAX_FILE = 20 * 1024 * 1024;
const filesOf = (stage: ScopeStage): StageFile[] => (Array.isArray(stage.attachments) ? (stage.attachments as StageFile[]) : []);
const NO_STAGES: ScopeStage[] = [];
const NO_ITEMS: ScopeItem[] = [];

type OpenDialog =
  | { kind: "template"; templateId?: string }
  | { kind: "pdf" }
  | { kind: "import" }
  | { kind: "stage"; afterId: string | null }
  | { kind: "item" }
  | { kind: "labour"; stageId: string }
  | { kind: "deleteItem"; id: string }
  | { kind: "deleteStage"; id: string }
  | { kind: "toTemplate"; id: string }
  | { kind: "gear"; id: string }
  | { kind: "file"; file: StageFile };

export default function ProjectScope() {
  const { projectId = "" } = useParams<{ projectId: string }>();
  const { user } = useAuth();
  const { toast } = useToast();
  const phone = useIsMobile();
  usePageTitle({ pageName: "Scope" });

  // ── Data: only what the page draws ────────────────────────────────────────
  const { data: project } = useQuery<Project>({ queryKey: [`/api/projects/${projectId}`], enabled: !!projectId });
  const itemsQuery = useQuery<ScopeItem[]>({ queryKey: [`/api/projects/${projectId}/scope`], enabled: !!projectId });
  const stagesQuery = useQuery<ScopeStage[]>({ queryKey: [`/api/projects/${projectId}/scope-stages`], enabled: !!projectId });
  const { data: labour } = useQuery<{ codes: ScopeLabourCode[] }>({ queryKey: [`/api/projects/${projectId}/scope-labour`], enabled: !!projectId });
  const scopeItems = itemsQuery.data ?? NO_ITEMS;
  const scopeStages = stagesQuery.data ?? NO_STAGES;
  const labourCodes = labour?.codes ?? [];
  const { canSee, typeLabel, typeOptions, typeGroups } = useScopeVisibility();
  // Archived = read-only: the labour line still shows, "Track labour…" doesn't.
  const live = !!project && !project.isArchived;
  const canTrackLabour = live && labourCodes.length > 0;

  usePageCrumbs(phone && project ? [{ label: project.name, href: `/projects/${projectId}` }, { label: "Scope" }] : null);

  // ── What's on screen ──────────────────────────────────────────────────────
  const [search, setSearch] = useState("");
  const [types, setTypes] = useState<ReadonlySet<string>>(new Set());
  const [hideChoice, setHideChoice] = useState<boolean | null>(null);
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [railOpen, setRailOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 1100);
  const [searching, setSearching] = useState(false);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [drawerSection, setDrawerSection] = useState<{ lists: boolean; labour: boolean }>({ lists: false, labour: false });
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [linksOpen, setLinksOpen] = useState<ReadonlySet<string>>(new Set());
  const [uploading, setUploading] = useState<ReadonlySet<string>>(new Set());
  const closeDialog = () => setDialog(null);
  const searchActive = normaliseSearch(search) !== "";
  const narrowed = searchActive || types.size > 0;

  const itemsByStage = useMemo(() => {
    const map = new Map<string, ScopeItem[]>();
    for (const item of scopeItems) {
      const key = normName(item.stage);
      const list = map.get(key);
      if (list) list.push(item); else map.set(key, [item]);
    }
    map.forEach((list) => list.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0)));
    return map;
  }, [scopeItems]);
  const stageById = useMemo(() => new Map(scopeStages.map((s) => [s.id, s])), [scopeStages]);

  const labourByStage = useMemo(() => {
    const map = new Map<string, ScopeLabourCode[]>();
    for (const s of scopeStages) {
      const ids = new Set(stageTrackers(s).map((t) => t.costCodeId));
      map.set(s.id, (labour?.codes ?? []).filter((c) => ids.has(c.costCodeId)));
    }
    return map;
  }, [scopeStages, labour]);

  const viewStages = useMemo(() => scopeStages.map((s) => ({
    id: s.id,
    name: s.name,
    order: s.displayOrder,
    parentId: s.parentId,
    hasExtras: filesOf(s).length > 0 || (labourByStage.get(s.id)?.length ?? 0) > 0,
  })), [scopeStages, labourByStage]);

  // A scope with nothing in it yet shows its stages, or the page would be blank.
  const nothingYet = useMemo(
    () => viewStages.every((s) => !s.hasExtras && !(itemsByStage.get(normName(s.name)) ?? []).some(canSee)),
    [viewStages, itemsByStage, canSee],
  );
  const hideEmpty = hideChoice ?? !nothingYet;
  const setHideEmpty = (on: boolean) => {
    setHideChoice(on);
    if (on) setRevealed(new Set());
  };

  const views = useMemo(() => buildStageViews(viewStages, {
    canSee,
    itemsOf: (id) => itemsByStage.get(normName(stageById.get(id)?.name)) ?? [],
    search,
    types,
    typeGroups,
    hideEmpty,
    revealed,
  }), [viewStages, canSee, itemsByStage, stageById, search, types, typeGroups, hideEmpty, revealed]);
  const shown = views.filter((v) => v.visible);
  const totals = scopeTotals(views);
  const viewById = new Map(views.map((v) => [v.stage.id, v]));

  // ── Open and closed items ─────────────────────────────────────────────────
  // Which checklists this person left open: a per-user view preference.
  // Toggling never touches the scope item.
  const checklistPrefKey = scopeChecklistPrefKey(projectId);
  const { data: checklistPrefRow } = useQuery<{ preferences?: unknown } | null>({
    queryKey: ["/api/user-view-preferences", checklistPrefKey],
    enabled: !!projectId,
    staleTime: Infinity,
  });
  const [checklistOpenLocal, setChecklistOpenLocal] = useState<string[] | null>(null);
  const savedChecklistOpen = useMemo(
    () => checklistOpenLocal ?? parseScopeChecklistPref(checklistPrefRow?.preferences).open,
    [checklistOpenLocal, checklistPrefRow],
  );
  const saveChecklistPref = useMutation({
    mutationFn: (open: string[]) =>
      apiRequest("/api/user-view-preferences", "POST", { viewKey: checklistPrefKey, preferences: { open } }),
    onSuccess: (_d, open) =>
      queryClient.setQueryData(["/api/user-view-preferences", checklistPrefKey], { preferences: { open } }),
  });
  const setSavedChecklistOpen = (open: string[]) => {
    setChecklistOpenLocal(open);
    saveChecklistPref.mutate(open);
  };
  // Checklists closed while a search had opened them; forgotten when it clears.
  const [closedDuringSearch, setClosedDuringSearch] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { if (!searchActive) setClosedDuringSearch(new Set()); }, [searchActive]);
  const searchOpened = useMemo(
    () => new Set(searchActive ? scopeItems.filter((i) => isChecklistItem(i) && checklistLineMatches(i, search)).map((i) => i.id) : []),
    [scopeItems, searchActive, search],
  );
  const savedOpen = useMemo(() => new Set(savedChecklistOpen), [savedChecklistOpen]);
  const expansion = useItemExpansion({ savedOpen, searchOpened, closedDuringSearch });

  /** One row's chevron. View only: it never saves the item. */
  const toggleItem = (id: string) => {
    const open = expansion.isOpen(id);
    if (searchOpened.has(id)) {
      // Opened by the search: flip it for this search only, save nothing.
      setClosedDuringSearch((prev) => {
        const next = new Set(prev);
        if (open) next.add(id); else next.delete(id);
        return next;
      });
      return;
    }
    const item = scopeItems.find((i) => i.id === id);
    if (item && isChecklistItem(item) && !expansion.all) {
      // Remembered per person, as before.
      expansion.clearOverride(id);
      setSavedChecklistOpen(open ? savedChecklistOpen.filter((x) => x !== id) : [...savedChecklistOpen, id]);
      return;
    }
    expansion.override(id, !open);
  };

  // ── Saving ────────────────────────────────────────────────────────────────
  const collapseStage = (id: string) => setCollapsed((prev) => new Set(prev).add(id));
  const m = useScopeMutations({
    projectId,
    scopeItems,
    collapseStage,
    onItemDeleteSettled: () => {},
    onTemplateApplied: closeDialog,
  });
  const updateItem = (id: string, data: Partial<ScopeItem>) => m.updateItemMutation.mutate({ id, data });

  // Drawer edits that didn't reach the server, kept so "Retry" can send them.
  const [unsaved, setUnsaved] = useState<Record<string, DrawerPatch>>({});
  const { mutateAsync: sendItem } = m.updateItemMutation;
  const saveFromDrawer = useCallback(async (id: string, patch: DrawerPatch) => {
    try {
      await sendItem({ id, data: patch });
      setUnsaved((prev) => {
        if (!prev[id]) return prev;
        const left = Object.fromEntries(Object.entries(prev[id]).filter(([k]) => !(k in patch)));
        const next = { ...prev };
        if (Object.keys(left).length > 0) next[id] = left; else delete next[id];
        return next;
      });
    } catch {
      setUnsaved((prev) => ({ ...prev, [id]: { ...patch, ...prev[id], ...patch } }));
    }
  }, [sendItem]);
  const savingDetail = useIsMutating({
    mutationKey: scopeItemMutationKey(projectId),
    predicate: (x) => (x.state.variables as { id?: string } | undefined)?.id === detailId,
  }) > 0;

  // ── Stages ────────────────────────────────────────────────────────────────
  const { activeId: activeStageId, jump, sync, scrollerProps } = useStageScroll();
  useEffect(() => { sync(); }, [sync, shown.length, collapsed, expansion.all, phone]);

  const jumpTo = (id: string) => {
    const v = viewById.get(id);
    if (v && !v.visible) {
      if (narrowed) { setSearch(""); setTypes(new Set()); }
      setRevealed((prev) => new Set(prev).add(id));
    }
    setCollapsed((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    jump(id);
  };
  const allStagesOpen = shown.every((v) => !collapsed.has(v.stage.id));
  const toggleAllStages = () => setCollapsed(allStagesOpen ? new Set(scopeStages.map((s) => s.id)) : new Set());
  const toggleStage = (id: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const openStage = (id: string) => {
    setRevealed((prev) => new Set(prev).add(id));
    setCollapsed((prev) => { const next = new Set(prev); next.delete(id); return next; });
  };

  const nameTaken = (name: string, exceptId?: string) => {
    if (!scopeStages.some((s) => s.id !== exceptId && normName(s.name) === normName(name))) return false;
    toast({ title: "Duplicate stage name", description: `A stage named "${name}" already exists`, variant: "destructive" });
    return true;
  };
  const renameStage = (id: string, name: string) => {
    if (!nameTaken(name, id)) m.updateStageMutation.mutate({ id, name });
  };
  const addStage = async (name: string, afterId: string | null) => {
    if (nameTaken(name)) return;
    const after = afterId ? scopeStages.find((s) => s.id === afterId) : undefined;
    let displayOrder = scopeStages.length > 0 ? Math.max(...scopeStages.map((s) => s.displayOrder)) + 1 : 0;
    if (after) {
      displayOrder = after.displayOrder + 1;
      // Make room below it.
      const shift = scopeStages
        .filter((s) => (s.parentId ?? null) === (after.parentId ?? null) && s.id !== after.id && s.displayOrder >= displayOrder)
        .map((s) => ({ id: s.id, displayOrder: s.displayOrder + 1, parentId: s.parentId || null }));
      if (shift.length > 0) {
        try { await m.reorderStagesMutation.mutateAsync(shift); } catch { return; }
      }
    }
    try {
      const made = await m.createStageMutation.mutateAsync({ name, displayOrder }) as { id?: string } | undefined;
      closeDialog();
      if (made?.id) openStage(made.id);
      if (made?.id && !after) jump(made.id);
    } catch { /* the mutation says why; keep the dialog and the name */ }
  };

  // ── Stage files ───────────────────────────────────────────────────────────
  const { uploadFile } = useUpload();
  const stagesKey = [`/api/projects/${projectId}/scope-stages`];
  const addFile = async (stageId: string, file: File) => {
    if (file.size > MAX_FILE) {
      toast({ title: "File too large", description: "Maximum 20MB per file.", variant: "destructive" });
      return;
    }
    const note = toast({ title: "Uploading…", description: file.name });
    setUploading((prev) => new Set(prev).add(stageId));
    try {
      const result = await uploadFile(file);
      if (!result) throw new Error("Upload failed. Please try again.");
      // The freshest list, so two uploads at once don't drop each other.
      const now = queryClient.getQueryData<ScopeStage[]>(stagesKey)?.find((s) => s.id === stageId);
      const attachments = [...(now ? filesOf(now) : []), {
        id: crypto.randomUUID(),
        name: result.metadata.name,
        objectPath: result.objectPath,
        size: result.metadata.size,
        uploadedAt: new Date().toISOString(),
      }];
      await m.updateStageAttachmentsMutation.mutateAsync({ stageId, attachments });
      queryClient.setQueryData<ScopeStage[]>(stagesKey, (old) => old?.map((s) => (s.id === stageId ? { ...s, attachments } : s)));
      note.update({ id: note.id, title: "File attached", description: result.metadata.name });
    } catch (err: any) {
      console.error("[Scope] Stage attachment failed:", err);
      note.update({
        id: note.id,
        title: "Upload failed",
        description: String(err?.payload?.details || err?.payload?.error || err?.message || "Could not attach file. Please try again."),
        variant: "destructive",
      });
    } finally {
      setUploading((prev) => { const next = new Set(prev); next.delete(stageId); return next; });
    }
  };
  const removeFile = (stageId: string, fileId: string) => {
    const stage = stageById.get(stageId);
    if (stage) m.updateStageAttachmentsMutation.mutate({ stageId, attachments: filesOf(stage).filter((f) => f.id !== fileId) });
  };
  const previewFile = (file: StageFile) => setDialog({ kind: "file", file });
  const menuFileInput = useRef<HTMLInputElement>(null);
  const menuFileStage = useRef<string | null>(null);
  const pickFileFor = (stageId: string) => { menuFileStage.current = stageId; menuFileInput.current?.click(); };

  const links: LinkHandlers = {
    linkPO: (poId, stageId) => m.linkPOMutation.mutate({ poId, stageId }),
    unlinkPO: (poId) => m.unlinkPOMutation.mutate(poId),
    linkChecklist: (checklistId, stageId) => m.linkChecklistMutation.mutate({ checklistId, stageId }),
    unlinkChecklist: (id) => m.unlinkChecklistMutation.mutate(id),
    linkTask: (taskId, stageId) => m.linkTaskMutation.mutate({ taskId, stageId }),
    unlinkTask: (id) => m.unlinkTaskMutation.mutate(id),
  };

  // ── Row actions: one object for the life of the page, always current ──────
  const openItem = (id: string) => setDetailId(id);
  const completeItem = (id: string) => {
    const item = scopeItems.find((i) => i.id === id);
    if (!item) return;
    const isCompleted = !item.isCompleted;
    updateItem(id, { isCompleted, completedAt: (isCompleted ? new Date().toISOString() : null) as any });
  };
  const itemMenu = (id: string) => {
    const item = scopeItems.find((i) => i.id === id);
    if (!item) return null;
    return (
      <>
        <DropdownMenuItem onClick={() => openItem(id)} data-testid={`menu-open-details-${id}`}><Pencil className="mr-2 h-3.5 w-3.5" />Open details</DropdownMenuItem>
        <DropdownMenuItem onClick={() => updateItem(id, { isTodo: !item.isTodo })} data-testid={`menu-toggle-todo-${id}`}>
          <Flag className="mr-2 h-3.5 w-3.5" />{item.isTodo ? "Remove action flag" : "Flag as action item"}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setDialog({ kind: "toTemplate", id })} data-testid={`menu-add-to-template-${id}`}><FolderPlus className="mr-2 h-3.5 w-3.5" />Add to template</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive" onClick={() => setDialog({ kind: "deleteItem", id })} data-testid={`menu-delete-item-${id}`}><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>
      </>
    );
  };
  const latest = useRef({ openItem, toggleItem, completeItem, updateItem, itemMenu });
  latest.current = { openItem, toggleItem, completeItem, updateItem, itemMenu };
  const actions = useMemo<RowActions>(() => ({
    open: (id) => latest.current.openItem(id),
    toggle: (id) => latest.current.toggleItem(id),
    complete: (id) => latest.current.completeItem(id),
    changeLines: (id, lines) => latest.current.updateItem(id, { checklistItems: lines as any }),
    gear: (id) => setDialog({ kind: "gear", id }),
    menu: (id) => latest.current.itemMenu(id),
  }), []);

  // ── Drag and drop ─────────────────────────────────────────────────────────
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [drag, setDrag] = useState<{ id: string; kind: "stage" | "item"; overId: string | null } | null>(null);
  const isStage = (id: string) => stageById.has(id);
  const collision = useMemo(() => scopeCollision((id) => stageById.has(id)), [stageById]);
  const sortableIds = useMemo(() => [...scopeStages.map((s) => s.id), ...scopeItems.map((i) => i.id)], [scopeStages, scopeItems]);
  /** Everything in an item's stage that this person may see: a filter never renumbers only what it shows. */
  const stageItemsOf = (stage: string | null) => (itemsByStage.get(normName(stage)) ?? []).filter(canSee);

  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    setDrag({ id, kind: isStage(id) ? "stage" : "item", overId: null });
  };
  const onDragOver = (e: DragOverEvent) => {
    const overId = e.over ? String(e.over.id) : null;
    setDrag((prev) => (prev && prev.overId !== overId ? { ...prev, overId } : prev));
  };
  const isInside = (stage: ScopeStage, ancestorId: string): boolean => {
    let at: ScopeStage | undefined = stage;
    for (let n = 0; at?.parentId && n < 50; n++) {
      if (at.parentId === ancestorId) return true;
      at = stageById.get(at.parentId);
    }
    return false;
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDrag(null);
    if (!over || active.id === over.id) return;
    const id = String(active.id);
    const overId = String(over.id);
    const stage = stageById.get(id);

    if (stage) {
      const target = stageById.get(overId);
      if (!target) return;
      if (isInside(target, stage.id)) {
        toast({ title: "Cannot nest stage", description: "Cannot nest a parent stage under its own child", variant: "destructive" });
        return;
      }
      if ((stage.parentId ?? null) === (target.parentId ?? null)) {
        const siblings = scopeStages
          .filter((s) => (s.parentId ?? null) === (stage.parentId ?? null))
          .sort((a, b) => a.displayOrder - b.displayOrder);
        const next = reorderItems(siblings, id, overId);
        if (!next) return;
        m.reorderStagesMutation.mutate(next.map((u) => ({ ...u, parentId: stage.parentId || null })));
        toast({ title: "Stages reordered" });
      } else {
        m.reorderStagesMutation.mutate([{ id, displayOrder: scopeStages.filter((s) => s.parentId === target.id).length, parentId: target.id }]);
        toast({ title: `"${stage.name}" nested under "${target.name}"` });
      }
      return;
    }

    const item = scopeItems.find((i) => i.id === id);
    if (!item) return;
    const ontoStage = stageById.get(dropStageId(overId) ?? overId);
    if (ontoStage) {
      if (normName(item.stage) === normName(ontoStage.name)) return;
      updateItem(id, { stage: ontoStage.name, parentId: null, displayOrder: stageItemsOf(ontoStage.name).length });
      toast({ title: `Item moved to "${ontoStage.name}"` });
      return;
    }
    const target = scopeItems.find((i) => i.id === overId);
    if (!target) return;
    if (normName(item.stage) === normName(target.stage)) {
      const next = reorderItems(stageItemsOf(item.stage), id, overId);
      if (next) m.reorderMutation.mutate(next);
      return;
    }
    // Another stage: it goes below the row it was dropped on, and the rest move down.
    const list = stageItemsOf(target.stage);
    const at = list.findIndex((i) => i.id === overId);
    updateItem(id, { stage: target.stage, parentId: target.parentId, displayOrder: at + 1 });
    const rest = list.map((i, n) => ({ id: i.id, displayOrder: n <= at ? n : n + 1 }));
    if (rest.length > at + 1) m.reorderMutation.mutate(rest);
    toast({ title: `Item moved to "${target.stage}"` });
  };
  const dragItem = drag?.kind === "item" ? scopeItems.find((i) => i.id === drag.id) : undefined;
  const dropFor = (item: ScopeItem, stageItems: ScopeItem[]): "above" | "below" | null => {
    if (!dragItem || drag?.overId !== item.id || item.id === dragItem.id) return null;
    const from = stageItems.findIndex((i) => i.id === dragItem.id);
    return from >= 0 && from > stageItems.findIndex((i) => i.id === item.id) ? "above" : "below";
  };

  // ── Drawer ────────────────────────────────────────────────────────────────
  const rawDetail = detailId ? scopeItems.find((i) => i.id === detailId) : undefined;
  const detail = rawDetail ? { ...rawDetail, ...unsaved[rawDetail.id] } : undefined;
  const detailView = detail ? views.find((v) => normName(v.stage.name) === normName(detail.stage)) : undefined;
  const detailStage = detailView ? stageById.get(detailView.stage.id) : undefined;
  const { data: projectChecklists } = useProjectChecklists(projectId, !!detail);
  useEffect(() => { setDrawerSection({ lists: false, labour: false }); }, [detailId]);

  // ── Drawing ───────────────────────────────────────────────────────────────
  if (itemsQuery.isLoading || stagesQuery.isLoading) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading scope…</div>;
  }
  if (itemsQuery.isError || stagesQuery.isError) {
    return (
      <EmptyState
        variant="inline"
        icon={ListTree}
        title="Scope didn't load"
        description="Nothing has been changed. Check your connection and try again."
        action={{ label: "Try again", onClick: () => { void itemsQuery.refetch(); void stagesQuery.refetch(); } }}
        className="py-16"
      />
    );
  }

  const noScope = scopeStages.length === 0;
  const ordered = flattenStages(viewStages).map((s) => s.stage);
  const currentStage = activeStageId && viewById.get(activeStageId)?.visible ? activeStageId : shown[0]?.stage.id ?? null;
  const subtitle = [countsLabel(totals.stages, totals.items), `${totals.percent}% complete`].join(" · ");
  const askAddStage = () => setDialog({ kind: "stage", afterId: null });

  const pageMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn("flex items-center justify-center rounded-md text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]", phone ? "h-10 w-10" : "h-7 w-7")}
          aria-label="More"
          data-testid="button-scope-options"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onClick={() => setDialog({ kind: "template" })} data-testid="option-load-template"><Download className="mr-2 h-3.5 w-3.5" />Load template</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setDialog({ kind: "pdf" })} disabled={noScope} data-testid="option-export-pdf"><FileText className="mr-2 h-3.5 w-3.5" />Export PDF</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setDialog({ kind: "import" })} data-testid="option-import-stages"><ListTree className="mr-2 h-3.5 w-3.5" />Import stages</DropdownMenuItem>
        {phone && <DropdownMenuItem onClick={askAddStage} data-testid="option-add-stage"><Plus className="mr-2 h-3.5 w-3.5" />Add stage</DropdownMenuItem>}
        {!noScope && <DropdownMenuSeparator />}
        {phone && !noScope && (
          <>
            <DropdownMenuItem onClick={toggleAllStages} data-testid="option-collapse-stages">
              {allStagesOpen ? <ChevronsDownUp className="mr-2 h-3.5 w-3.5" /> : <ChevronsUpDown className="mr-2 h-3.5 w-3.5" />}
              {allStagesOpen ? "Collapse stages" : "Expand stages"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={expansion.toggleAll} data-testid="option-expand-items">
              <WrapText className="mr-2 h-3.5 w-3.5" />{expansion.all ? "Collapse items" : "Expand items"}
            </DropdownMenuItem>
          </>
        )}
        {!noScope && (
          <DropdownMenuItem onClick={() => setHideEmpty(!hideEmpty)} data-testid="option-hide-empty">
            {hideEmpty ? <Eye className="mr-2 h-3.5 w-3.5" /> : <EyeOff className="mr-2 h-3.5 w-3.5" />}
            {hideEmpty ? `Show empty stages (${totals.empty})` : "Hide empty stages"}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const stageMenu = (stage: ScopeStage) => (
    <>
      {phone && <DropdownMenuItem onClick={() => { openStage(stage.id); setAddingTo(stage.id); }} data-testid={`menu-add-item-${stage.id}`}><Plus className="mr-2 h-3.5 w-3.5" />Add item</DropdownMenuItem>}
      <DropdownMenuItem onClick={() => setRenaming(stage.id)} data-testid={`menu-edit-stage-${stage.id}`}><Pencil className="mr-2 h-3.5 w-3.5" />Rename</DropdownMenuItem>
      <DropdownMenuItem onClick={() => setDialog({ kind: "stage", afterId: stage.id })} data-testid={`menu-add-stage-after-${stage.id}`}><Plus className="mr-2 h-3.5 w-3.5" />Add stage below</DropdownMenuItem>
      {canTrackLabour && (
        <DropdownMenuItem onClick={() => setDialog({ kind: "labour", stageId: stage.id })} data-testid={`menu-track-labour-${stage.id}`}><Clock className="mr-2 h-3.5 w-3.5" />Track labour…</DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => pickFileFor(stage.id)} data-testid={`menu-attach-file-${stage.id}`}><Paperclip className="mr-2 h-3.5 w-3.5" />Attach a file</DropdownMenuItem>
      <DropdownMenuItem
        onClick={() => {
          const open = linksOpen.has(stage.id);
          if (!open) openStage(stage.id);
          setLinksOpen((prev) => { const next = new Set(prev); if (open) next.delete(stage.id); else next.add(stage.id); return next; });
        }}
        data-testid={`menu-linked-records-${stage.id}`}
      >
        <Link2 className="mr-2 h-3.5 w-3.5" />{linksOpen.has(stage.id) ? "Hide linked records" : "Linked records"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem className="text-destructive" onClick={() => setDialog({ kind: "deleteStage", id: stage.id })} data-testid={`menu-delete-stage-${stage.id}`}><Trash2 className="mr-2 h-3.5 w-3.5" />Delete stage</DropdownMenuItem>
    </>
  );

  const subRow = phone ? "mx-3 mb-2 rounded-[10px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] px-3 py-2" : cn("border-b py-2 pl-[42px] pr-4", HAIRLINE);

  const list = (
    <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => setDrag(null)}>
      <SortableContext items={sortableIds} strategy={noShift}>
        {shown.map((v) => {
          const stage = stageById.get(v.stage.id)!;
          const files = filesOf(stage);
          const codes = labourByStage.get(stage.id) ?? [];
          const closed = !narrowed && collapsed.has(stage.id);
          const adding = addingTo === stage.id;
          const hasBody = v.shown.length > 0 || adding || codes.length > 0 || files.length > 0 || linksOpen.has(stage.id);
          return (
            <ScopeStageSection
              key={stage.id}
              view={v}
              mode="project"
              phone={phone}
              collapsed={closed}
              onToggle={() => toggleStage(stage.id)}
              onAddItem={() => { openStage(stage.id); setAddingTo(stage.id); }}
              addItemTestId={`button-add-item-${stage.name.toLowerCase().replace(/\s+/g, "-")}`}
              stageDone={stage.isCompleted}
              onToggleDone={() => m.toggleStageCompleteMutation.mutate({ id: stage.id, isCompleted: !stage.isCompleted })}
              onRename={(name) => renameStage(stage.id, name)}
              editing={renaming === stage.id}
              onEditing={(on) => setRenaming(on ? stage.id : null)}
              dragging={drag?.kind ?? null}
              audience={(
                <StageCrewTypeChip
                  value={stage.crewType}
                  onChange={live ? (crewType) => m.updateStageCrewTypeMutation.mutate({ id: stage.id, crewType }) : undefined}
                  hint="Changes what the next Load Template copies here. Nothing already in the stage is removed."
                  testId={`stage-crew-type-${stage.id}`}
                />
              )}
              actions={(
                <>
                  {canTrackLabour && (
                    <StageBarButton onClick={() => setDialog({ kind: "labour", stageId: stage.id })} title={codes.length > 0 ? "Change the labour codes" : "Track labour"} data-testid={`button-stage-labour-${stage.id}`}>
                      <Clock className="h-3 w-3" />Labour
                    </StageBarButton>
                  )}
                  <StageFilesButton stageId={stage.id} stageName={stage.name} files={files} uploading={uploading.has(stage.id)} onAdd={addFile} onRemove={removeFile} onPreview={previewFile} />
                </>
              )}
              menu={stageMenu(stage)}
            >
              {hasBody && (
                <>
                  {codes.length > 0 && <div className={cn(phone && "mx-3 mb-2 overflow-hidden rounded-[10px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))]")}><StageLabourLine stageId={stage.id} projectId={projectId} codes={codes} /></div>}
                  {v.shown.map(({ item, depth }) => (
                    <ScopeItemRow
                      key={item.id}
                      item={item}
                      mode="project"
                      depth={depth}
                      open={expansion.isOpen(item.id)}
                      typeLabel={typeLabel(item.itemType)}
                      active={detailId === item.id}
                      phone={phone}
                      drop={dropFor(item, v.items)}
                      actions={actions}
                    />
                  ))}
                  {adding && (
                    <InlineAddItemRow
                      stage={stage.name}
                      onSave={(title) => m.createItemMutation.mutate({ title, stage: stage.name })}
                      onCancel={() => setAddingTo(null)}
                    />
                  )}
                  {files.length > 0 && (
                    <div className={subRow} data-testid={`stage-files-${stage.id}`}>
                      <FileChips stageId={stage.id} files={files} onRemove={removeFile} onPreview={previewFile} />
                    </div>
                  )}
                  {linksOpen.has(stage.id) && (
                    <div className={subRow}><StageLinkedRecords projectId={projectId} stage={stage} links={links} /></div>
                  )}
                </>
              )}
            </ScopeStageSection>
          );
        })}
      </SortableContext>
      <DragOverlay dropAnimation={null}>
        {drag && (
          <div className="flex h-9 w-[360px] max-w-[80vw] items-center rounded-md border border-[#87749A] bg-[hsl(var(--sheet))] px-3 text-[12.5px] font-medium shadow-lg">
            <span className="truncate">{drag.kind === "stage" ? stageById.get(drag.id)?.name : dragItem?.title}</span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );

  const noMatches = !noScope && narrowed && shown.length === 0;
  const body = noScope ? (
    <NoScopeYet onLoad={(templateId) => setDialog({ kind: "template", templateId })} onAddStage={askAddStage} />
  ) : noMatches ? (
    <EmptyState
      variant="inline"
      icon={Search}
      title="No matching scope items"
      action={searchActive
        ? { label: "Clear search", onClick: () => { setSearch(""); setTypes(new Set()); }, "data-testid": "button-clear-search" }
        : { label: "Clear filter", onClick: () => setTypes(new Set()), "data-testid": "button-clear-filter" }}
      className="py-16"
    />
  ) : list;

  const footer = !noScope && !noMatches && (
    <p className={cn("px-4 py-3 text-[11px]", FAINT_TEXT, phone && "pb-28")} data-testid="text-scope-footer">
      {[
        narrowed ? `Showing ${shown.length} of ${plural(totals.stages, "stage")}` : `Showing ${plural(hideEmpty ? shown.length : totals.stages, "stage")}`,
        !narrowed && hideEmpty && totals.empty > 0 && `${plural(totals.empty, "empty stage")} hidden`,
        expansion.all ? "Full text shown inline" : "Expand items shows full text inline",
        phone ? "Tap a title to open details" : "Click a title to open details",
      ].filter(Boolean).join(" · ")}
      {!narrowed && totals.empty > 0 && (
        <button type="button" className="ml-2 font-medium text-primary hover:underline" onClick={() => setHideEmpty(!hideEmpty)} data-testid="button-toggle-empty-stages">
          {hideEmpty ? `Show empty stages (${totals.empty})` : "Hide empty"}
        </button>
      )}
    </p>
  );

  const labourOfDetail = detailStage ? labourByStage.get(detailStage.id) ?? [] : [];
  const linkedLists = detailStage ? projectChecklists?.filter((c) => c.scopeStageId === detailStage.id).length : 0;

  return (
    <div className="mdt-scope relative flex h-full min-h-0 flex-col overflow-hidden bg-[hsl(var(--sheet))]" data-testid="page-project-scope">
      {phone ? (
        <>
          <div className="flex h-12 shrink-0 items-center gap-1 border-b border-[hsl(var(--sheet-border))] pl-3 pr-1">
            <div className="min-w-0 flex-1">
              <h1 className="text-[15px] font-semibold leading-5">Scope</h1>
              <p className={cn("truncate text-[11px] tabular-nums", FAINT_TEXT)} data-testid="text-scope-subtitle">{subtitle}</p>
            </div>
            {!noScope && (
              <button type="button" className="flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground" aria-label="Search" onClick={() => setSearching(true)} data-testid="button-open-search"><Search className="h-4 w-4" /></button>
            )}
            {pageMenu}
          </div>
          {!noScope && (
            <>
              {(searching || searchActive) && <PhoneSearchRow value={search} onChange={setSearch} onClose={() => setSearching(false)} placeholder="Search scope" />}
              <PhoneStagePicker views={views} activeId={currentStage} onJump={jumpTo} mode="progress" />
              <div className={cn("shrink-0 border-b bg-[#F9F6F1] dark:bg-transparent", HAIRLINE)}><TypeChips groups={typeGroups} picked={types} onChange={setTypes} /></div>
            </>
          )}
        </>
      ) : (
        <>
          <header className="shrink-0 px-5 pb-2.5 pt-3.5">
            <h1 className="text-[19px] font-semibold leading-6">Scope</h1>
            <p className={cn("text-xs tabular-nums", FAINT_TEXT)} data-testid="text-scope-subtitle">{[project?.name, subtitle].filter(Boolean).join(" · ")}</p>
          </header>
          {!noScope && (
            <PageToolbar
              className="border-t"
              filter={(
                <>
                  <ScopeFilter groups={typeGroups} picked={types} onChange={setTypes} hideEmpty={hideEmpty} onHideEmpty={setHideEmpty} emptyCount={totals.empty} />
                  <CollapsingSearch value={search} onChange={setSearch} placeholder="Search scope" />
                  <CollapseStagesButton allOpen={allStagesOpen} onToggle={toggleAllStages} />
                  <ExpandItemsToggle on={expansion.all} onToggle={expansion.toggleAll} />
                </>
              )}
              action={(
                <>
                  <ToolbarPrimaryButton icon={Plus} onClick={askAddStage} data-testid="button-add-stage">Stage</ToolbarPrimaryButton>
                  {pageMenu}
                </>
              )}
            />
          )}
        </>
      )}

      <div className="flex min-h-0 flex-1">
        {!phone && !noScope && (
          <StageRail
            views={narrowed ? shown : views}
            total={totals.stages}
            activeId={currentStage}
            onJump={jumpTo}
            hideEmpty={hideEmpty}
            onHideEmpty={setHideEmpty}
            mode="progress"
            open={railOpen}
            onOpenChange={setRailOpen}
          />
        )}
        <div {...scrollerProps} className={cn("relative min-w-0 flex-1 overflow-y-auto overflow-x-hidden", phone && !noScope && "bg-[#F9F6F1] dark:bg-transparent")} data-testid="scope-scroller">
          {body}
          {footer}
        </div>
      </div>

      {phone && !noScope && !detail && (
        <button
          type="button"
          className="absolute bottom-5 right-4 z-20 flex h-12 items-center gap-1.5 rounded-full bg-primary px-5 text-[13px] font-semibold text-white shadow-lg"
          onClick={() => setDialog({ kind: "item" })}
          data-testid="button-phone-add-item"
        >
          <Plus className="h-4 w-4" />Item
        </button>
      )}

      {detail && !phone && <div className="pointer-events-none absolute inset-0 z-20 bg-[#2C2825]/[0.04]" aria-hidden />}
      {detail && (
        <ScopeItemDrawer
          item={detail}
          stageName={detail.stage ?? "Scope"}
          meta={[
            detail.updatedAt && `Updated ${auDate(detail.updatedAt)}`,
            detailView && `Stage ${detailView.position} of ${totals.stages}`,
          ].filter(Boolean).join(" · ")}
          typeLabel={typeLabel(detail.itemType)}
          typeOptions={typeOptions}
          saveState={savingDetail ? "saving" : unsaved[detail.id] ? "failed" : "saved"}
          onRetry={() => void saveFromDrawer(detail.id, unsaved[detail.id])}
          onSave={(patch) => void saveFromDrawer(detail.id, patch)}
          onClose={() => setDetailId(null)}
          phone={phone}
          pills={(
            <>
              {detailStage && <StageCrewTypeChip value={detailStage.crewType} compactOnPhone={false} testId="detail-audience" />}
              <button type="button" className={drawerPill} onClick={() => completeItem(detail.id)} aria-pressed={!!detail.isCompleted} title={detail.isCompleted ? "Mark as not done" : "Mark as done"} data-testid="detail-status">
                {detail.isCompleted ? <><CheckCircle2 className="h-3 w-3 text-[#3B8160]" />Done</> : <><Circle className="h-3 w-3 text-muted-foreground" />Open</>}
              </button>
            </>
          )}
        >
          {normaliseType(detail.itemType) === "checklist" && (
            <>
              <DrawerHeading>Checklist</DrawerHeading>
              <ChecklistEditor
                itemId={detail.id}
                lines={Array.isArray(detail.checklistItems) ? (detail.checklistItems as any[]) : []}
                scope="project"
                large={phone}
                onChange={(lines) => updateItem(detail.id, { checklistItems: lines as any })}
              />
            </>
          )}
          {detailStage && (
            <>
              <AddFile stageId={detailStage.id} uploading={uploading.has(detailStage.id)} onAdd={addFile}>
                {(pick) => (
                  <DrawerHeading action={<button type="button" className="text-xs font-medium text-primary hover:underline disabled:opacity-50" disabled={uploading.has(detailStage.id)} onClick={pick} data-testid="button-detail-add-file">{uploading.has(detailStage.id) ? "Uploading…" : "+ Add"}</button>}>
                    Attachments ({filesOf(detailStage).length})
                  </DrawerHeading>
                )}
              </AddFile>
              {filesOf(detailStage).length > 0
                ? <FileChips stageId={detailStage.id} files={filesOf(detailStage)} onRemove={removeFile} onPreview={previewFile} />
                : null}
              <p className={cn("mt-1 text-[11px]", FAINT_TEXT)}>Files are kept on the stage, so every item in {detailStage.name} shares them.</p>
              <DrawerDisclosure label="Linked checklists" count={linkedLists} open={drawerSection.lists} onToggle={() => setDrawerSection((s) => ({ ...s, lists: !s.lists }))} testId="button-toggle-detail-checklists">
                <StageChecklists projectId={projectId} stage={detailStage} links={links} />
              </DrawerDisclosure>
              <DrawerDisclosure label="Labour entries" count={labourOfDetail.length} open={drawerSection.labour} onToggle={() => setDrawerSection((s) => ({ ...s, labour: !s.labour }))} testId="button-toggle-detail-labour">
                {labourOfDetail.length > 0
                  ? <StageLabourLine stageId={`detail-${detailStage.id}`} projectId={projectId} codes={labourOfDetail} />
                  : <p className="py-2 text-xs text-muted-foreground">No labour codes on this stage.</p>}
                {canTrackLabour && <button type="button" className="mt-1 text-xs font-medium text-primary hover:underline" onClick={() => setDialog({ kind: "labour", stageId: detailStage.id })} data-testid="button-detail-track-labour">Track labour…</button>}
              </DrawerDisclosure>
            </>
          )}
        </ScopeItemDrawer>
      )}

      <input
        ref={menuFileInput}
        type="file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file && menuFileStage.current) void addFile(menuFileStage.current, file);
        }}
        data-testid="input-menu-attach-file"
      />

      {dialog?.kind === "template" && (
        <LoadTemplateDialog
          initialTemplateId={dialog.templateId}
          current={{
            stages: scopeStages.length,
            items: scopeItems.length,
            done: totals.done,
            files: scopeStages.reduce((n, s) => n + filesOf(s).length, 0),
          }}
          pending={m.applyTemplateMutation.isPending}
          onLoad={(templateId, replace) => m.applyTemplateMutation.mutate({ templateId, replace })}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "pdf" && (
        <ExportScopePdfDialog
          projectName={project?.name ?? ""}
          stages={ordered.map((s) => ({ id: s.id, name: s.name, items: stageItemsOf(s.name) }))}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "import" && <ImportStagesDialog projectId={projectId} stages={scopeStages} onClose={closeDialog} />}
      {dialog?.kind === "stage" && (
        <AddStageDialog
          after={dialog.afterId ? stageById.get(dialog.afterId)?.name : undefined}
          pending={m.createStageMutation.isPending || m.reorderStagesMutation.isPending}
          onAdd={(name) => void addStage(name, dialog.afterId)}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "item" && (
        <AddItemDialog
          stages={ordered}
          initialStageId={currentStage}
          typeOptions={typeOptions}
          onAdd={({ title, itemType, stageId }) => {
            openStage(stageId);
            m.createItemMutation.mutate({ title, itemType, stage: stageById.get(stageId)!.name });
          }}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "labour" && stageById.has(dialog.stageId) && (
        <TrackLabourDialog
          stage={stageById.get(dialog.stageId)!}
          codes={labourCodes}
          onSave={(id, labourTrackers) => m.updateLabourTrackersMutation.mutate({ id, labourTrackers })}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "toTemplate" && user && scopeItems.some((i) => i.id === dialog.id) && (
        <AddToTemplateDialog open onOpenChange={(o) => { if (!o) closeDialog(); }} scopeItem={scopeItems.find((i) => i.id === dialog.id)!} />
      )}
      {dialog?.kind === "gear" && scopeItems.some((i) => i.id === dialog.id) && (
        <GearDialog item={scopeItems.find((i) => i.id === dialog.id)!} onUpdate={updateItem} onClose={closeDialog} />
      )}
      {dialog?.kind === "file" && <FilePreviewDialog file={dialog.file} onClose={closeDialog} />}
      <ConfirmDialog
        open={dialog?.kind === "deleteItem"}
        onOpenChange={(o) => { if (!o) closeDialog(); }}
        title={`Delete "${dialog?.kind === "deleteItem" ? scopeItems.find((i) => i.id === dialog.id)?.title ?? "item" : ""}"?`}
        description="This can't be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (dialog?.kind !== "deleteItem") return;
          if (detailId === dialog.id) setDetailId(null);
          m.deleteItemMutation.mutate(dialog.id);
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === "deleteStage"}
        onOpenChange={(o) => { if (!o) closeDialog(); }}
        title={`Delete "${dialog?.kind === "deleteStage" ? stageById.get(dialog.id)?.name ?? "stage" : ""}"?`}
        description={dialog?.kind === "deleteStage" && (viewById.get(dialog.id)?.items.length ?? 0) > 0
          ? `Its ${plural(viewById.get(dialog.id)!.items.length, "item")} won't show on the Scope page any more. This can't be undone.`
          : "This can't be undone."}
        confirmLabel="Delete stage"
        destructive
        onConfirm={() => { if (dialog?.kind === "deleteStage") m.deleteStageMutation.mutate(dialog.id); }}
      />
    </div>
  );
}

/** A project with no stages: the company's real templates to start from, or a blank stage. */
function NoScopeYet({ onLoad, onAddStage }: { onLoad: (templateId?: string) => void; onAddStage: () => void }) {
  const { data: templates, isLoading } = useQuery<ScopeTemplate[]>({ queryKey: ["/api/scope-templates"] });
  const list = templates ?? [];
  return (
    <div className="mx-auto max-w-md px-4 py-14" data-testid="scope-empty-state">
      <EmptyState
        variant="inline"
        icon={ListTree}
        title="No scope yet"
        description={list.length > 0 ? "Start from one of your scope templates, or add a stage." : isLoading ? "Looking for your scope templates…" : "Add a stage to start this project's scope."}
        action={list.length > 0
          ? { label: "Load template", onClick: () => onLoad(), icon: Download, "data-testid": "button-empty-load-template" }
          : { label: "Add Stage", onClick: onAddStage, icon: Plus, "data-testid": "button-empty-add-stage" }}
        secondaryActions={list.length > 0 ? [{ label: "Add Stage", onClick: onAddStage, icon: Plus, "data-testid": "button-empty-add-stage" }] : undefined}
        className="py-0"
      />
      {list.length > 0 && (
        <div className="mt-6 overflow-hidden rounded-md border border-[hsl(var(--sheet-border))]" data-testid="scope-empty-templates">
          {list.slice(0, 5).map((t) => {
            const c = scopeTemplateCounts(t.templateData);
            return (
              <button key={t.id} type="button" onClick={() => onLoad(t.id)} className={cn("flex min-h-[44px] w-full items-center gap-2 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-[hsl(var(--mdt-hover))]", HAIRLINE)} data-testid={`empty-template-${t.id}`}>
                <span className="min-w-0 flex-1 font-medium">{t.name}</span>
                <span className={cn("shrink-0 text-xs tabular-nums", FAINT_TEXT)}>{countsLabel(c.stages, c.items)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
