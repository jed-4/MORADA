/**
 * One checklist item in full, beside the list: result, person, due date, link,
 * sub-items, photos and notes, with the checklist's PDF and sign-off below.
 * It isn't modal: the list stays usable behind it. A phone gets a whole screen.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronsRight, FileText, Link2, Loader2, Plus, Send, X } from "lucide-react";
import { DatePicker } from "@/components/DatePicker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useUpload } from "@/hooks/use-upload";
import { useToast } from "@/hooks/use-toast";
import { attachmentsOf, auStamp, buildItemTree, isItemDone, isPastDue, itemResult, MAX_ATTACHMENT_BYTES, parseNotes, RESULT_LABEL, type ItemResult } from "@shared/checklists";
import { dayKey } from "@shared/auDate";
import { cn } from "@/lib/utils";
import { BAND, DANGER, EditableTitle, FAINT, Initials, InlineInput, INK, ItemTick, PersonList, PLUM, ROW_ICON, ROW_LINE, SOFT, type Person } from "./checklistBits";
import { checklistActions, type ChecklistRow, type ItemRow } from "./checklistData";

const LABEL = cn("text-[10.5px] font-semibold uppercase tracking-[0.06em]", FAINT);
const LINE = "border-[#E5E2DC] dark:border-[hsl(var(--sheet-border))]";

export function ItemDrawer({ item, items, checklist, projectId, people, userName, phone, onClose, onOpenItem, onExport, exporting, onSignOff }: {
  item: ItemRow;
  /** Every item of this checklist. */
  items: ItemRow[];
  checklist: ChecklistRow;
  projectId: string;
  people: Person[];
  userName: string;
  phone: boolean;
  onClose: () => void;
  onOpenItem: (id: string) => void;
  onExport: () => void;
  exporting: boolean;
  onSignOff: () => void;
}) {
  const { toast } = useToast();
  const { uploadFile } = useUpload();
  const [uploading, setUploading] = useState(0);
  const [note, setNote] = useState("");
  const [addingSub, setAddingSub] = useState<string | null>(null);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const update = (patch: Parameters<typeof checklistActions.updateItem>[1]) => checklistActions.updateItem(item, patch);

  useEffect(() => { setNote(""); setAddingSub(null); }, [item.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Esc closes a menu, a picker or a title being typed first.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[data-radix-popper-content-wrapper],[role=dialog][data-state=open],[role=alertdialog][data-state=open]")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tree = useMemo(() => buildItemTree(items), [items]);
  const parent = item.parentItemId ? tree.find((n) => n.id === item.parentItemId) : undefined;
  const position = (parent ? parent.children : tree).findIndex((n) => n.id === item.id) + 1;
  const place = parent ? `Item ${tree.indexOf(parent) + 1}.${position}` : `Item ${position}`;
  const subs = parent ? [] : tree.find((n) => n.id === item.id)?.children ?? [];
  const result = itemResult(item);
  const files = attachmentsOf(item.attachmentIds);
  const notes = parseNotes(item.notes);
  const late = isPastDue(item.dueDate, isItemDone(item));

  const setResult = (next: ItemResult) => {
    const off = result === next;
    if (next === "na") update({ status: off ? "pending" : "na", qaResult: null });
    else update({ qaResult: off ? null : next, ...(item.status === "na" ? { status: "pending" } : {}) });
  };

  const send = () => {
    const text = note.trim();
    if (!text) return;
    update({ notes: JSON.stringify([...notes, { author: userName, date: new Date().toISOString(), text }]) });
    setNote("");
  };

  const upload = async (chosen: File[]) => {
    const ok = chosen.filter((f) => f.size <= MAX_ATTACHMENT_BYTES);
    if (ok.length < chosen.length) {
      toast({ title: "File too large", description: `${chosen.filter((f) => !ok.includes(f)).map((f) => f.name).join(", ")}: 10MB is the most for one file.`, variant: "destructive" });
    }
    if (ok.length === 0) return;
    setUploading(ok.length);
    try {
      const sent = await Promise.all(ok.map((f) => uploadFile(f).catch(() => null)));
      const added = sent.flatMap((r) => (r ? [{
        name: r.metadata.name, path: r.objectPath, contentType: r.metadata.contentType, size: r.metadata.size,
        uploadedAt: new Date().toISOString(), uploadedBy: userName,
      }] : []));
      if (added.length < ok.length) toast({ title: "Upload failed", description: `${ok.length - added.length} of ${ok.length} files didn't upload. Please try again.`, variant: "destructive" });
      if (added.length > 0) update({ attachmentIds: [...(Array.isArray(item.attachmentIds) ? item.attachmentIds : []), ...added] });
    } finally {
      setUploading(0);
    }
  };

  return (
    <aside
      ref={panel}
      aria-label={item.description}
      className="fixed inset-0 z-50 flex flex-col bg-[hsl(var(--sheet))] md:absolute md:left-auto md:z-30 md:w-[420px] md:border-l md:border-[hsl(var(--sheet-border))] md:shadow-[-8px_0_24px_rgba(44,40,37,0.06)]"
      data-testid="item-drawer"
    >
      <header className={cn("flex h-10 shrink-0 items-center gap-1.5 border-b px-2 text-[12px]", BAND, LINE, phone && "h-12")}>
        <button type="button" className={cn(ROW_ICON, phone && "h-9 w-9")} onClick={onClose} aria-label="Close" data-testid="drawer-close"><ChevronsRight className="h-4 w-4" /></button>
        <span className={cn("min-w-0 truncate", SOFT)}>{checklist.name}</span>
        <span className={FAINT}>/</span>
        <span className={cn("shrink-0 font-medium", INK)} data-testid="drawer-place">{place}</span>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <div className="flex items-start gap-3">
          <ItemTick status={item.status} size="lg" phone={phone} label={`${isItemDone(item) ? "Reopen" : "Complete"} ${item.description}`} onToggle={() => update({ status: isItemDone(item) ? "pending" : "completed" })} testId="drawer-tick" />
          <div className="min-w-0 flex-1">
            <EditableTitle key={item.id} value={item.description} onRename={(description) => update({ description })} className={cn("break-words text-[16px] font-semibold leading-[22px]", INK, isItemDone(item) && cn("line-through", FAINT))} testId="drawer-title" />
            {item.completedByName && item.status === "completed" && (
              <p className={cn("mt-1 text-[11.5px]", FAINT)} data-testid="drawer-completed">Ticked by {item.completedByName}{item.completedAt ? `, ${auStamp(item.completedAt)}` : ""}</p>
            )}
            {item.tooltip && <p className={cn("mt-1 whitespace-pre-wrap text-[12px]", SOFT)}>{item.tooltip}</p>}
          </div>
        </div>

        <section>
          <h3 className={LABEL}>Inspection / QA result</h3>
          <div role="radiogroup" aria-label="Result" className="mt-1.5 grid grid-cols-3 gap-0.5 rounded-lg bg-[#F2EFE9] p-0.5 dark:bg-white/10">
            {(["pass", "fail", "na"] as const).map((r) => {
              const on = result === r;
              return (
                <button key={r} type="button" role="radio" aria-checked={on} onClick={() => setResult(r)}
                  className={cn("h-7 rounded-md text-[12px] font-medium max-md:h-9", !on && cn(SOFT, "hover:text-foreground"),
                    on && (r === "pass" ? "bg-[#3B8160] text-white" : r === "fail" ? "bg-[#AE3737] text-white" : "bg-white text-foreground shadow-sm dark:bg-[#4A4540]"))}
                  data-testid={`drawer-result-${r}`}
                >
                  {RESULT_LABEL[r]}
                </button>
              );
            })}
          </div>
        </section>

        <section className={cn("divide-y rounded-lg border text-[12.5px] divide-[#EFECE6] dark:divide-[hsl(var(--sheet-border))]", LINE)}>
          <Field label="Assignee">
            <Popover open={peopleOpen} onOpenChange={setPeopleOpen}>
              <PopoverTrigger asChild>
                <button type="button" className="flex h-8 min-w-0 items-center gap-2 rounded-md px-2 hover:bg-[hsl(var(--mdt-hover))]" data-testid="drawer-assignee">
                  {item.assigneeName ? <><Initials name={item.assigneeName} className="h-5 w-5 text-[9px]" /><span className="truncate">{item.assigneeName}</span></> : <span className={FAINT}>Unassigned</span>}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-1">
                <PersonList people={people} value={item.assigneeId} onPick={(p) => { setPeopleOpen(false); update({ assigneeId: p?.id ?? null, assigneeName: p?.displayName ?? null }); }} />
              </PopoverContent>
            </Popover>
          </Field>
          <Field label="Due date">
            <DatePicker
              value={dayKey(item.dueDate)}
              onChange={(d) => update({ dueDate: d ? noonOf(d) : null })}
              placeholder="No date"
              allowClear
              displayFormat="dd MMM yyyy"
              triggerClassName={cn("h-8 w-auto border-0 bg-transparent px-2 text-[12.5px] shadow-none", late && DANGER)}
              data-testid="drawer-due"
            />
          </Field>
          <Field label="Linked to">
            <LinkPicker projectId={projectId} taskId={item.linkedTaskId} scheduleItemId={item.linkedScheduleItemId} onPick={(l) => update(l)} testId="drawer-link" />
          </Field>
        </section>

        {!parent && (
          <section>
            <h3 className={LABEL}>Sub-items{subs.length > 0 && ` ${subs.filter(isItemDone).length}/${subs.length}`}</h3>
            <div className={cn("mt-1.5 overflow-hidden rounded-lg border", LINE)}>
              {subs.map((s) => (
                <div key={s.id} className={cn("group/row flex min-h-9 items-center gap-2.5 border-b px-3 py-1.5", ROW_LINE)}>
                  <ItemTick size="sm" phone={phone} status={s.status} label={`${isItemDone(s) ? "Reopen" : "Complete"} ${s.description}`} onToggle={() => checklistActions.updateItem(s, { status: isItemDone(s) ? "pending" : "completed" })} testId={`drawer-sub-tick-${s.id}`} />
                  <EditableTitle value={s.description} onRename={(description) => checklistActions.updateItem(s, { description })} className={cn("flex-1 break-words text-[12.5px]", INK, isItemDone(s) && cn("line-through", FAINT))} />
                  <button type="button" className={cn("text-[11px] font-medium md:opacity-0 md:group-hover/row:opacity-100 focus-visible:opacity-100", PLUM)} onClick={() => onOpenItem(s.id)}>Open</button>
                  <button type="button" aria-label={`Delete ${s.description}`} className={cn(ROW_ICON, "md:opacity-0 md:group-hover/row:opacity-100 focus-visible:opacity-100")} onClick={() => checklistActions.deleteItem(s)}><X className="h-3.5 w-3.5" /></button>
                </div>
              ))}
              {addingSub ? (
                <div className="flex min-h-9 items-center gap-2.5 px-3 py-1.5">
                  <ItemTick size="sm" phone={phone} label="" />
                  <InlineInput
                    key={addingSub}
                    initial=""
                    placeholder="Sub-item"
                    className={cn("text-[12.5px] max-md:text-base", INK)}
                    onSave={(description, why) => {
                      checklistActions.addItem(checklist, { id: addingSub, description, parentItemId: item.id, afterItemId: null });
                      setAddingSub(why === "enter" ? crypto.randomUUID() : null);
                    }}
                    onCancel={() => setAddingSub(null)}
                    onEmptyBackspace={() => setAddingSub(null)}
                    testId="drawer-input-sub"
                  />
                </div>
              ) : (
                <button type="button" className={cn("flex h-9 w-full items-center gap-2 px-3 text-left text-[12px] hover:bg-[hsl(var(--mdt-hover))]", FAINT)} onClick={() => setAddingSub(crypto.randomUUID())} data-testid="drawer-add-sub">
                  <Plus className="h-3.5 w-3.5" />Add sub-item{!phone && " · Tab to indent"}
                </button>
              )}
            </div>
          </section>
        )}

        <section>
          <div className="flex items-baseline justify-between"><h3 className={LABEL}>Photos &amp; attachments</h3><span className={cn("text-[11px]", FAINT)}>Max 10MB each</span></div>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {files.map((f, i) => (
              <div key={`${f.path}-${i}`} className={cn("group/file relative h-[68px] w-[86px] overflow-hidden rounded-md border", LINE)}>
                <a href={f.path ?? undefined} target="_blank" rel="noreferrer" title={f.name} className="block h-full w-full">
                  {f.isImage && f.path ? <img src={f.path} alt={f.name} loading="lazy" className="h-full w-full object-cover" />
                    : <span className={cn("flex h-full flex-col items-center justify-center gap-1 px-1 text-[10px]", SOFT, BAND)}><FileText className="h-4 w-4" /><span className="w-full truncate text-center">{f.name}</span></span>}
                </a>
                <button type="button" aria-label={`Remove ${f.name}`} className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white md:opacity-0 md:group-hover/file:opacity-100 focus-visible:opacity-100"
                  onClick={() => update({ attachmentIds: (item.attachmentIds as unknown[]).filter((_, at) => at !== i) })}><X className="h-3 w-3" /></button>
              </div>
            ))}
            {uploading > 0 && <div className={cn("flex h-[68px] w-[86px] items-center justify-center rounded-md border", LINE)}><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>}
            <button type="button" className={cn("h-[68px] w-[86px] rounded-md border border-dashed border-[#C8C2B8] text-[11.5px] hover:bg-[hsl(var(--mdt-hover))] dark:border-[#6B655E]", SOFT)} onClick={() => picker.current?.click()} disabled={uploading > 0} data-testid="drawer-add-photo">+ Add photo</button>
          </div>
          <input ref={picker} type="file" multiple hidden accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" onChange={(e) => { const chosen = Array.from(e.target.files ?? []); e.target.value = ""; void upload(chosen); }} data-testid="drawer-file-input" />
        </section>

        <section>
          <h3 className={LABEL}>Notes</h3>
          <div className="mt-1.5 space-y-2" data-testid="drawer-notes">
            {notes.map((n, i) => (n.system ? (
              <p key={i} className={cn("px-1 text-[11px]", FAINT)}>{n.text}{n.date && ` · ${auStamp(n.date)}`}</p>
            ) : (
              <div key={i} className={cn("rounded-lg border px-3 py-2", LINE)}>
                <p className="flex items-baseline justify-between gap-2 text-[11.5px]"><span className={cn("font-semibold", INK)}>{n.author}</span><span className={FAINT}>{auStamp(n.date)}</span></p>
                <p className={cn("mt-0.5 whitespace-pre-wrap break-words text-[12.5px]", INK)}>{n.text}</p>
              </div>
            )))}
          </div>
          <div className={cn("mt-2 flex items-end gap-1.5 rounded-lg border p-1.5 focus-within:border-[#87749A]", LINE)}>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
              rows={note.includes("\n") || note.length > 45 ? 3 : 1}
              placeholder="Add a note…"
              aria-label="Add a note"
              className="min-h-7 flex-1 resize-none bg-transparent px-1.5 py-1 text-[12.5px] outline-none placeholder:text-[#8C8680] max-md:text-base"
              data-testid="drawer-note"
            />
            <button type="button" onClick={send} disabled={!note.trim()} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground disabled:opacity-40 max-md:h-9" data-testid="drawer-send"><Send className="h-3 w-3" />Send</button>
          </div>
        </section>
      </div>

      <footer className={cn("flex shrink-0 gap-2 border-t p-3 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))]", BAND, LINE)}>
        <button type="button" onClick={onExport} disabled={exporting} className={cn("h-8 flex-1 rounded-md border bg-white text-[12.5px] font-medium hover:bg-[#FAF8F5] disabled:opacity-60 dark:bg-transparent dark:hover:bg-white/5 max-md:h-11", LINE, INK)} data-testid="drawer-export">{exporting ? "Preparing PDF…" : "Export PDF"}</button>
        <button type="button" onClick={onSignOff} className="h-8 flex-1 rounded-md bg-primary text-[12.5px] font-medium text-primary-foreground hover:bg-primary/90 max-md:h-11" data-testid="drawer-sign-off">{checklist.signedOffAt ? "View sign-off" : "Sign off checklist"}</button>
      </footer>
    </aside>
  );
}

/** Midday, so the day is the same whichever timezone reads it back. */
export const noonOf = (day: string) => new Date(`${day}T12:00:00`).toISOString();

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex min-h-10 items-center justify-between gap-3 pl-3 pr-1"><span className={cn("shrink-0", SOFT)}>{label}</span><div className="flex min-w-0 justify-end">{children}</div></div>;
}

interface Links { linkedTaskId: string | null; linkedScheduleItemId: string | null }

/** Links to one task or one schedule item. Its lists load when it opens, or when there's a name to show. */
export function LinkPicker({ projectId, taskId, scheduleItemId, onPick, testId, open: openProp, onOpenChange, children }: {
  projectId: string;
  taskId: string | null;
  scheduleItemId: string | null;
  onPick: (l: Links) => void;
  testId: string;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  children?: React.ReactElement;
}) {
  const [own, setOwn] = useState(false);
  const open = openProp ?? own;
  const setOpen = onOpenChange ?? setOwn;
  const { data: tasks = [] } = useQuery<{ id: string; title: string }[]>({
    queryKey: ["/api/tasks", { projectId }],
    queryFn: async () => { const r = await fetch(`/api/tasks?projectId=${projectId}`, { credentials: "include" }); if (!r.ok) throw new Error("Failed to load tasks"); return r.json(); },
    enabled: open || !!taskId,
  });
  const { data: schedule = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["/api/projects", projectId, "schedule-items"],
    enabled: open || !!scheduleItemId,
  });
  const linked = taskId ? tasks.find((t) => t.id === taskId)?.title ?? "Task" : scheduleItemId ? schedule.find((s) => s.id === scheduleItemId)?.name ?? "Schedule item" : null;
  const pick = (l: Links) => { setOpen(false); onPick(l); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {children ?? (
          <button type="button" className={cn("flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 hover:bg-[hsl(var(--mdt-hover))]", linked ? PLUM : FAINT)} data-testid={testId}>
            <Link2 className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{linked ?? "Schedule or task"}</span>
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        <Command>
          <CommandInput placeholder="Search schedule and tasks" className="text-xs" />
          <CommandList className="max-h-64">
            <CommandEmpty>Nothing found.</CommandEmpty>
            {linked && <CommandGroup><CommandItem value="remove link" className="text-xs" onSelect={() => pick({ linkedTaskId: null, linkedScheduleItemId: null })}>Remove link</CommandItem></CommandGroup>}
            <CommandGroup heading="Schedule">
              {schedule.map((s) => <CommandItem key={s.id} value={`${s.name} ${s.id}`} className="text-xs" onSelect={() => pick({ linkedScheduleItemId: s.id, linkedTaskId: null })}><span className="truncate">{s.name}</span></CommandItem>)}
            </CommandGroup>
            <CommandGroup heading="Tasks">
              {tasks.map((t) => <CommandItem key={t.id} value={`${t.title} ${t.id}`} className="text-xs" onSelect={() => pick({ linkedTaskId: t.id, linkedScheduleItemId: null })}><span className="truncate">{t.title}</span></CommandItem>)}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
