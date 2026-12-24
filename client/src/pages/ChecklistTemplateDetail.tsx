/**
 * A checklist template: its checklists on the left, the open one's items on the
 * right. A phone shows one at a time: the checklists, then one checklist.
 */
import { useMemo, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowLeft, ChevronRight, Download, GripVertical, Loader2, MoreVertical, Plus } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { MoradaPageHeader, ToolbarButton } from "@/components/morada-data-table";
import { PageToolbar, ToolbarPrimaryButton } from "@/components/layout/PageToolbar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ChecklistTemplateFormDialog } from "@/components/checklist/ChecklistTemplateFormDialog";
import { ChecklistItemList } from "@/components/checklists/ChecklistItemList";
import { BAND, DANGER, EditableTitle, FAINT, InlineInput, INK, MENU_ITEM, ON_HOVER, PLUM, ROW_HOVER, ROW_ICON, ROW_LINE, ROW_PICKED, SOFT, useAfterMenu } from "@/components/checklists/checklistBits";
import { ItemFormDialog, MoveToGroupDialog } from "@/components/checklists/TemplateItemDialogs";
import { saved } from "@/components/checklists/checklistData";
import { templateActions, useTemplateItems, useTemplateLists } from "@/components/checklists/templateData";
import type { ChecklistTemplate, ChecklistTemplateGroup, ChecklistTemplateItem, UserRole } from "@shared/schema";
import { buildItemTree } from "@shared/checklists";
import { auDate } from "@shared/auDate";
import { cn } from "@/lib/utils";

const ANSWERS: Record<string, string> = { text: "Text answer", single_choice: "Single choice", multiple_choice: "Multiple choice" };
const csv = (v: string) => `"${v.replace(/"/g, '""')}"`;

