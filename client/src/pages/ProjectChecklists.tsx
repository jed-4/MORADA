/**
 * A project's checklists: Group → Checklist → Items on one flat sheet.
 * Ticking and typing happen in the rows; an item's photos, notes and result are
 * in the panel beside them. On a phone a checklist opens as its own screen.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useParams, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowLeft, CalendarDays, ChevronRight, Filter, GripVertical, Layers, ListChecks, Loader2, Lock, MessageSquare, MoreVertical, Paperclip, Plus, Settings2, X } from "lucide-react";
import { PinRowButton } from "@/components/widgets/PinRowButton";
import { ResponsivePanel } from "@/components/morada-data-table";
import { PageToolbar, ToolbarIconButton, ToolbarPrimaryButton, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { usePageCrumbMeta } from "@/components/layout/PageFrame";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useAuth } from "@/hooks/use-auth";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { usePageTitle } from "@/hooks/usePageTitle";
import { cn } from "@/lib/utils";
import { attachmentsOf, CHECKLIST_STATUSES, inChecklistView, isItemDone, isPastDue, itemResult, personNotes, type ChecklistView } from "@shared/checklists";
import { auDate, dayKey } from "@shared/auDate";
import { compareCreatedAt, compareNumberedNames } from "@shared/utils";
import {
  BAND, DANGER, EditableTitle, FAINT, GROUP_BAND, Initials, InlineInput, INK, MENU_ITEM, ON_HOVER, PersonList, PLUM, PriorityPill, Progress, ResultPill,
  ROW_HOVER, ROW_ICON, ROW_LINE, SignedPill, SOFT, StatusPill, useAfterMenu, ViewPills, type Person,
} from "@/components/checklists/checklistBits";
import { checklistActions as act, fetchGroupItems, useGroupItems, useProjectChecklists, type ChecklistRow, type GroupRow, type ItemRow } from "@/components/checklists/checklistData";
import { ChecklistItemList } from "@/components/checklists/ChecklistItemList";
import { ItemDrawer, LinkPicker, noonOf } from "@/components/checklists/ItemDrawer";
import {
  ActivityDialog, AddGroupDialog, SaveTemplateDialog, SignOffDialog, signOffUrl, templateSyncKey, UpdateTemplateDialog, type SignOffDetails, type TemplateSync,
} from "@/components/checklists/ChecklistDialogs";

interface Stage { id: string; name: string }
type Dialogs =
  | { kind: "group"; fromTemplate: boolean }
  | { kind: "activity"; groupId: string; checklistId?: string }
  | { kind: "signOff" | "saveTemplate" | "deleteChecklist"; checklistId: string }
  | { kind: "updateTemplate"; checklistId: string; sync: TemplateSync }
  | { kind: "deleteGroup"; groupId: string }
  | { kind: "deleteItem"; item: ItemRow };

const flip = (set: Set<string>, id: string) => { const next = new Set(set); if (!next.delete(id)) next.add(id); return next; };

/** What every row needs, so it isn't threaded through one prop at a time. */
interface Shared {
  projectId: string;
  phone: boolean;
  people: Person[];
  stages: Stage[];
  openItemId: string | null;
  openItem: (item: ItemRow) => void;
  deleteItem: (item: ItemRow) => void;
  dialog: (d: Dialogs) => void;
  exportPdf: (c: ChecklistRow) => void;
  exporting: string | null;
  duplicate: (c: ChecklistRow) => void;
}

