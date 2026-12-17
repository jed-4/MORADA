import { useState, useRef, useEffect, useMemo } from "react";
import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import NotionEditor from "@/components/NotionEditor";
import { useToast, toast as toastFn } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { templateSaveQueue, type TemplateItemsSaveQueue, type TemplateSaveStatus } from "@/components/estimates/TemplateItemsSaveQueue";
import { parseScopeTemplateData, scopeTemplateBlob, settingsChange, type ScopeTemplateBlob } from "@/components/scope/scopeTemplateSave";
import { Checkbox } from "@/components/ui/checkbox";
import { 
  ArrowLeft, 
  Plus, 
  MoreVertical, 
  Trash2, 
  Edit3, 
  GripVertical,
  ChevronDown,
  ChevronRight,
  Layers,
  Settings,
  Pen,
  Filter,
  FolderPlus,
  Check,
} from "lucide-react";
import type { ScopeTemplate, Project } from "@shared/schema";
import { SCOPE_TYPES, type ChecklistItem } from "@/components/scope/types";
import { ChecklistEditor } from "@/components/scope/ChecklistEditor";
import { scopeLoadSummary, type ScopeLoadResult } from "@shared/scopeTemplateLoad";
import { visibleTypeDefsFor, isItemVisibleToRole } from "@/components/scope/checklistCollapse";
import { useAuth } from "@/hooks/use-auth";
import { StageCrewTypeChip, ItemCrewTagBadge } from "@/components/scope/StageCrewTypeChip";
import { normItemCrewTag, type ItemCrewTag, type StageCrewType } from "@shared/scopeCrewType";
import type { ScopeItemTypeDefinition } from "@shared/schema";

// Same item types as the project Scope page (one list, client/src/components/scope/types.ts).
const ITEM_TYPES = SCOPE_TYPES;
type ItemType = typeof ITEM_TYPES[number];

const getTypeLabel = (type: string | null | undefined): string => {
  const typeMap: Record<string, string> = {
    'e-note': 'E-NOTE',
    'scope': 'SCOPE',
    'note': 'NOTE',
    'tool': 'TOOL',
    'material': 'MATERIAL',
    'proposal': 'PROPOSAL',
    'checklist': 'CHECKLIST',
    // Legacy types - map to closest equivalent
    'Labour': 'SCOPE',
    'Material': 'MATERIAL',
    'Equipment': 'TOOL',
    'Subcontractor': 'SCOPE',
    'Other': 'SCOPE',
  };
  return typeMap[type || 'scope'] || type?.toUpperCase() || 'SCOPE';
};