export default function ChecklistTemplateDetail() {
  const [, params] = useRoute("/checklist-templates/:id");
  const templateId = params?.id ?? "";
  const [, navigate] = useLocation();
  const phone = useIsMobile();
  const { toast } = useToast();
  const act = useMemo(() => templateActions(templateId), [templateId]);

  const { data: template, isLoading } = useQuery<ChecklistTemplate>({ queryKey: ["/api/checklist-templates", templateId], enabled: !!templateId });
  const { data: lists } = useTemplateLists(templateId);
  const { data: allItems, isLoading: itemsLoading } = useTemplateItems(templateId, lists);
  const { data: roles = [] } = useQuery<UserRole[]>({ queryKey: ["/api/roles"] });

  const [picked, setPicked] = useState<string | null>(null);
  const menu = useAfterMenu();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [addSignal, setAddSignal] = useState(0);
  const [editingItem, setEditingItem] = useState<ChecklistTemplateItem | null>(null);
  const [moving, setMoving] = useState<ChecklistTemplateGroup | null>(null);
  const [editingTemplate, setEditingTemplate] = useState(false);
  const [deleting, setDeleting] = useState<"template" | ChecklistTemplateGroup | null>(null);
  const [savingNow, setSavingNow] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  // A desktop always has one open; a phone only the one that was tapped.
  const open = lists?.find((l) => l.id === picked) ?? (phone ? undefined : lists?.[0]);
  const items = useMemo(() => (allItems ?? []).filter((i) => i.groupId === open?.id), [allItems, open?.id]);
  const countOf = (id: string) => (allItems ?? []).filter((i) => i.groupId === id && !i.parentItemId).length;

  const deleteTemplate = useMutation({
    mutationFn: () => apiRequest(`/api/checklist-templates/${templateId}`, "DELETE"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/checklist-templates"] });
      toast({ title: "Template deleted" });
      navigate("/checklist-templates");
    },
    onError: (e: Error) => toast({ title: "Couldn't delete the template", description: e.message, variant: "destructive" }),
  });

  if (isLoading) return <Loader2 className="mx-auto mt-16 h-5 w-5 animate-spin text-muted-foreground" />;
  if (!template) {
    return (
      <div className="pt-20 text-center text-sm">
        <p className="text-muted-foreground">Template not found</p>
        <button type="button" className={cn("mt-2 font-medium", PLUM)} onClick={() => navigate("/checklist-templates")}>Back to templates</button>
      </div>
    );
  }

  /** The columns the Templates page exports and imports. */
  const exportCsv = (only?: ChecklistTemplateGroup) => {
    const rows = (only ? [only] : lists ?? []).flatMap((l) => buildItemTree((allItems ?? []).filter((i) => i.groupId === l.id))
      .flatMap((n) => [n, ...n.children]).map((i) => [template.name, l.name, i.description, template.type, template.description ?? ""].map(csv).join(",")));
    const url = URL.createObjectURL(new Blob([["Checklist Group,Checklist,Checklist Item,Type,Description", ...rows].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(only ?? template).name.replace(/[^\w\- ]+/g, "").trim() || "Template"}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const addList = async (name: string) => {
    setAdding(false);
    const made = await act.addList(name);
    if (made) setPicked(made.id);
  };

  // Every change is saved as it's made; this waits for the last of them.
  const finish = async () => {
    setSavingNow(true);
    await saved();
    await act.refresh();
    setSavingNow(false);
    toast({ title: "Template saved" });
    setPicked(null);
  };

  const templateMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" className={cn(ROW_ICON, phone && "h-9 w-9")} aria-label="Template options" data-testid="button-template-menu"><MoreVertical className="h-4 w-4" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => setEditingTemplate(true)} data-testid="button-edit-template">Edit details</DropdownMenuItem>
        {phone && <DropdownMenuItem className={MENU_ITEM} onSelect={() => exportCsv()}>Export</DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem className={cn(MENU_ITEM, DANGER)} onSelect={() => setDeleting("template")} data-testid="button-delete-template">Delete template</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const listMenu = (l: ChecklistTemplateGroup, always: boolean) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`More for ${l.name}`} onClick={(e) => e.stopPropagation()} className={cn(ROW_ICON, phone && "h-9 w-9", !always && ON_HOVER)} data-testid={`button-menu-group-${l.id}`}><MoreVertical className="h-3.5 w-3.5" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={menu.onCloseAutoFocus}>
        <DropdownMenuItem className={MENU_ITEM} onSelect={menu.after(() => setRenaming(l.id))} data-testid={`button-edit-group-${l.id}`}>Rename</DropdownMenuItem>
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => setMoving(l)} data-testid={`button-move-group-${l.id}`}>Move to another template</DropdownMenuItem>
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => exportCsv(l)}>Export</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={cn(MENU_ITEM, DANGER)} onSelect={() => setDeleting(l)} data-testid={`button-delete-group-${l.id}`}>Delete checklist</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const listOfLists = (
    <>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        const ids = (lists ?? []).map((l) => l.id);
        if (over && active.id !== over.id) void act.placeLists(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
      }}>
        <SortableContext items={(lists ?? []).map((l) => l.id)} strategy={verticalListSortingStrategy}>
          {(lists ?? []).map((l) => (
            <ListRow key={l.id} list={l} phone={phone} count={countOf(l.id)} picked={!phone && open?.id === l.id} onPick={() => setPicked(l.id)}
              renaming={renaming === l.id} onRenamed={(name) => { setRenaming(null); if (name && name !== l.name) void act.renameList(l.id, name); }} menu={listMenu(l, phone)} />
          ))}
        </SortableContext>
      </DndContext>
      {adding ? (
        <div className={cn("flex min-h-10 items-center border-b pl-8 pr-4", ROW_LINE, ROW_PICKED)}>
          <InlineInput initial="" placeholder="Checklist name" className={cn("text-[12.5px] max-md:text-base", INK)} onSave={(name) => void addList(name)} onCancel={() => setAdding(false)} testId="input-group-name" />
        </div>
      ) : (
        <button type="button" className={cn("flex h-10 w-full items-center gap-2 border-b px-3 text-left text-[12.5px] max-md:h-12", ROW_LINE, ROW_HOVER, FAINT)} onClick={() => setAdding(true)} data-testid="button-add-group"><Plus className="h-3.5 w-3.5" />Add checklist</button>
      )}
    </>
  );

  const roleName = (id: string | null) => roles.find((r) => r.id === id)?.name;
  const itemList = open && (itemsLoading ? <Loader2 className="mx-auto mt-10 h-4 w-4 animate-spin text-muted-foreground" /> : (
    <ChecklistItemList
      key={open.id}
      items={items}
      name={open.name}
      phone={phone}
      wide
      grip={phone ? "always" : "hover"}
      onRename={(i, text) => void act.renameItem(i.id, text)}
      onAdd={(n) => void act.addItem(open.id, n)}
      onDelete={(i) => void act.deleteItem(i)}
      onPlace={(placed) => void act.placeItems(open.id, placed)}
      onOpen={setEditingItem}
      openLabel="Options"
      addSignal={addSignal}
      addRow={!phone || items.length === 0}
      badges={(i) => {
        const role = roleName(i.assignedRoleId);
        const answer = ANSWERS[i.responseType ?? ""];
        return role || answer ? <span className={cn("flex shrink-0 gap-2 text-[11px] leading-[18px]", SOFT)}>{answer && <span>{answer}</span>}{role && <span>{role}</span>}</span> : null;
      }}
      below={(i) => (i.tooltip ? <p className={cn("mt-0.5 whitespace-pre-wrap text-[11.5px]", FAINT)}>{i.tooltip}</p> : null)}
    />
  ));

  const visibility = template.defaultVisibility === "assignee_only" ? "Assignee only" : "Everyone";

  return (
    <div className="mdt-scope flex h-full min-h-0 flex-col bg-card" data-testid="page-checklist-template">
      <MoradaPageHeader crumbs={[{ label: "Templates", href: "/templates" }, { label: "Checklists", href: "/checklist-templates" }]} title={template.name} />
      {phone ? (
        <>
          <div className={cn("shrink-0 border-b px-2 pb-2.5", BAND, ROW_LINE)}>
            <div className="flex h-11 items-center gap-1">
              <button type="button" className="flex h-10 min-w-0 flex-1 items-center gap-2 px-1 text-left" onClick={() => (open ? setPicked(null) : navigate("/checklist-templates"))} data-testid="button-back">
                <ArrowLeft className="h-4 w-4 shrink-0" /><span className={cn("truncate text-[12.5px]", SOFT)}>{open ? template.name : "Checklist templates"}</span>
              </button>
              <span className={cn("shrink-0 rounded-full bg-[#F2EDF7] px-2 py-0.5 text-[11px] font-medium dark:bg-white/10", PLUM)}>Template</span>
              {open ? listMenu(open, true) : templateMenu}
            </div>
            <div className="px-1">
              {open ? <EditableTitle key={open.id} value={open.name} onRename={(name) => void act.renameList(open.id, name)} editing={renaming === open.id} onEditingChange={(on) => setRenaming(on ? open.id : null)} className={cn("block w-full break-words text-[17px] font-semibold leading-6", INK)} testId="template-list-title" />
                : <h1 className={cn("break-words text-[17px] font-semibold leading-6", INK)}>{template.name}</h1>}
              <p className={cn("mt-1 text-[12px]", FAINT)}>
                {open ? `${countOf(open.id)} items` : `${lists?.length ?? 0} checklists`}{template.updatedAt && ` · Updated ${auDate(open?.updatedAt ?? template.updatedAt)}`} · {visibility}
              </p>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-6">
            {open && (
              <div className={cn("flex h-11 items-center justify-between border-b pl-4 pr-2", ROW_LINE)}>
                <span className={cn("text-[11px] font-semibold uppercase tracking-[0.06em]", FAINT)}>Items ({countOf(open.id)})</span>
                <button type="button" className={cn("h-9 rounded-md px-2 text-[13px] font-medium", PLUM)} onClick={() => setAddSignal((n) => n + 1)} data-testid="button-add-item">+ Add item</button>
              </div>
            )}
            {open ? itemList : listOfLists}
          </div>
          {open && (
            <div className={cn("flex shrink-0 gap-2 border-t bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]", ROW_LINE)}>
              <button type="button" className={cn("h-11 flex-1 rounded-lg border border-border text-[14px] font-medium", INK)} onClick={() => exportCsv(open)} data-testid="button-export-template">Export</button>
              <button type="button" className="h-11 flex-1 rounded-lg bg-primary text-[14px] font-medium text-primary-foreground disabled:opacity-60" disabled={savingNow} onClick={() => void finish()} data-testid="button-save-template">{savingNow ? "Saving…" : "Save template"}</button>
            </div>
          )}
        </>
      ) : (
        <>
          <PageToolbar
            search={<span className={cn("whitespace-nowrap text-xs", FAINT)}>{template.type} · {visibility}{template.updatedAt && ` · Updated ${auDate(template.updatedAt)}`}</span>}
            right={templateMenu}
            action={<><ToolbarButton icon={Download} label="Export" onClick={() => exportCsv()} /><ToolbarPrimaryButton icon={Plus} onClick={() => setAdding(true)}>Add checklist</ToolbarPrimaryButton></>}
          />
          <div className="flex min-h-0 flex-1">
            <div className={cn("w-[34%] min-w-[240px] max-w-[420px] shrink-0 overflow-y-auto border-r", ROW_LINE)}>{listOfLists}</div>
            <div className="min-w-0 flex-1 overflow-y-auto pb-20">
              {open ? (
                <>
                  <div className={cn("sticky top-0 z-10 flex h-9 items-center gap-2 border-b px-4", BAND, ROW_LINE)}>
                    <EditableTitle key={open.id} value={open.name} onRename={(name) => void act.renameList(open.id, name)} className={cn("truncate text-[12px] font-semibold", INK)} testId="template-list-title" />
                    <span className={cn("shrink-0 text-[11px]", FAINT)}>{countOf(open.id)} items</span>
                  </div>
                  {itemList}
                </>
              ) : lists && <p className={cn("pt-20 text-center text-sm", SOFT)} data-testid="template-empty">No checklists yet. Add one to start listing items.</p>}
            </div>
          </div>
        </>
      )}

      <ItemFormDialog open={!!editingItem} onOpenChange={(o) => { if (!o) setEditingItem(null); }} item={editingItem} groupId={editingItem?.groupId ?? ""} templateId={templateId} />
      <MoveToGroupDialog open={!!moving} onOpenChange={(o) => { if (!o) setMoving(null); }} sourceGroup={moving} currentTemplateId={templateId} />
      <ChecklistTemplateFormDialog open={editingTemplate} onOpenChange={setEditingTemplate} template={template} onTemplateUpdated={() => void queryClient.invalidateQueries({ queryKey: ["/api/checklist-templates", templateId] })} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => { if (!o) setDeleting(null); }}
        title={`Delete "${deleting === "template" ? template.name : deleting?.name ?? ""}"?`}
        description={deleting === "template" ? "Its checklists and items go with it. Projects already using it keep theirs." : "Its items go with it. Projects already using it keep theirs."}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deleting === "template") deleteTemplate.mutate();
          else if (deleting) { if (phone) setPicked(null); void act.deleteList(deleting.id); }
          setDeleting(null);
        }}
      />
    </div>
  );
}