export default function ProjectChecklists() {
  const { projectId = "" } = useParams<{ projectId: string }>();
  const [path, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  const phone = useIsMobile();
  const { toast } = useToast();
  const { user } = useAuth();
  const userName = user ? `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.email || "Unknown" : "Unknown";
  usePageTitle({ pageName: "Checklists" });

  const { data: rows = [], isLoading, isError, refetch } = useProjectChecklists(projectId);
  const { data: people = [] } = useQuery<Person[]>({ queryKey: ["/api/users/assignable"] });
  const { data: stages = [] } = useQuery<Stage[]>({ queryKey: [`/api/projects/${projectId}/scope-stages`], enabled: !!projectId });
  const { data: projects } = useQuery<{ id: string; name: string }[]>({ queryKey: ["/api/projects"] });

  const [view, setView] = useState<ChecklistView>("all");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [person, setPerson] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());
  const [openLists, setOpenLists] = useState<Set<string>>(new Set());
  /** The checklist a phone is showing on its own screen. */
  const [screen, setScreen] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ id: string; checklistId: string; groupId: string } | null>(null);
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [addingTo, setAddingTo] = useState<string | null>(null);

  // ── Links into the page: ?scopeStageId= ?group= ?checklist= ?item= ────────
  const stageId = params.get("scopeStageId");
  const wantGroup = params.get("group");
  const wantList = params.get("checklist");
  const wantItem = params.get("item");
  const ready = rows.length > 0;
  useEffect(() => {
    if (!ready || !(wantGroup || wantList)) return;
    const list = rows.flatMap((g) => g.groups).find((c) => c.id === wantList);
    const group = rows.find((g) => g.id === (list?.instanceId ?? wantGroup));
    if (!group) return;
    const lists = list ? [list] : group.groups;
    setClosedGroups((s) => { const next = new Set(s); next.delete(group.id); return next; });
    setOpenLists((s) => new Set(Array.from(s).concat(lists.map((c) => c.id))));
    if (list) setScreen(list.id);
    if (list && wantItem) setDrawer({ id: wantItem, checklistId: list.id, groupId: group.id });
    setTimeout(() => document.querySelector(`[data-testid="group-${group.id}"]`)?.scrollIntoView({ block: "start" }), 50);
    // Once per link; the rows changing underneath mustn't jump the page again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, wantGroup, wantList, wantItem]);

  // ── What shows ───────────────────────────────────────────────────────────
  const inStage = useMemo(() => rows
    .filter((g) => !stageId || g.scopeStageId === stageId)
    .map((g) => ({ ...g, groups: [...(g.groups ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || compareNumberedNames(a.name, b.name)) }))
    .sort(compareCreatedAt), [rows, stageId]);
  const allLists = useMemo(() => inStage.flatMap((g) => g.groups), [inStage]);
  const filters = (status !== "all" ? 1 : 0) + (person !== "all" ? 1 : 0);
  const narrowed = view !== "all" || !!search.trim() || filters > 0 || hideDone;
  const groupIsMine = useCallback((g: GroupRow) => view === "mine" && !!user && g.assigneeId === user.id, [view, user]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inStage.map((g) => ({
      ...g,
      groups: g.groups.filter((c) => (groupIsMine(g) || inChecklistView(c, view, user?.id))
        && (status === "all" || c.status === status)
        && (person === "all" || c.assigneeId === person || (c.itemAssigneeIds ?? []).includes(person))
        && !(hideDone && c.status === "completed")
        && (!q || c.name.toLowerCase().includes(q) || g.name.toLowerCase().includes(q))),
    })).filter((g) => !narrowed || g.groups.length > 0);
  }, [inStage, view, user?.id, status, person, hideDone, search, narrowed, groupIsMine]);

  const countIn = (v: ChecklistView) => inStage.reduce((n, g) => n + g.groups.filter((c) => (v === "mine" && !!user && g.assigneeId === user.id) || inChecklistView(c, v, user?.id)).length, 0);
  const views = ([["all", "All"], ["open", "Open"], ["mine", "Mine"], ["attention", phone ? "Overdue" : "Overdue / Failed"]] as const)
    .map(([id, label]) => ({ id: id as ChecklistView, label, count: phone ? countIn(id) : undefined }));

  const done = allLists.reduce((n, c) => n + c.completedCount, 0);
  const total = allLists.reduce((n, c) => n + c.totalCount, 0);
  usePageCrumbMeta(allLists.length > 0 ? { aside: { label: "", value: `${allLists.length} checklist${allLists.length === 1 ? "" : "s"} · ${done}/${total} items complete` } } : null);

  // ── Actions ──────────────────────────────────────────────────────────────
  const exportPdf = async (c: ChecklistRow) => {
    setExporting(c.id);
    try {
      const [{ pdf }, { ChecklistPdfDocument }, items, signOff] = await Promise.all([
        import("@react-pdf/renderer"),
        import("@/components/checklists/ChecklistPdfDocument"),
        fetchGroupItems(c.instanceId),
        fetch(signOffUrl(c.id), { credentials: "include" }).then((r) => { if (!r.ok) throw new Error("The sign-off couldn't be loaded"); return r.json() as Promise<SignOffDetails>; }),
      ]);
      const blob = await pdf(ChecklistPdfDocument({
        name: c.name, groupName: rows.find((g) => g.id === c.instanceId)?.name ?? "", projectName: projects?.find((p) => p.id === projectId)?.name ?? "",
        status: c.status, dueDate: c.dueDate, assigneeName: c.assigneeName, items: items.filter((i) => i.groupId === c.id), signOff,
      })).toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${c.name.replace(/[^\w\- ]+/g, "").trim() || "Checklist"} ${auDate(new Date())}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      console.error("Checklist PDF failed:", e);
      toast({ title: "Couldn't make the PDF", description: "Please try again.", variant: "destructive" });
    } finally {
      setExporting(null);
    }
  };

  const addChecklist = async (groupId: string, name: string) => {
    const made = await act.addChecklist(groupId, name);
    if (!made) return;
    setOpenLists((s) => new Set(s).add(made.id));
    if (phone) setScreen(made.id);
  };

  const shared: Shared = {
    projectId, phone, people, stages, exportPdf, exporting,
    openItemId: drawer?.id ?? null,
    openItem: (item) => setDrawer((d) => (d?.id === item.id ? null : { id: item.id, checklistId: item.groupId!, groupId: item.instanceId })),
    deleteItem: (item) => {
      const kept = personNotes(item.notes).length + attachmentsOf(item.attachmentIds).length;
      if (kept > 0) setDialog({ kind: "deleteItem", item });
      else { if (drawer?.id === item.id) setDrawer(null); void act.deleteItem(item); }
    },
    dialog: setDialog,
    duplicate: (c) => void act.duplicateChecklist(c).then((copy) => { if (copy) toast({ title: "Checklist duplicated", description: copy.name }); }),
  };

  const listById = (id: string | undefined) => rows.flatMap((g) => g.groups).find((c) => c.id === id);
  const groupById = (id: string) => rows.find((g) => g.id === id);
  const onScreen = phone ? listById(screen ?? undefined) : undefined;
  const closeDialog = () => setDialog(null);
  const dialogList = dialog && "checklistId" in dialog ? listById(dialog.checklistId) : undefined;
  const drawerList = listById(drawer?.checklistId);

  return (
    <div className={cn("relative flex h-full min-h-0 flex-col", drawer && drawerList && "xl:pr-[420px]")} data-testid="page-project-checklists">
      {onScreen ? (
        <PhoneChecklist checklist={onScreen} group={groupById(onScreen.instanceId)!} shared={shared} onBack={() => setScreen(null)} />
      ) : (
        <>
          <PageToolbar
            search={<ToolbarSearchInput value={search} onChange={setSearch} placeholder={phone ? "Search..." : "Search checklists"} className="md:w-[210px]" testId="input-search" />}
            filter={(
              <ResponsivePanel open={filterOpen} onOpenChange={setFilterOpen} title="Filter" align="start" width={240} trigger={<ToolbarIconButton icon={Filter} label="Filter" count={filters || undefined} data-testid="button-filter" />}>
                <FilterList title="Status" value={status} onPick={setStatus} options={[{ id: "all", label: "Any status" }, ...CHECKLIST_STATUSES]} />
                <FilterList title="Assignee" value={person} onPick={setPerson} options={[{ id: "all", label: "Anyone" }, ...people.map((p) => ({ id: p.id, label: p.displayName }))]} />
              </ResponsivePanel>
            )}
            tabs={<ViewPills views={views} active={view} onChange={setView} />}
            right={(
              <DropdownMenu>
                <DropdownMenuTrigger asChild><ToolbarIconButton icon={Settings2} label="Options" active={hideDone} data-testid="button-options" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuCheckboxItem className={MENU_ITEM} checked={hideDone} onCheckedChange={setHideDone} data-testid="menu-toggle-hide-completed">Hide done checklists</DropdownMenuCheckboxItem>
                  <DropdownMenuSeparator />
                  {!phone && <DropdownMenuItem className={MENU_ITEM} onSelect={() => { setClosedGroups(new Set()); setOpenLists(new Set(allLists.map((c) => c.id))); }}>Expand all</DropdownMenuItem>}
                  <DropdownMenuItem className={MENU_ITEM} onSelect={() => (phone ? setClosedGroups(new Set(rows.map((g) => g.id))) : setOpenLists(new Set()))}>Collapse all</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            action={(
              <>
                <button type="button" onClick={() => setDialog({ kind: "group", fromTemplate: true })} aria-label="From template"
                  className={cn("inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 text-xs font-medium hover:bg-[hsl(var(--mdt-hover))]", INK)} data-testid="button-from-template">
                  <ListChecks className="h-3.5 w-3.5 md:hidden" /><span className="hidden md:inline">From template</span>
                </button>
                <ToolbarPrimaryButton icon={Plus} onClick={() => setDialog({ kind: "group", fromTemplate: false })} aria-label="Add group" data-testid="button-add-group">
                  {phone ? "Group" : "Add group"}
                </ToolbarPrimaryButton>
              </>
            )}
          />
          {stageId && (
            <div className={cn("flex h-9 shrink-0 items-center gap-2 border-b px-4 text-xs", ROW_LINE, BAND)} data-testid="stage-filter">
              <Layers className="h-3.5 w-3.5 text-muted-foreground" /><span className={SOFT}>Showing stage</span>
              <span className="min-w-0 truncate font-medium">{stages.find((s) => s.id === stageId)?.name ?? ""}</span>
              <button type="button" className="ml-auto inline-flex h-7 items-center gap-1 rounded px-2 hover:bg-black/5 dark:hover:bg-white/10" onClick={() => navigate(path)} data-testid="clear-stage-filter"><X className="h-3 w-3" />Clear</button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-24" data-testid="checklists-scroll">
            {isLoading ? <Loader2 className="mx-auto mt-16 h-5 w-5 animate-spin text-muted-foreground" />
              : isError ? <Nothing title="Checklists couldn't be loaded"><EmptyButton onClick={() => void refetch()}>Try again</EmptyButton></Nothing>
              : shown.length === 0 ? (rows.length === 0 ? (
                <Nothing title="No checklists yet">
                  <EmptyButton onClick={() => setDialog({ kind: "group", fromTemplate: true })} testId="empty-from-template">+ From template</EmptyButton>
                  <EmptyButton primary onClick={() => setDialog({ kind: "group", fromTemplate: false })} testId="empty-add-group">+ Add group</EmptyButton>
                </Nothing>
              ) : (
                <Nothing title={stageId && !narrowed ? "No checklists on this stage" : "No checklists match"}>
                  {narrowed && <EmptyButton onClick={() => { setView("all"); setSearch(""); setStatus("all"); setPerson("all"); setHideDone(false); }}>Clear filters</EmptyButton>}
                </Nothing>
              )) : shown.map((g) => (
                <GroupSection
                  key={g.id}
                  group={g}
                  shared={shared}
                  closed={closedGroups.has(g.id)}
                  onToggle={() => setClosedGroups((s) => flip(s, g.id))}
                  openLists={openLists}
                  onToggleList={(id) => (phone ? setScreen(id) : setOpenLists((s) => flip(s, id)))}
                  adding={addingTo === g.id}
                  onAdding={(on) => { setAddingTo(on ? g.id : null); if (on) setClosedGroups((s) => { const next = new Set(s); next.delete(g.id); return next; }); }}
                  onAdd={(name) => void addChecklist(g.id, name)}
                  canSort={!narrowed}
                />
              ))}
          </div>
        </>
      )}

      {drawer && drawerList && (
        <DrawerFor id={drawer.id} checklist={drawerList} shared={shared} userName={userName} onClose={() => setDrawer(null)} onOpenItem={(id) => setDrawer({ ...drawer, id })} />
      )}

      {dialog?.kind === "group" && <AddGroupDialog projectId={projectId} fromTemplate={dialog.fromTemplate} onClose={closeDialog} onCreated={(id) => { closeDialog(); setView("all"); setTimeout(() => document.querySelector(`[data-testid="group-${id}"]`)?.scrollIntoView({ block: "center" }), 100); }} />}
      {dialog?.kind === "activity" && groupById(dialog.groupId) && <ActivityDialog group={groupById(dialog.groupId)!} checklist={listById(dialog.checklistId)} onClose={closeDialog} />}
      {dialog?.kind === "signOff" && dialogList && <SignOffDialog checklist={dialogList} userName={userName} onClose={closeDialog} />}
      {dialog?.kind === "saveTemplate" && dialogList && <SaveTemplateDialog checklist={dialogList} onClose={closeDialog} />}
      {dialog?.kind === "updateTemplate" && dialogList && <UpdateTemplateDialog checklist={dialogList} sync={dialog.sync} onClose={closeDialog} />}
      <ConfirmDialog
        open={dialog?.kind === "deleteChecklist" || dialog?.kind === "deleteGroup" || dialog?.kind === "deleteItem"}
        onOpenChange={(o) => { if (!o) closeDialog(); }}
        title={dialog?.kind === "deleteGroup" ? `Delete "${groupById(dialog.groupId)?.name ?? ""}"?` : dialog?.kind === "deleteItem" ? `Delete "${dialog.item.description}"?` : `Delete "${dialogList?.name ?? ""}"?`}
        description={dialog?.kind === "deleteGroup" ? "Every checklist in this group goes with it. This can't be undone."
          : dialog?.kind === "deleteItem" ? "Its notes and photos go with it. This can't be undone." : "Its items, notes and photos go with it. This can't be undone."}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (dialog?.kind === "deleteGroup") { if (drawer?.groupId === dialog.groupId) setDrawer(null); void act.deleteGroup(dialog.groupId); }
          if (dialog?.kind === "deleteItem") { if (drawer?.id === dialog.item.id) setDrawer(null); void act.deleteItem(dialog.item); }
          if (dialog?.kind === "deleteChecklist" && dialogList) { if (drawer?.checklistId === dialogList.id) setDrawer(null); setScreen(null); void act.deleteChecklist(dialogList); }
          closeDialog();
        }}
      />
    </div>
  );
}

// ── Group ───────────────────────────────────────────────────────────────────
function GroupSection({ group, shared, closed, onToggle, openLists, onToggleList, adding, onAdding, onAdd, canSort }: {
  group: GroupRow;
  shared: Shared;
  closed: boolean;
  onToggle: () => void;
  openLists: Set<string>;
  onToggleList: (id: string) => void;
  adding: boolean;
  onAdding: (on: boolean) => void;
  onAdd: (name: string) => void;
  canSort: boolean;
}) {
  const { phone, stages } = shared;
  const [renaming, setRenaming] = useState(false);
  const menu = useAfterMenu();
  const [draft, setDraft] = useState(0);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const done = group.groups.reduce((n, c) => n + c.completedCount, 0);
  const total = group.groups.reduce((n, c) => n + c.totalCount, 0);
  const stage = stages.find((s) => s.id === group.scopeStageId);
  const hidden = group.visibility === "assignee_only";
  const count = <span className={cn("shrink-0 text-[11px] tabular-nums", SOFT)} data-testid={`group-count-${group.id}`}>{group.groups.length} checklist{group.groups.length === 1 ? "" : "s"}</span>;
  const lock = hidden && <Lock className={cn("h-3 w-3 shrink-0", FAINT)} aria-label="Visible to the assignee only" />;
  return (
    <section className="group/section [&:not(:first-child)]:mt-3" data-testid={`group-${group.id}`}>
      <div className={cn("group/row flex cursor-pointer items-center gap-x-2 border-y group-first/section:border-t-0", GROUP_BAND, phone ? "flex-wrap px-3 pb-2 pt-0.5" : "h-9 pl-4 pr-3")} onClick={onToggle} data-testid={`group-header-${group.id}`}>
        <button type="button" aria-expanded={!closed} aria-label={`${closed ? "Expand" : "Collapse"} ${group.name}`} className={cn("shrink-0", FAINT)} onClick={(e) => { e.stopPropagation(); onToggle(); }}>
          <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", !closed && "rotate-90")} />
        </button>
        <div className={cn("min-w-0 flex-1", !phone && "flex items-center gap-2.5")}>
          <EditableTitle value={group.name} onRename={(name) => void act.updateGroup(group.id, { name })} editing={renaming} onEditingChange={setRenaming}
            className={cn("font-semibold", INK, phone ? "block w-full break-words py-1 text-[14px] leading-5" : "truncate text-[13px]")} testId={`group-title-${group.id}`} />
          {!phone && count}
          {!phone && lock}
          {stage && !phone && <span className={cn("inline-flex min-w-0 items-center gap-1 text-[11px]", SOFT)}><Layers className="h-3 w-3 shrink-0" /><span className="truncate">{stage.name}</span></span>}
        </div>
        {phone && lock}
        {!phone && group.groups.length > 0 && <Progress done={done} total={total} testId={`group-progress-${group.id}`} />}
        {/* As wide as a checklist row's columns from Status to Pin, so Progress lines up with theirs. */}
        <span className={cn("flex shrink-0 justify-end", !phone && AFTER_PROGRESS)}>
          <button type="button" className={cn("shrink-0 whitespace-nowrap rounded-md px-1.5 text-[11.5px] font-medium hover:bg-black/5 dark:hover:bg-white/10", PLUM, phone ? "h-9" : "h-6")} onClick={(e) => { e.stopPropagation(); setDraft((n) => n + 1); onAdding(true); }} data-testid={`add-checklist-${group.id}`}>
            {phone ? "+ Checklist" : "+ Add checklist"}
          </button>
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" aria-label={`More for ${group.name}`} className={cn(ROW_ICON, phone && "h-9 w-8")} onClick={(e) => e.stopPropagation()} data-testid={`group-menu-${group.id}`}><MoreVertical className="h-3.5 w-3.5" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={menu.onCloseAutoFocus}>
            <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(() => setRenaming(true))}>Rename</DropdownMenuItem>
            <DropdownMenuItem className={MENU_ITEM} onSelect={() => shared.dialog({ kind: "activity", groupId: group.id })} data-testid={`group-activity-${group.id}`}>Activity log</DropdownMenuItem>
            <DropdownMenuItem className={MENU_ITEM} onSelect={() => void act.updateGroup(group.id, { visibility: hidden ? "everyone" : "assignee_only" })} data-testid={`toggle-visibility-${group.id}`}>
              {hidden ? "Show to everyone" : "Show to assignee only"}
            </DropdownMenuItem>
            {stages.length > 0 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className={MENU_ITEM}>{stage ? `Stage: ${stage.name}` : "Link to stage"}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                  {stage && <DropdownMenuItem className={MENU_ITEM} onSelect={() => void act.updateGroup(group.id, { scopeStageId: null })}>Unlink</DropdownMenuItem>}
                  {stages.map((s) => <DropdownMenuItem key={s.id} className={cn(MENU_ITEM, s.id === stage?.id && "font-medium")} onSelect={() => void act.updateGroup(group.id, { scopeStageId: s.id })}>{s.name}</DropdownMenuItem>)}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem className={cn(MENU_ITEM, DANGER)} onSelect={() => shared.dialog({ kind: "deleteGroup", groupId: group.id })}>Delete group</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {phone && <div className="flex w-full items-center gap-2.5 pl-[22px]">{group.groups.length > 0 && <Progress done={done} total={total} phone testId={`group-progress-${group.id}`} />}{count}</div>}
      </div>
      {!closed && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
          const ids = group.groups.map((c) => c.id);
          if (over && active.id !== over.id) void act.placeChecklists(group.id, arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
        }}>
          <SortableContext items={group.groups.map((c) => c.id)} strategy={verticalListSortingStrategy}>
            {group.groups.map((c) => <ChecklistSection key={c.id} checklist={c} shared={shared} open={openLists.has(c.id)} onToggle={() => onToggleList(c.id)} canSort={canSort} />)}
          </SortableContext>
        </DndContext>
      )}
      {adding && (
        <div className={cn("flex min-h-[42px] items-center border-b", ROW_LINE, phone ? "pl-[34px] pr-4" : "pl-[54px] pr-4")}>
          <InlineInput
            key={draft}
            initial=""
            placeholder="Checklist name"
            className={cn("font-medium", INK, phone ? "text-base" : "text-[13px]")}
            onSave={(name) => { onAdding(false); onAdd(name); }}
            onCancel={() => onAdding(false)}
            testId="input-new-checklist"
          />
        </div>
      )}
    </section>
  );
}

// ── Checklist ───────────────────────────────────────────────────────────────
function ChecklistSection({ checklist: c, shared, open, onToggle, canSort }: { checklist: ChecklistRow; shared: Shared; open: boolean; onToggle: () => void; canSort: boolean }) {
  const { phone, projectId } = shared;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: c.id, disabled: !canSort });
  const [renaming, setRenaming] = useState(false);
  const [addSignal, setAddSignal] = useState(0);
  const addItem = () => { if (!open) onToggle(); setAddSignal((n) => n + 1); };

  if (phone) {
    return (
      <div ref={setNodeRef} className={cn("border-b py-2.5 pl-[34px] pr-4", ROW_LINE)} data-testid={`checklist-${c.id}`}>
        <button type="button" className={cn("block w-full break-words text-left text-[14px] font-medium leading-5", INK)} onClick={onToggle} data-testid={`checklist-title-${c.id}`}>{c.name}</button>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <Progress done={c.completedCount} total={c.totalCount} phone testId={`count-${c.id}`} />
          <StatusPill status={c.status} onPick={(status) => void act.updateChecklist(c.id, { status })} testId={`status-${c.id}`} />
          <PriorityPill priority={c.priority} onPick={(priority) => void act.updateChecklist(c.id, { priority })} testId={`priority-${c.id}`} />
          <DueLabel c={c} />
          {c.signedOffAt && <SignedPill />}
          {c.assigneeName && <Initials name={c.assigneeName} className="ml-auto" />}
        </div>
      </div>
    );
  }

  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn(isDragging && "relative z-10 bg-[hsl(var(--sheet))] shadow-md")} data-testid={`checklist-${c.id}`}>
      <div className={cn("group/row group flex h-[42px] cursor-pointer items-center gap-2 border-b pl-3 pr-3", ROW_LINE, ROW_HOVER)} onClick={onToggle} data-testid={`checklist-row-${c.id}`}>
        <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move ${c.name}`} onClick={(e) => e.stopPropagation()}
          className={cn("flex h-6 w-3 shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing", FAINT, canSort ? ON_HOVER : "invisible")} data-testid={`drag-checklist-${c.id}`}><GripVertical className="h-3.5 w-3.5" /></button>
        <button type="button" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${c.name}`} className={cn("shrink-0", FAINT)} onClick={(e) => { e.stopPropagation(); onToggle(); }} data-testid={`toggle-${c.id}`}>
          <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")} />
        </button>
        <div className="flex min-w-0 flex-1 items-center">
          <EditableTitle value={c.name} onRename={(name) => void act.updateChecklist(c.id, { name })} editing={renaming} onEditingChange={setRenaming} className={cn("truncate text-[13px] font-medium", INK)} testId={`checklist-title-${c.id}`} />
        </div>
        <DueLabel c={c} />
        <span className="flex w-[62px] shrink-0 justify-center" onClick={(e) => e.stopPropagation()}>
          {c.signedOffAt ? <button type="button" onClick={() => shared.dialog({ kind: "signOff", checklistId: c.id })} title={`Signed off by ${c.signedOffByName}`} data-testid={`signed-${c.id}`}><SignedPill /></button>
            : c.status === "completed" && <button type="button" onClick={() => shared.exportPdf(c)} disabled={shared.exporting === c.id} className={cn("h-[18px] rounded px-1.5 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10", PLUM)} data-testid={`pdf-${c.id}`}>{shared.exporting === c.id ? "…" : "PDF"}</button>}
        </span>
        <Progress done={c.completedCount} total={c.totalCount} testId={`count-${c.id}`} />
        <span className="flex w-[92px] shrink-0 justify-center"><StatusPill status={c.status} onPick={(status) => void act.updateChecklist(c.id, { status })} testId={`status-${c.id}`} /></span>
        <span className="flex w-[58px] shrink-0 justify-center"><PriorityPill priority={c.priority} onPick={(priority) => void act.updateChecklist(c.id, { priority })} testId={`priority-${c.id}`} /></span>
        <AssigneeCell c={c} people={shared.people} />
        <span className={cn("flex w-6 shrink-0 justify-center", ON_HOVER)}><PinRowButton projectId={projectId} itemType="checklist" itemId={c.id} itemName={c.name} alwaysVisible /></span>
        <ChecklistMenu c={c} shared={shared} onAddItem={addItem} onRename={() => setRenaming(true)} />
      </div>
      {open && <Items checklist={c} shared={shared} addSignal={addSignal} addRow />}
    </div>
  );
}

/** Status 92 + Priority 58 + Assignee 28 + Pin 24, and the three 8px gaps between them. */
const AFTER_PROGRESS = "w-[226px]";

function DueLabel({ c }: { c: ChecklistRow }) {
  if (!c.dueDate) return null;
  const late = isPastDue(c.dueDate, c.status === "completed");
  return <span className={cn("inline-flex shrink-0 items-center gap-1 text-[11.5px] tabular-nums", late ? DANGER : SOFT)} data-testid={`due-${c.id}`}><CalendarDays className="h-3 w-3" />{auDate(c.dueDate)}</span>;
}

function AssigneeCell({ c, people }: { c: ChecklistRow; people: Person[] }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="flex w-7 shrink-0 justify-center" onClick={(e) => e.stopPropagation()}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={c.assigneeName ? `Assigned to ${c.assigneeName}` : "Assign"} className={cn(!c.assigneeName && cn("h-[22px] w-[22px] rounded-full border border-dashed border-[#C8C2B8] text-[11px] leading-none dark:border-[#6B655E]", FAINT, ON_HOVER))} data-testid={`assign-checklist-${c.id}`}>
            {c.assigneeName ? <Initials name={c.assigneeName} /> : "+"}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-56 p-1">
          <PersonList people={people} value={c.assigneeId} onPick={(p) => { setOpen(false); void act.updateChecklist(c.id, { assigneeId: p?.id ?? null, assigneeName: p?.displayName ?? null }); }} />
        </PopoverContent>
      </Popover>
    </span>
  );
}

function ChecklistMenu({ c, shared, onAddItem, onRename }: { c: ChecklistRow; shared: Shared; onAddItem?: () => void; onRename?: () => void }) {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<"due" | "assign" | null>(null);
  const [linking, setLinking] = useState(false);
  const menu = useAfterMenu();
  const template = useQuery<TemplateSync>({ queryKey: templateSyncKey(c.id), enabled: open, staleTime: 0 });
  // Last time's answer can be wrong by now (items added, template updated): wait for this one.
  const sync = template.isFetching ? undefined : template.data;
  const { phone } = shared;
  return (
    <span className="relative flex shrink-0" onClick={(e) => e.stopPropagation()}>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild><button type="button" aria-label={`More for ${c.name}`} className={cn(ROW_ICON, phone && "h-10 w-10")} data-testid={`checklist-menu-${c.id}`}><MoreVertical className="h-3.5 w-3.5" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-[300px]" onCloseAutoFocus={menu.onCloseAutoFocus}>
          {onAddItem && <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(onAddItem)}>Add item</DropdownMenuItem>}
          {onRename && <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(onRename)}>Rename</DropdownMenuItem>}
          <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(() => setPanel("due"))}>{c.dueDate ? `Due ${auDate(c.dueDate)}` : "Set due date"}</DropdownMenuItem>
          {phone && <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(() => setPanel("assign"))}>{c.assigneeName ? `Assigned to ${c.assigneeName}` : "Assign"}</DropdownMenuItem>}
          <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(() => setLinking(true))}>{c.linkedTaskId || c.linkedScheduleItemId ? "Change link" : "Link to schedule or task"}</DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => shared.duplicate(c)} data-testid="menu-duplicate">Duplicate checklist</DropdownMenuItem>
          <DropdownMenuSeparator />
          {sync?.templateName && (
            <DropdownMenuItem className={cn(MENU_ITEM, "justify-between gap-3")} onSelect={() => shared.dialog({ kind: "updateTemplate", checklistId: c.id, sync })} data-testid="menu-update-template">
              <span className="truncate">Update template ("{sync.templateName}")</span>
              {sync.newItems.length > 0 && <span className={cn("shrink-0 rounded-full bg-[#F2EDF7] px-1.5 text-[10.5px] font-medium dark:bg-white/10", PLUM)}>+{sync.newItems.length} new item{sync.newItems.length === 1 ? "" : "s"}</span>}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => shared.dialog({ kind: "saveTemplate", checklistId: c.id })} data-testid="menu-save-template">Save as new template...</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => shared.exportPdf(c)} data-testid="menu-export-pdf">Export PDF</DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => shared.dialog({ kind: "signOff", checklistId: c.id })} data-testid="menu-sign-off">{c.signedOffAt ? "View sign-off" : "Sign off checklist"}</DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => shared.dialog({ kind: "activity", groupId: c.instanceId, checklistId: c.id })}>Activity log</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className={cn(MENU_ITEM, DANGER)} onSelect={() => shared.dialog({ kind: "deleteChecklist", checklistId: c.id })} data-testid="menu-delete-checklist">Delete checklist</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Popover open={!!panel} onOpenChange={(o) => { if (!o) setPanel(null); }}>
        <PopoverTrigger asChild><span className="pointer-events-none absolute bottom-0 right-0 h-0 w-0" aria-hidden /></PopoverTrigger>
        <PopoverContent align="end" className={panel === "assign" ? "w-56 p-1" : "w-auto p-0"}>
          {panel !== "assign" ? (
            <>
              <Calendar mode="single" selected={c.dueDate ? new Date(c.dueDate) : undefined} defaultMonth={c.dueDate ? new Date(c.dueDate) : undefined}
                onSelect={(d) => { setPanel(null); if (d) void act.updateChecklist(c.id, { dueDate: noonOf(dayKey(d)) }); }} initialFocus />
              {c.dueDate && <button type="button" className="w-full border-t py-2 text-center text-xs text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]" onClick={() => { setPanel(null); void act.updateChecklist(c.id, { dueDate: null }); }}>Clear date</button>}
            </>
          ) : <PersonList people={shared.people} value={c.assigneeId} onPick={(p) => { setPanel(null); void act.updateChecklist(c.id, { assigneeId: p?.id ?? null, assigneeName: p?.displayName ?? null }); }} />}
        </PopoverContent>
      </Popover>
      <LinkPicker projectId={shared.projectId} taskId={linking ? c.linkedTaskId : null} scheduleItemId={linking ? c.linkedScheduleItemId : null} open={linking} onOpenChange={setLinking} onPick={(l) => void act.updateChecklist(c.id, { ...l })} testId={`link-${c.id}`}>
        <span className="pointer-events-none absolute bottom-0 right-0 h-0 w-0" aria-hidden />
      </LinkPicker>
    </span>
  );
}

// ── Items ───────────────────────────────────────────────────────────────────
function useItemsOf(c: ChecklistRow) {
  const query = useGroupItems(c.instanceId);
  const items = useMemo(() => (query.data ?? []).filter((i) => i.groupId === c.id), [query.data, c.id]);
  return { ...query, items };
}

function Items({ checklist: c, shared, addSignal, addRow }: { checklist: ChecklistRow; shared: Shared; addSignal?: number; addRow: boolean }) {
  const { items, isLoading, isError, refetch } = useItemsOf(c);
  const { phone } = shared;
  if (isLoading) return <div className={cn("flex h-[37px] items-center border-b pl-[54px]", ROW_LINE)}><Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" /></div>;
  if (isError) return <button type="button" className={cn("h-[37px] w-full border-b pl-[54px] text-left text-xs", ROW_LINE, DANGER)} onClick={() => void refetch()}>These items couldn't be loaded. Try again</button>;
  return (
    <ChecklistItemList
      items={items}
      name={c.name}
      phone={phone}
      onToggle={(i) => void act.updateItem(i, { status: isItemDone(i) ? "pending" : "completed" })}
      onRename={(i, description) => void act.updateItem(i, { description })}
      onAdd={(n) => void act.addItem(c, n)}
      onDelete={shared.deleteItem}
      onPlace={(placed) => void act.placeItems(c, placed)}
      onOpen={shared.openItem}
      selectedId={shared.openItemId}
      badges={(i) => <Badges item={i} phone={phone} onOpen={() => shared.openItem(i)} />}
      below={(i) => <Answer item={i} />}
      grip={phone ? "none" : "hover"}
      addRow={addRow}
      addSignal={addSignal}
    />
  );
}

/** Only what's filled in. */
function Badges({ item, phone, onOpen }: { item: ItemRow; phone: boolean; onOpen: () => void }) {
  const notes = personNotes(item.notes).length;
  const files = attachmentsOf(item.attachmentIds).length;
  const result = itemResult(item);
  const late = isPastDue(item.dueDate, isItemDone(item));
  if (!item.dueDate && !notes && !files && !result && !item.assigneeName && !item.isRequired) return null;
  const count = cn("inline-flex h-5 items-center gap-1 rounded px-1 text-[11px] tabular-nums hover:bg-black/5 dark:hover:bg-white/10", SOFT);
  return (
    <span className={cn("flex shrink-0 items-center gap-1.5", phone && "mt-1.5 flex-wrap")} data-testid={`badges-${item.id}`}>
      {item.isRequired && !isItemDone(item) && <span className="text-[11px] text-[#B26A1F] dark:text-[#E5B071]">Required</span>}
      {item.dueDate && <span className={cn("text-[11px] tabular-nums", late ? DANGER : SOFT)}>{auDate(item.dueDate)}</span>}
      {notes > 0 && <button type="button" className={count} onClick={onOpen} aria-label={`${notes} note${notes === 1 ? "" : "s"}`} data-testid={`notes-${item.id}`}><MessageSquare className="h-3 w-3" />{notes}</button>}
      {files > 0 && <button type="button" className={count} onClick={onOpen} aria-label={`${files} attachment${files === 1 ? "" : "s"}`} data-testid={`files-${item.id}`}><Paperclip className="h-3 w-3" />{files}</button>}
      {result && <ResultPill result={result} />}
      {item.assigneeName && <Initials name={item.assigneeName} className="h-5 w-5 text-[9px]" />}
    </span>
  );
}

/** The answer an item asks for. Answering ticks it; clearing the answer reopens it. */
function Answer({ item }: { item: ItemRow }) {
  const saved = item.textResponse ?? "";
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const options = Array.isArray(item.responseOptions) ? (item.responseOptions as string[]) : [];
  const picked = Array.isArray(item.selectedResponses) ? (item.selectedResponses as string[]) : [];
  const box = "mt-1.5 rounded-md border border-[#E5E2DC] dark:border-[hsl(var(--sheet-border))]";
  if (item.responseType === "text") {
    return (
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type an answer" aria-label={`Answer to ${item.description}`}
        onBlur={() => { const t = text.trim(); if (t !== saved) void act.updateItem(item, { textResponse: t || null, status: t ? "completed" : "pending" }); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        className={cn(box, "block h-7 w-full max-w-md bg-transparent px-2 text-[12px] outline-none focus:border-[#87749A] max-md:h-10 max-md:text-base", INK)} data-testid={`answer-${item.id}`} />
    );
  }
  if ((item.responseType !== "single_choice" && item.responseType !== "multiple_choice") || options.length === 0) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = picked.includes(o);
        return (
          <button key={o} type="button" aria-pressed={on} className={cn(box, "mt-0 h-6 px-2 text-[11.5px] max-md:h-9", on ? "border-[#87749A] bg-[#F2EDF7] dark:border-[#87749A] dark:bg-white/10" : SOFT)}
            onClick={() => {
              const next = item.responseType === "single_choice" ? (on ? [] : [o]) : on ? picked.filter((p) => p !== o) : [...picked, o];
              void act.updateItem(item, { selectedResponses: next, status: next.length > 0 ? "completed" : "pending" });
            }}>{o}</button>
        );
      })}
    </span>
  );
}

function DrawerFor({ id, checklist, shared, userName, onClose, onOpenItem }: { id: string; checklist: ChecklistRow; shared: Shared; userName: string; onClose: () => void; onOpenItem: (id: string) => void }) {
  const { items } = useItemsOf(checklist);
  const item = items.find((i) => i.id === id);
  if (!item) return null;
  return (
    <ItemDrawer item={item} items={items} checklist={checklist} projectId={shared.projectId} people={shared.people} userName={userName} phone={shared.phone}
      onClose={onClose} onOpenItem={onOpenItem} onExport={() => shared.exportPdf(checklist)} exporting={shared.exporting === checklist.id}
      onSignOff={() => shared.dialog({ kind: "signOff", checklistId: checklist.id })} />
  );
}

// ── Phone: one checklist, one screen ────────────────────────────────────────
function PhoneChecklist({ checklist: c, group, shared, onBack }: { checklist: ChecklistRow; group: GroupRow; shared: Shared; onBack: () => void }) {
  const [text, setText] = useState("");
  const add = () => {
    if (!text.trim()) return;
    void act.addItem(c, { id: crypto.randomUUID(), description: text.trim(), parentItemId: null, afterItemId: null });
    setText("");
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="phone-checklist">
      <div className={cn("shrink-0 border-b px-2 pb-2.5 pt-1", BAND, ROW_LINE)}>
        <div className="flex items-center">
          <button type="button" className={cn(ROW_ICON, "h-10 w-10")} onClick={onBack} aria-label="Back to checklists" data-testid="phone-back"><ArrowLeft className="h-4 w-4" /></button>
          <span className={cn("min-w-0 flex-1 truncate text-[12px]", SOFT)}>{group.name}</span>
          <ChecklistMenu c={c} shared={shared} />
        </div>
        <div className="px-2">
          <EditableTitle value={c.name} onRename={(name) => void act.updateChecklist(c.id, { name })} className={cn("block w-full break-words text-[17px] font-semibold leading-6", INK)} testId="phone-title" />
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <Progress done={c.completedCount} total={c.totalCount} phone testId={`count-${c.id}`} />
            <StatusPill status={c.status} onPick={(status) => void act.updateChecklist(c.id, { status })} testId={`status-${c.id}`} />
            <PriorityPill priority={c.priority} onPick={(priority) => void act.updateChecklist(c.id, { priority })} testId={`priority-${c.id}`} />
            <DueLabel c={c} />
            {c.signedOffAt && <button type="button" onClick={() => shared.dialog({ kind: "signOff", checklistId: c.id })}><SignedPill /></button>}
            {c.assigneeName && <Initials name={c.assigneeName} />}
            <button type="button" className={cn("ml-auto h-7 rounded px-2 text-[12px] font-medium", PLUM)} onClick={() => shared.exportPdf(c)} disabled={shared.exporting === c.id}>{shared.exporting === c.id ? "Preparing…" : "PDF"}</button>
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"><Items checklist={c} shared={shared} addRow={false} /></div>
      <form className={cn("flex shrink-0 gap-2 border-t bg-[hsl(var(--sheet))] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]", ROW_LINE)} onSubmit={(e) => { e.preventDefault(); add(); }} data-testid="phone-add-bar">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="+ Add item to checklist..." aria-label="Add item to checklist" enterKeyHint="next"
          className="h-11 min-w-0 flex-1 rounded-lg border border-[#E5E2DC] bg-transparent px-3 text-base outline-none focus:border-[#87749A] placeholder:text-[#8C8680] dark:border-[hsl(var(--sheet-border))]" data-testid="phone-add-input" />
        <button type="submit" disabled={!text.trim()} className="h-11 shrink-0 rounded-lg bg-primary px-4 text-[14px] font-medium text-primary-foreground disabled:opacity-40" data-testid="phone-add-button">Add</button>
      </form>
    </div>
  );
}

// ── Small things ────────────────────────────────────────────────────────────
function FilterList({ title, value, onPick, options }: { title: string; value: string; onPick: (v: string) => void; options: { id: string; label: string }[] }) {
  return (
    <div className="px-2 py-1.5" role="radiogroup" aria-label={title}>
      <p className={cn("pb-1 text-[11px] font-medium", FAINT)}>{title}</p>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onPick(o.id)}
          className={cn("flex h-7 w-full items-center rounded px-2 text-left text-xs hover:bg-[hsl(var(--mdt-hover))] max-md:h-10 max-md:text-sm", value === o.id && "bg-[hsl(var(--mdt-selected))] font-medium")} data-testid={`filter-${title.toLowerCase()}-${o.id}`}>
          <span className="truncate">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

const Nothing = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="flex flex-col items-center px-6 pt-20 text-center" data-testid="checklists-empty">
    <ListChecks className={cn("mb-3 h-7 w-7", FAINT)} strokeWidth={1.5} />
    <p className={cn("text-sm font-medium", INK)}>{title}</p>
    <div className="mt-3 flex gap-2">{children}</div>
  </div>
);

const EmptyButton = ({ primary, onClick, children, testId }: { primary?: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) => (
  <button type="button" onClick={onClick} className={cn("h-7 rounded-md px-3 text-xs font-medium max-md:h-10", primary ? "bg-primary text-primary-foreground hover:bg-primary/90" : "border border-border hover:bg-[hsl(var(--mdt-hover))]")} data-testid={testId}>{children}</button>
);