// Normalize legacy item type to new format
const normalizeItemType = (type: string | null | undefined): string => {
  const legacyMap: Record<string, string> = {
    'Labour': 'scope',
    'Material': 'material',
    'Equipment': 'tool',
    'Subcontractor': 'scope',
    'Other': 'scope',
  };
  if (!type) return 'scope';
  return legacyMap[type] || type;
};
import { DndContext, closestCenter, DragEndEvent, useSensor, useSensors, PointerSensor } from '@dnd-kit/core';
import { arrayMove, SortableContext, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const CASVA_LILAC = 'hsl(var(--primary))';

interface TemplateStage {
  id: string;
  name: string;
  sortOrder: number;
  /** Our crew / Subcontractor / Both. Missing = Both. */
  type?: StageCrewType;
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
  /** Only for groups of this crew type (or Both). Missing = for everyone. */
  crewType?: ItemCrewTag | null;
}

/** "For" picker value ⇄ stored tag. */
const CREW_FOR_EVERYONE = "everyone";
const crewForValue = (tag: unknown) => normItemCrewTag(tag) ?? CREW_FOR_EVERYONE;
const crewTagFromValue = (v: string): ItemCrewTag | null => normItemCrewTag(v);

/** Who an item is for — used in the add and edit dialogs. */
function CrewForSelect({ value, onChange, testId }: { value: unknown; onChange: (tag: ItemCrewTag | null) => void; testId: string }) {
  return (
    <div className="space-y-2">
      <Label>For</Label>
      <Select value={crewForValue(value)} onValueChange={(v) => onChange(crewTagFromValue(v))}>
        <SelectTrigger data-testid={testId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={CREW_FOR_EVERYONE}>Everyone</SelectItem>
          <SelectItem value="our_crew">Our crew only</SelectItem>
          <SelectItem value="subcontractor">Subcontractor only</SelectItem>
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground leading-snug">
        Load Template copies a tagged item only into a group of that type, or a Both group.
      </p>
    </div>
  );
}

/** Template lines ⇄ the shared editor's shape (always unticked). */
const toEditorLines = (lines?: Array<{ id: string; text: string }>): ChecklistItem[] =>
  (lines || []).map((l) => ({ id: l.id, text: l.text, completed: false }));
const fromEditorLines = (lines: ChecklistItem[]) => lines.map((l) => ({ id: l.id, text: l.text }));

interface TemplateData {
  stages: TemplateStage[];
  items: TemplateItem[];
}

interface SortableItemProps {
  item: TemplateItem;
  onEdit: (item: TemplateItem) => void;
  onDelete: (id: string) => void;
  isSelected: boolean;
  onToggleSelect: (id: string) => void;
  onChangeLines: (id: string, lines: Array<{ id: string; text: string }>) => void;
}

function stripHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function SortableItem({ item, onEdit, onDelete, isSelected, onToggleSelect, onChangeLines }: SortableItemProps) {
  const isChecklist = item.itemType === 'checklist';
  const [linesOpen, setLinesOpen] = useState(false);
  const lineCount = item.checklistItems?.length ?? 0;
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const combinedStyle = {
    ...style,
    '--tw-ring-color': isSelected ? CASVA_LILAC : undefined,
  } as React.CSSProperties;

  return (
    <div
      ref={setNodeRef}
      style={combinedStyle}
      className={`border rounded-lg bg-card ${isSelected ? 'ring-2' : ''}`}
      data-testid={`template-item-${item.id}`}
    >
    <div className="flex items-center gap-2 p-2 hover-elevate group rounded-lg">
      <Checkbox
        checked={isSelected}
        onCheckedChange={() => onToggleSelect(item.id)}
        className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
        data-testid={`checkbox-item-${item.id}`}
      />
      
      <div
        {...attributes}
        {...listeners}
        className="cursor-grab hover:bg-muted rounded p-1"
      >
        <GripVertical className="h-4 w-4 text-muted-foreground" />
      </div>
      
      {isChecklist && (
        <button
          type="button"
          onClick={() => setLinesOpen((o) => !o)}
          className="h-5 w-5 -mx-1 shrink-0 flex items-center justify-center rounded hover-elevate text-muted-foreground"
          aria-expanded={linesOpen}
          aria-label={linesOpen ? `Hide lines of ${item.title}` : `Show lines of ${item.title}`}
          data-testid={`button-toggle-lines-${item.id}`}
        >
          {linesOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
      )}
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium text-sm min-w-0 break-words sm:truncate">{item.title}</span>
          {item.itemType && (
            <Badge variant="outline" className="h-4 text-data shrink-0">
              {getTypeLabel(item.itemType)}
            </Badge>
          )}
          <ItemCrewTagBadge tag={item.crewType} testId={`badge-item-crew-${item.id}`} />
          {isChecklist && (
            <button
              type="button"
              onClick={() => setLinesOpen((o) => !o)}
              className="text-xs text-muted-foreground tabular-nums whitespace-nowrap hover:text-foreground"
              data-testid={`text-line-count-${item.id}`}
            >
              {lineCount} {lineCount === 1 ? 'line' : 'lines'}
            </button>
          )}
        </div>
        {stripHtml(item.description || '') && (
          <p className="text-xs text-muted-foreground line-clamp-1">{stripHtml(item.description || '')}</p>
        )}
      </div>

      {item.quantity && item.rate && (
        <div className="text-xs text-muted-foreground">
          {item.quantity} × ${(item.rate / 100).toFixed(2)}
        </div>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
            data-testid={`button-menu-item-${item.id}`}
          >
            <MoreVertical className="h-3 w-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => onEdit(item)} data-testid={`menu-edit-${item.id}`}>
            <Edit3 className="h-4 w-4 mr-2" />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem 
            onClick={() => onDelete(item.id)} 
            className="text-destructive"
            data-testid={`menu-delete-${item.id}`}
          >
            <Trash2 className="h-4 w-4 mr-2" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    {isChecklist && linesOpen && (
      <div className="ml-10 mr-2 mb-2 border-l-2 border-primary/20 pl-4 py-2 space-y-1 bg-muted/20 rounded-r" data-testid={`template-lines-${item.id}`}>
        <ChecklistEditor
          itemId={item.id}
          lines={toEditorLines(item.checklistItems)}
          scope="template"
          onChange={(lines) => onChangeLines(item.id, fromEditorLines(lines))}
        />
      </div>
    )}
    </div>
  );
}

export default function ScopeTemplateDetail() {
  const params = useParams<{ templateId: string }>();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [addItemDialogOpen, setAddItemDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<TemplateItem | null>(null);
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);
  const [expandedStages, setExpandedStages] = useState<Set<string>>(new Set());
  const [addStageDialogOpen, setAddStageDialogOpen] = useState(false);
  const [newStageName, setNewStageName] = useState("");
  const [editingStageId, setEditingStageId] = useState<string | null>(null);
  const [editingStageName, setEditingStageName] = useState("");
  const editInputRef = useRef<HTMLInputElement>(null);
  const [addingToStageId, setAddingToStageId] = useState<string | null>(null);
  
  const [newItem, setNewItem] = useState<Partial<TemplateItem>>({
    title: "",
    description: "",
    itemType: "scope",
    stageId: undefined,
  });

  // Filtering and selection state
  const [activeTypeFilters, setActiveTypeFilters] = useState<Set<string>>(new Set(ITEM_TYPES));
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [addToProjectDialogOpen, setAddToProjectDialogOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");

  // Stage → project state
  const [addStageToProjectOpen, setAddStageToProjectOpen] = useState(false);
  const [stageForProject, setStageForProject] = useState<TemplateStage | null>(null);
  const [stageProjectId, setStageProjectId] = useState<string>("");

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    })
  );

  const { data: template, isLoading } = useQuery<ScopeTemplate>({
    queryKey: ["/api/scope-templates", params.templateId],
    queryFn: async () => {
      const res = await fetch(`/api/scope-templates/${params.templateId}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch template");
      return res.json();
    },
    enabled: !!params.templateId,
  });

  // Same role rule as the project Scope page: a type the company has limited
  // to some roles (e.g. Proposal) is hidden from everyone else unless admin.
  const { user } = useAuth();
  const { data: scopeItemTypeDefs = [] } = useQuery<ScopeItemTypeDefinition[]>({
    queryKey: ['/api/scope-item-types'],
  });
  const roleName = (user as any)?.roleName ?? '';
  const isAdmin = /admin|owner|general manager/i.test(roleName);
  const visibleTypeDefs = visibleTypeDefsFor(scopeItemTypeDefs, (user as any)?.roleId ?? null);
  const canSeeItem = (item: TemplateItem) =>
    isItemVisibleToRole({ itemType: normalizeItemType(item.itemType) }, scopeItemTypeDefs, visibleTypeDefs, isAdmin);

  // Fetch projects for bulk add
  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  // ── Saving (round 9 follow-up) ─────────────────────────────────────────────
  // Every change is an updater on the LATEST cached template: it shows at once
  // and the complete state goes through one save queue per template — one
  // PATCH at a time, newest state only, failed edits kept with a Retry.
  // Nothing says "saved" until the server has confirmed it.
  const detailKey = ["/api/scope-templates", params.templateId];
  const [saveStatus, setSaveStatus] = useState<TemplateSaveStatus>("idle");
  const saveQueue = useMemo(() => {
    if (!params.templateId) return null;
    const id = params.templateId;
    const q: TemplateItemsSaveQueue<ScopeTemplateBlob> = templateSaveQueue<ScopeTemplateBlob>(`scope-template:${id}`, () => ({
      send: (blob) => apiRequest(`/api/scope-templates/${id}`, "PATCH", blob),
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

  /** Apply a change to the newest cached template, show it, and queue the full state. */
  const commitTemplate = (change: (cur: ScopeTemplateBlob) => Partial<ScopeTemplateBlob>) => {
    const cached = queryClient.getQueryData<ScopeTemplate>(detailKey);
    if (!cached || !saveQueue) return;
    const cur = scopeTemplateBlob(cached as any);
    const next: ScopeTemplateBlob = { ...cur, ...change(cur) };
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

  const templateData = parseScopeTemplateData(template?.templateData) as unknown as TemplateData;
  const stages = [...templateData.stages].sort((a, b) => a.sortOrder - b.sortOrder);
  const items = templateData.items;

  useEffect(() => {
    if (stages.length > 0 && expandedStages.size === 0) {
      setExpandedStages(new Set(stages.map(s => s.id)));
    }
  }, [template?.id]);

  /** Structural edits: each one starts from the newest stages + items, never a render-time copy. */
  const updateTemplateData = (fn: (d: TemplateData) => TemplateData) =>
    commitTemplate(cur => ({ templateData: fn(cur.templateData as unknown as TemplateData) as any }));

  const getItemsByStage = (stageId: string) => {
    return items.filter(item => item.stageId === stageId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  };

  const getStageTotal = (stageId: string) => {
    return getItemsByStage(stageId).reduce((sum, item) => {
      const qty = item.quantity || 0;
      const rate = item.rate || 0;
      return sum + (qty * rate);
    }, 0);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    updateTemplateData(d => {
      const activeItem = d.items.find(item => item.id === active.id);
      const overItem = d.items.find(item => item.id === over.id);
      if (!activeItem || !overItem || activeItem.stageId !== overItem.stageId) return d;
      const stageItems = d.items.filter(item => item.stageId === activeItem.stageId)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const otherItems = d.items.filter(item => item.stageId !== activeItem.stageId);
      const oldIndex = stageItems.findIndex(item => item.id === active.id);
      const newIndex = stageItems.findIndex(item => item.id === over.id);
      const reordered = arrayMove(stageItems, oldIndex, newIndex).map((item, idx) => ({ ...item, sortOrder: idx }));
      return { ...d, items: [...otherItems, ...reordered] };
    });
  };

  const handleAddStage = () => {
    if (!newStageName.trim()) {
      toast({
        title: "Missing name",
        description: "Please enter a stage name.",
        variant: "destructive",
      });
      return;
    }
    const newStage: TemplateStage = {
      id: `stage-${Date.now()}`,
      name: newStageName.trim(),
      sortOrder: 0,
    };
    updateTemplateData(d => ({ ...d, stages: [...d.stages, { ...newStage, sortOrder: d.stages.length }] }));
    setExpandedStages(prev => new Set([...prev, newStage.id]));
    setAddStageDialogOpen(false);
    setNewStageName("");
  };

  const handleRenameStage = (stageId: string) => {
    const name = editingStageName.trim();
    setEditingStageId(null);
    setEditingStageName("");
    if (!name) return;
    updateTemplateData(d => ({ ...d, stages: d.stages.map(stage => (stage.id === stageId ? { ...stage, name } : stage)) }));
  };

  // Stage type: only changes what Load Template copies into a project group
  // created from this one. Nothing in the template is removed.
  const handleChangeStageType = (stageId: string, type: StageCrewType) => {
    updateTemplateData(d => ({ ...d, stages: d.stages.map(stage => (stage.id === stageId ? { ...stage, type } : stage)) }));
  };

  const handleDeleteStage = (stageId: string) => {
    if (getItemsByStage(stageId).length > 0) {
      toast({
        title: "Cannot delete stage",
        description: "Stage must be empty before deleting. Move or delete items first.",
        variant: "destructive",
      });
      return;
    }
    updateTemplateData(d => ({
      ...d,
      stages: d.stages.filter(stage => stage.id !== stageId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((stage, idx) => ({ ...stage, sortOrder: idx })),
    }));
  };

  const handleAddItem = () => {
    if (!newItem.title?.trim()) {
      toast({
        title: "Missing title",
        description: "Please enter an item title.",
        variant: "destructive",
      });
      return;
    }

    const targetStageId = addingToStageId || newItem.stageId || stages[0]?.id;
    if (!targetStageId) {
      toast({
        title: "No stage available",
        description: "Please create a stage first.",
        variant: "destructive",
      });
      return;
    }

    const base: Omit<TemplateItem, "sortOrder"> = {
      id: crypto.randomUUID(),
      title: newItem.title.trim(),
      description: newItem.description?.trim(),
      itemType: newItem.itemType,
      stageId: targetStageId,
      ...(newItem.itemType === 'checklist' ? { checklistItems: newItem.checklistItems || [] } : {}),
      ...(normItemCrewTag(newItem.crewType) ? { crewType: normItemCrewTag(newItem.crewType) } : {}),
    };
    updateTemplateData(d => ({
      ...d,
      items: [...d.items, { ...base, sortOrder: d.items.filter(i => i.stageId === targetStageId).length } as TemplateItem],
    }));
    setAddItemDialogOpen(false);
    setAddingToStageId(null);
    setNewItem({
      title: "",
      description: "",
      itemType: "scope",
      stageId: undefined,
      checklistItems: [],
      crewType: null,
    });
  };

  const handleEditItem = (item: TemplateItem) => {
    setEditingItem({ ...item });
    setEditDialogOpen(true);
  };

  const handleSaveEdit = () => {
    if (!editingItem) return;
    const edited = editingItem;
    updateTemplateData(d => ({
      ...d,
      items: d.items.map(item => (item.id === edited.id ? { ...edited, quantity: item.quantity, rate: item.rate } : item)),
    }));
    setEditDialogOpen(false);
    setEditingItem(null);
  };

  const handleChangeLines = (itemId: string, lines: Array<{ id: string; text: string }>) => {
    updateTemplateData(d => ({ ...d, items: d.items.map(item => (item.id === itemId ? { ...item, checklistItems: lines } : item)) }));
  };

  const handleDeleteItem = (itemId: string) => {
    updateTemplateData(d => ({ ...d, items: d.items.filter(item => item.id !== itemId) }));
  };

  // Settings: typed into a local draft, saved once when you leave the field.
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

  // Filter and selection functions
  const toggleTypeFilter = (type: string) => {
    setActiveTypeFilters(prev => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    const filteredItemIds = items
      .filter(passesFilter)
      .map(item => item.id);
    
    const allSelected = filteredItemIds.every(id => selectedItems.has(id));
    if (allSelected) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(filteredItemIds));
    }
  };

  const toggleItemSelect = (itemId: string) => {
    setSelectedItems(prev => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  };

  // Add selected items to project mutation
  const addToProjectMutation = useMutation({
    mutationFn: async ({ projectId, itemIds }: { projectId: string; itemIds: string[] }) => {
      // Same safe load as Scope > Load Template: adds only, skips duplicates,
      // one transaction.
      return await apiRequest(`/api/scope-templates/${params.templateId}/apply`, 'POST', { projectId, itemIds });
    },
    onSuccess: (result: ScopeLoadResult, { projectId }) => {
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/scope`] });
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/scope-stages`] });
      setAddToProjectDialogOpen(false);
      setSelectedItems(new Set());
      setSelectedProjectId("");
      toast({
        title: `Added to ${projects.find(p => p.id === projectId)?.name ?? 'project'}`,
        description: scopeLoadSummary(result),
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to add items to project.",
        variant: "destructive",
      });
    },
  });

  const handleAddToProject = () => {
    if (!selectedProjectId || selectedItems.size === 0) return;
    addToProjectMutation.mutate({ 
      projectId: selectedProjectId, 
      itemIds: Array.from(selectedItems) 
    });
  };

  // Add a single stage's items to a project
  const addStageToProjectMutation = useMutation({
    mutationFn: async ({ projectId, stageName }: { projectId: string; stageName: string }) => {
      return await apiRequest(
        `/api/scope-templates/${params.templateId}/apply-stage`,
        'POST',
        { projectId, stageName },
      );
    },
    onSuccess: (data: ScopeLoadResult, { projectId }) => {
      const project = projects.find(p => p.id === projectId);
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/scope`] });
      queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/scope-stages`] });
      setAddStageToProjectOpen(false);
      setStageForProject(null);
      setStageProjectId("");
      toast({
        title: `Stage added to ${project?.name ?? 'project'}`,
        description: scopeLoadSummary(data),
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to add stage to project.",
        variant: "destructive",
      });
    },
  });

  // Check if item passes current filters
  function passesFilter(item: TemplateItem) {
    if (!canSeeItem(item)) return false;
    if (!item.itemType) return true; // Items without type always show
    const normalizedType = normalizeItemType(item.itemType);
    return activeTypeFilters.has(normalizedType);
  }

  const toggleStage = (stageId: string) => {
    setExpandedStages(prev => {
      const next = new Set(prev);
      if (next.has(stageId)) {
        next.delete(stageId);
      } else {
        next.add(stageId);
      }
      return next;
    });
  };

  const openAddItemForStage = (stageId: string) => {
    setAddingToStageId(stageId);
    setNewItem(prev => ({ ...prev, stageId }));
    setAddItemDialogOpen(true);
  };

  const handleStageKeyDown = (e: React.KeyboardEvent, stageId: string) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleRenameStage(stageId);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setEditingStageId(null);
      setEditingStageName("");
    }
  };

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-sm text-muted-foreground">Loading template...</div>
      </div>
    );
  }

  if (!template) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4">
        <div className="text-sm text-muted-foreground">Template not found</div>
        <Button variant="outline" onClick={() => navigate("/scope-templates")}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Templates
        </Button>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Header Row 1 - Back + Title */}
      <div className="h-9 bg-background flex items-center px-2 gap-3 border-b border-border flex-shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={() => navigate("/scope-templates")}
          data-testid="button-back"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <h2 className="text-sm font-semibold" data-testid="text-template-name">
          {template.name}
        </h2>
        {template.category && (
          <Badge variant="secondary" className="text-xs">
            {template.category}
          </Badge>
        )}
        <Badge variant="outline" className="text-xs">
          {stages.length} {stages.length === 1 ? 'stage' : 'stages'}
        </Badge>
        <Badge variant="outline" className="text-xs">
          {items.length} {items.length === 1 ? 'item' : 'items'}
        </Badge>
        {/* Never "Saved": only what is still going, or what failed and is kept. */}
        <div className="ml-auto pr-1 text-xs">
          {(saveStatus === "saving" || saveStatus === "retrying") && (
            <span className="text-[#898680]" data-testid="scope-template-saving">Saving…</span>
          )}
          {saveStatus === "failed" && (
            <button
              type="button"
              className="rounded-md px-1.5 py-0.5 font-medium text-[#AE3737] hover:bg-[#F9EFEC] dark:hover:bg-[#3A2A28]"
              onClick={() => { void saveQueue?.retry(); }}
              data-testid="scope-template-retry"
            >
              Not saved · Retry
            </button>
          )}
        </div>
      </div>

      {/* Header Row 2 - Actions */}
      <div className="h-9 bg-background flex items-center justify-between px-2 gap-1.5 border-b border-border flex-shrink-0">
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-xs"
            onClick={() => setSettingsDialogOpen(true)}
            data-testid="button-settings"
          >
            <Settings className="h-3 w-3 mr-1" />
            Settings
          </Button>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            className="h-6 w-auto px-2 text-xs border rounded-md bg-background hover-elevate active-elevate-2 flex items-center gap-0.5"
            onClick={() => setAddStageDialogOpen(true)}
            data-testid="button-add-stage"
          >
            <Plus className="w-3 h-3" />
            <span>Add Stage</span>
          </button>
          <button
            className="h-6 w-auto px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5"
            onClick={() => {
              setAddingToStageId(null);
              setAddItemDialogOpen(true);
            }}
            data-testid="button-add-item"
          >
            <Plus className="w-3 h-3" />
            <span>Add Item</span>
          </button>
        </div>
      </div>

      {/* Filter Bar + Bulk Actions */}
      <div className="h-10 bg-background flex items-center justify-between px-2 gap-2 border-b border-border flex-shrink-0">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            <Checkbox
              checked={items.length > 0 && items.every(item => selectedItems.has(item.id))}
              onCheckedChange={toggleSelectAll}
              className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
              data-testid="checkbox-select-all"
            />
            <span className="text-xs text-muted-foreground ml-1">
              {selectedItems.size > 0 ? `${selectedItems.size} selected` : 'Select all'}
            </span>
          </div>
          <div className="h-4 w-px bg-border mx-1" />
          <div className="flex items-center gap-1">
            <Filter className="h-3 w-3 text-muted-foreground" />
            {ITEM_TYPES.map(type => (
              <Badge
                key={type}
                variant={activeTypeFilters.has(type) ? "default" : "outline"}
                className={`h-5 text-data cursor-pointer ${
                  activeTypeFilters.has(type) 
                    ? 'bg-primary hover:bg-primary/90 text-white' 
                    : 'hover:bg-muted'
                }`}
                onClick={() => toggleTypeFilter(type)}
                data-testid={`filter-${type.toLowerCase().replace('-', '')}`}
              >
                {getTypeLabel(type)}
              </Badge>
            ))}
          </div>
        </div>
        
        {selectedItems.size > 0 && (
          <Button
            size="sm"
            className="h-6 text-xs bg-primary hover:bg-primary/90"
            onClick={() => setAddToProjectDialogOpen(true)}
            data-testid="button-add-to-project"
          >
            <FolderPlus className="h-3 w-3 mr-1" />
            Add to Project
          </Button>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-4">
        {stages.length === 0 ? (
          <div className="text-center py-12">
            <Layers className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-sm font-medium mb-2">No stages yet</h3>
            <p className="text-xs text-muted-foreground mb-4">
              Add stages to organize your scope items
            </p>
            <button
              className="h-6 px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5 mx-auto"
              onClick={() => setAddStageDialogOpen(true)}
              data-testid="button-add-first-stage"
            >
              <Plus className="h-3 w-3" />
              Add Stage
            </button>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <div className="space-y-3">
              {stages.map(stage => {
                const stageItems = getItemsByStage(stage.id);
                const isExpanded = expandedStages.has(stage.id);
                const stageTotal = getStageTotal(stage.id);
                const isEditing = editingStageId === stage.id;
                
                return (
                  <div 
                    key={stage.id} 
                    className="rounded-xl bg-muted/20 border border-border/50 overflow-hidden"
                  >
                    {/* Stage Header */}
                    <div 
                      className="h-9 px-3 flex items-center justify-between bg-background/50 group cursor-pointer hover-elevate"
                      onClick={() => !isEditing && toggleStage(stage.id)}
                      data-testid={`stage-header-${stage.id}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        )}
                        
                        {isEditing ? (
                          <Input
                            ref={editInputRef}
                            value={editingStageName}
                            onChange={(e) => setEditingStageName(e.target.value)}
                            onKeyDown={(e) => handleStageKeyDown(e, stage.id)}
                            onBlur={() => handleRenameStage(stage.id)}
                            autoFocus
                            className="h-6 text-sm font-semibold px-2 w-40"
                            data-testid={`input-edit-stage-${stage.id}`}
                            onClick={(e) => e.stopPropagation()}
                          />
                        ) : (
                          <span 
                            className="text-sm font-semibold truncate min-w-0" 
                            data-testid={`text-stage-name-${stage.id}`}
                          >
                            {stage.name}
                          </span>
                        )}

                        {!isEditing && (
                          <StageCrewTypeChip
                            value={stage.type}
                            onChange={(t) => handleChangeStageType(stage.id, t)}
                            hint="A project group created by Load Template takes this type. Items tagged for the other crew type are left out of it."
                            testId={`chip-template-stage-type-${stage.id}`}
                          />
                        )}

                        {stageItems.length > 0 && (
                          <span className="h-4 px-1.5 text-data font-semibold rounded bg-primary/10 text-primary border border-primary/20">
                            {stageItems.length}
                          </span>
                        )}

                        {stageTotal > 0 && (
                          <span className="text-data text-muted-foreground font-medium">
                            ${(stageTotal / 100).toLocaleString()}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {!isEditing && (
                          <button
                            className="h-6 w-6 flex items-center justify-center rounded-md opacity-0 group-hover:opacity-100 transition-opacity hover-elevate"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingStageId(stage.id);
                              setEditingStageName(stage.name);
                            }}
                            data-testid={`button-edit-stage-${stage.id}`}
                          >
                            <Pen className="h-3 w-3" />
                          </button>
                        )}

                        <button
                          className="h-6 px-2 text-data font-medium rounded-md border border-border/50 hover-elevate active-elevate-2 flex items-center gap-0.5"
                          onClick={(e) => {
                            e.stopPropagation();
                            openAddItemForStage(stage.id);
                          }}
                          data-testid={`button-add-item-${stage.id}`}
                        >
                          <Plus className="h-3 w-3" />
                          <span>Item</span>
                        </button>

                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              className="h-6 w-6 flex items-center justify-center rounded-md opacity-0 group-hover:opacity-100 transition-opacity hover-elevate"
                              onClick={(e) => e.stopPropagation()}
                              data-testid={`button-menu-stage-${stage.id}`}
                            >
                              <span className="text-sm leading-none">⋯</span>
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingStageId(stage.id);
                                setEditingStageName(stage.name);
                              }}
                              data-testid={`menu-rename-stage-${stage.id}`}
                            >
                              <Pen className="h-4 w-4 mr-2" />
                              Rename Stage
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                setStageForProject(stage);
                                setStageProjectId("");
                                setAddStageToProjectOpen(true);
                              }}
                              data-testid={`menu-add-stage-to-project-${stage.id}`}
                            >
                              <FolderPlus className="h-4 w-4 mr-2" />
                              Add to Project
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteStage(stage.id);
                              }}
                              className="text-destructive"
                              data-testid={`menu-delete-stage-${stage.id}`}
                            >
                              <Trash2 className="h-4 w-4 mr-2" />
                              Delete Stage
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                    
                    {/* Items Container */}
                    {isExpanded && (
                      <div className="p-2">
                        {stageItems.length === 0 ? (
                          <div 
                            className="text-center text-muted-foreground text-xs border-2 border-dashed rounded-lg flex items-center justify-center"
                            style={{ 
                              height: '60px',
                              borderColor: 'hsl(var(--primary) / 0.25)'
                            }}
                          >
                            <div className="flex flex-col items-center gap-1">
                              <span className="text-xs opacity-60">No items in this stage</span>
                              <button
                                className="text-data text-primary hover:underline"
                                onClick={() => openAddItemForStage(stage.id)}
                              >
                                Add first item
                              </button>
                            </div>
                          </div>
                        ) : (
                          <SortableContext
                            items={stageItems.map(item => item.id)}
                            strategy={verticalListSortingStrategy}
                          >
                            <div className="space-y-2">
                              {stageItems.filter(passesFilter).map(item => (
                                <SortableItem
                                  key={item.id}
                                  item={item}
                                  onEdit={handleEditItem}
                                  onDelete={handleDeleteItem}
                                  isSelected={selectedItems.has(item.id)}
                                  onToggleSelect={toggleItemSelect}
                                  onChangeLines={handleChangeLines}
                                />
                              ))}
                            </div>
                          </SortableContext>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </DndContext>
        )}
      </div>

      {/* Add Stage Dialog */}
      <Dialog open={addStageDialogOpen} onOpenChange={setAddStageDialogOpen}>
        <DialogContent data-testid="dialog-add-stage">
          <DialogHeader>
            <DialogTitle>Add Stage</DialogTitle>
            <DialogDescription>
              Create a new stage to organize scope items.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Stage Name *</Label>
              <Input
                placeholder="e.g., Foundation, Framing, Electrical"
                value={newStageName}
                onChange={(e) => setNewStageName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddStage();
                  }
                }}
                data-testid="input-stage-name"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddStageDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleAddStage}
              className="bg-primary hover:bg-primary/90"
              data-testid="button-confirm-add-stage"
            >
              Add Stage
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Item Dialog */}
      <Dialog open={addItemDialogOpen} onOpenChange={setAddItemDialogOpen}>
        <DialogContent data-testid="dialog-add-item">
          <DialogHeader>
            <DialogTitle>Add Scope Item</DialogTitle>
            <DialogDescription>
              Add a new item to this scope template.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Title *</Label>
              <Input
                placeholder="e.g., Foundation Works"
                value={newItem.title || ""}
                onChange={(e) => setNewItem({ ...newItem, title: e.target.value })}
                data-testid="input-item-title"
              />
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <div className="border rounded-md px-3 py-2" data-testid="input-item-description">
                <NotionEditor
                  content={newItem.description || ""}
                  onChange={(html) => setNewItem({ ...newItem, description: html })}
                  placeholder={newItem.itemType === 'proposal' ? "Proposal text (optional — can stay empty)" : "Describe this scope item..."}
                />
              </div>
            </div>
            {newItem.itemType === 'checklist' && (
              <div className="space-y-2">
                <Label>Checklist lines</Label>
                <div className="border rounded-md px-3 py-2 space-y-1" data-testid="add-item-lines">
                  <ChecklistEditor
                    itemId="new"
                    lines={toEditorLines(newItem.checklistItems)}
                    scope="template"
                    onChange={(lines) => setNewItem({ ...newItem, checklistItems: fromEditorLines(lines) })}
                  />
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Type</Label>
                <Select
                  value={newItem.itemType || "scope"}
                  onValueChange={(value) => setNewItem({ ...newItem, itemType: value })}
                >
                  <SelectTrigger data-testid="select-item-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ITEM_TYPES.map(type => (
                      <SelectItem key={type} value={type}>{getTypeLabel(type)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Stage</Label>
                <Select
                  value={addingToStageId || newItem.stageId || ""}
                  onValueChange={(value) => {
                    setAddingToStageId(value);
                    setNewItem({ ...newItem, stageId: value });
                  }}
                >
                  <SelectTrigger data-testid="select-item-stage">
                    <SelectValue placeholder="Select a stage" />
                  </SelectTrigger>
                  <SelectContent>
                    {stages.map(stage => (
                      <SelectItem key={stage.id} value={stage.id}>
                        {stage.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <CrewForSelect
              value={newItem.crewType}
              onChange={(tag) => setNewItem({ ...newItem, crewType: tag })}
              testId="select-item-crew"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddItemDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleAddItem}
              className="bg-primary hover:bg-primary/90"
              data-testid="button-confirm-add"
            >
              Add Item
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Item Dialog */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent data-testid="dialog-edit-item">
          <DialogHeader>
            <DialogTitle>Edit Scope Item</DialogTitle>
            <DialogDescription>
              Update this scope item.
            </DialogDescription>
          </DialogHeader>
          {editingItem && (
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Title *</Label>
                <Input
                  value={editingItem.title}
                  onChange={(e) => setEditingItem({ ...editingItem, title: e.target.value })}
                  data-testid="input-edit-title"
                />
              </div>
              <div className="space-y-2">
                <Label>Description</Label>
                <div className="border rounded-md px-3 py-2" data-testid="input-edit-description">
                  <NotionEditor
                    key={editingItem.id}
                    content={editingItem.description || ""}
                    onChange={(html) => setEditingItem({ ...editingItem, description: html })}
                    placeholder={editingItem.itemType === 'proposal' ? "Proposal text (optional — can stay empty)" : "Describe this scope item..."}
                  />
                </div>
              </div>
              {editingItem.itemType === 'checklist' && (
                <div className="space-y-2">
                  <Label>Checklist lines</Label>
                  <div className="border rounded-md px-3 py-2 space-y-1" data-testid="edit-item-lines">
                    <ChecklistEditor
                      itemId={editingItem.id}
                      lines={toEditorLines(editingItem.checklistItems)}
                      scope="template"
                      onChange={(lines) => setEditingItem({ ...editingItem, checklistItems: fromEditorLines(lines) })}
                    />
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Type</Label>
                  <Select
                    value={editingItem.itemType || "scope"}
                    onValueChange={(value) => setEditingItem({ ...editingItem, itemType: value })}
                  >
                    <SelectTrigger data-testid="select-edit-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ITEM_TYPES.map(type => (
                        <SelectItem key={type} value={type}>{getTypeLabel(type)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Stage</Label>
                  <Select
                    value={editingItem.stageId || ""}
                    onValueChange={(value) => setEditingItem({ ...editingItem, stageId: value })}
                  >
                    <SelectTrigger data-testid="select-edit-stage">
                      <SelectValue placeholder="Select a stage" />
                    </SelectTrigger>
                    <SelectContent>
                      {stages.map(stage => (
                        <SelectItem key={stage.id} value={stage.id}>
                          {stage.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <CrewForSelect
                value={editingItem.crewType}
                onChange={(tag) => setEditingItem({ ...editingItem, crewType: tag })}
                testId="select-edit-crew"
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleSaveEdit}
              className="bg-primary hover:bg-primary/90"
              data-testid="button-save-edit"
            >
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Settings Dialog */}
      <Dialog open={settingsDialogOpen} onOpenChange={(o) => (o ? setSettingsDialogOpen(true) : closeSettings())}>
        <DialogContent data-testid="dialog-settings">
          <DialogHeader>
            <DialogTitle>Template Settings</DialogTitle>
            <DialogDescription>
              Update template name, category, and description.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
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

      {/* Add to Project Dialog */}
      <Dialog open={addToProjectDialogOpen} onOpenChange={setAddToProjectDialogOpen}>
        <DialogContent data-testid="dialog-add-to-project">
          <DialogHeader>
            <DialogTitle>Add Items to Project</DialogTitle>
            <DialogDescription>
              Add {selectedItems.size} selected item{selectedItems.size !== 1 ? 's' : ''} to a project scope.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Select Project</Label>
              <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
                <SelectTrigger data-testid="select-project">
                  <SelectValue placeholder="Choose a project..." />
                </SelectTrigger>
                <SelectContent>
                  {projects.map(project => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="text-sm text-muted-foreground">
              Selected items:
              <ul className="mt-2 space-y-1 max-h-40 overflow-auto">
                {Array.from(selectedItems).map(itemId => {
                  const item = items.find(i => i.id === itemId);
                  return item ? (
                    <li key={item.id} className="flex items-center gap-2">
                      <Check className="h-3 w-3 text-primary" />
                      <span>{item.title}</span>
                      {item.itemType && (
                        <Badge variant="outline" className="h-4 text-data">{getTypeLabel(item.itemType)}</Badge>
                      )}
                    </li>
                  ) : null;
                })}
              </ul>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddToProjectDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleAddToProject}
              disabled={!selectedProjectId || addToProjectMutation.isPending}
              className="bg-primary hover:bg-primary/90"
              data-testid="button-confirm-add-to-project"
            >
              {addToProjectMutation.isPending ? "Adding..." : "Add to Project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Stage to Project Dialog */}
      <Dialog open={addStageToProjectOpen} onOpenChange={setAddStageToProjectOpen}>
        <DialogContent data-testid="dialog-add-stage-to-project">
          <DialogHeader>
            <DialogTitle>Add Stage to Project</DialogTitle>
            <DialogDescription>
              {stageForProject && (
                <>
                  Add <strong>{stageForProject.name}</strong> ({getItemsByStage(stageForProject.id).length} item{getItemsByStage(stageForProject.id).length !== 1 ? 's' : ''}) to a project scope.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Select Project</Label>
              <Select value={stageProjectId} onValueChange={setStageProjectId}>
                <SelectTrigger data-testid="select-project-for-stage">
                  <SelectValue placeholder="Choose a project..." />
                </SelectTrigger>
                <SelectContent>
                  {projects.map(project => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddStageToProjectOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!stageProjectId || !stageForProject) return;
                addStageToProjectMutation.mutate({
                  projectId: stageProjectId,
                  stageName: stageForProject.name,
                });
              }}
              disabled={!stageProjectId || addStageToProjectMutation.isPending}
              data-testid="button-confirm-add-stage-to-project"
            >
              {addStageToProjectMutation.isPending ? "Adding..." : "Add to Project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