function ListRow({ list, phone, count, picked, onPick, renaming, onRenamed, menu }: {
  list: ChecklistTemplateGroup;
  phone: boolean;
  count: number;
  picked: boolean;
  onPick: () => void;
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  menu: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: list.id });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} onClick={onPick}
      className={cn("group/row flex cursor-pointer items-center gap-2 border-b pl-2 pr-2", ROW_LINE, picked ? ROW_PICKED : ROW_HOVER, phone ? "min-h-[52px] py-2" : "min-h-10 py-1", isDragging && "relative z-10 bg-card shadow-md")}
      data-testid={`group-item-${list.id}`}>
      <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move ${list.name}`} onClick={(e) => e.stopPropagation()} className={cn("flex h-8 w-5 shrink-0 cursor-grab touch-none items-center justify-center", FAINT, !phone && ON_HOVER)}><GripVertical className="h-3.5 w-3.5" /></button>
      {renaming ? <InlineInput initial={list.name} className={cn("text-[12.5px] font-medium max-md:text-base", INK)} onSave={onRenamed} onCancel={() => onRenamed(null)} testId={`input-group-${list.id}`} />
        : <button type="button" className={cn("min-w-0 flex-1 break-words text-left font-medium", INK, phone ? "text-[14px]" : "text-[12.5px]")}>{list.name}</button>}
      <span className={cn("shrink-0 text-[11.5px] tabular-nums", FAINT)}>{count}</span>
      {menu}
      {phone && <ChevronRight className={cn("h-4 w-4 shrink-0", FAINT)} />}
    </div>
  );
}
