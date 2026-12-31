import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import type { Node as PmNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { Image } from "@tiptap/extension-image";
import { TaskList } from "@tiptap/extension-task-list";
import { TaskItem } from "@tiptap/extension-task-item";
import { TableKit } from "@tiptap/extension-table";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { useQuery } from "@tanstack/react-query";
import {
  AlignLeft, ArrowDown, ArrowUp, Bold, ChevronRight, Circle, Code, Copy, GripVertical, Image as ImageIcon, Italic, Link2, List, ListOrdered, Minus,
  Paperclip, Plus, SquareStack, Table as TableIcon, Trash2, TriangleAlert, ArrowUpRight, type LucideIcon,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { notionPasteToTiptap } from "@/components/NotionEditor";
import { usePermission } from "@/hooks/use-permission";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { htmlToPlainText, plainTextToHtml } from "@shared/notePreview";
import { Callout, Detail, DetailLabel, DetailValue, Details_, FileBlock, Hint, RecordLink, type LinkContext } from "./kbBlocks";
import { SearchBox } from "./KnowledgeSidebar";
import { trail, uploadKnowledgeFile, type TreePage } from "./knowledge";

interface Block { id: string; label: string; hint: string; icon?: LucideIcon; text?: string; words?: string; run: (e: Editor) => void }

/** The picture picker, file picker and record picker belong to the component. */
type Pick = "image" | "file" | "record";
const blocks = (pick: (p: Pick) => void): Block[] => [
  { id: "h1", label: "Heading 1", hint: "Section titles & subheadings", text: "H1", run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: "h2", label: "Heading 2", hint: "Medium heading", text: "H2", run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: "h3", label: "Heading 3", hint: "Small heading", text: "H3", run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: "text", label: "Text", hint: "Plain paragraph block", icon: AlignLeft, words: "paragraph", run: (e) => e.chain().focus().setParagraph().run() },
  { id: "checklist", label: "Checklist", hint: "Circular tick-off items", icon: Circle, words: "todo to-do task", run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: "bullets", label: "Bullet list", hint: "Simple list", icon: List, run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: "numbers", label: "Numbered list", hint: "Steps in order", icon: ListOrdered, words: "steps", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: "toggle", label: "Toggle", hint: "Collapsible section", icon: ChevronRight, run: (e) => e.chain().focus().setDetails().run() },
  { id: "callout", label: "Callout", hint: "Highlighted safety or tip box", icon: TriangleAlert, words: "warning tip note", run: (e) => e.chain().focus().wrapIn("kbCallout").run() },
  { id: "table", label: "Table", hint: "Specs, service or faults log", icon: TableIcon, run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: "image", label: "Image", hint: "Site photo or vehicle diagram", icon: ImageIcon, words: "photo picture", run: () => pick("image") },
  { id: "file", label: "File / PDF", hint: "Manuals, SWMS, rego papers", icon: Paperclip, words: "attachment upload", run: () => pick("file") },
  { id: "divider", label: "Divider", hint: "Visual separator line", icon: Minus, words: "line rule", run: (e) => e.chain().focus().setHorizontalRule().run() },
  { id: "record", label: "Link to Morada record", hint: "Project, PO, RFQ, task or page", icon: ArrowUpRight, words: "page project supplier contact", run: () => pick("record") },
  {
    id: "details", label: "Details strip", hint: "Rego, expiry and other quick facts", icon: SquareStack, words: "properties facts",
    run: (e) => e.chain().focus().insertContent({ type: "kbDetails", content: ["Label", "Label"].map((text) => ({ type: "kbDetail", content: [{ type: "kbDetailLabel", content: [{ type: "text", text }] }, { type: "kbDetailValue" }] })) }).run(),
  },
];

/** The HTML, or null when the editor is gone (React hides and re-shows pages). */
function readHtml(e: Editor | null | undefined): string | null {
  if (!e || e.isDestroyed || !(e as any).schema) return null;
  try { return e.getHTML(); } catch { return null; }
}

/** Where a floating panel goes, inside the window. */
const within = (x: number, y: number, w: number, h: number) => ({
  left: Math.max(8, Math.min(x, window.innerWidth - w - 8)),
  top: y + h > window.innerHeight - 8 ? Math.max(8, window.innerHeight - h - 8) : y,
});

/**
 * A page's content, to read or to write. `content` is what to show: while
 * someone is writing, the parent keeps it still, so a save can't move the cursor.
 */
export function KnowledgeEditor({ content, editable, onChange, onTick, onBusy, pages, compact }: {
  content: string;
  editable: boolean;
  onChange?: (html: string) => void;
  /** A checklist item ticked while reading. Without it a tick is just for you. */
  onTick?: (html: string) => void;
  onBusy?: (busy: boolean) => void;
  pages: TreePage[];
  compact?: boolean;
}) {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const wrap = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const loading = useRef(false);
  const last = useRef<string | null>(null);
  const uploads = useRef(0);
  const live = useRef({ onChange, onTick, onBusy });
  live.current = { onChange, onTick, onBusy };

  const [slash, setSlash] = useState<{ query: string; left: number; top: number } | null>(null);
  const [chosen, setChosen] = useState(0);
  const [bubble, setBubble] = useState<{ left: number; top: number } | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [handle, setHandle] = useState<{ el: HTMLElement; top: number } | null>(null);
  const [handleOpen, setHandleOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const [inTable, setInTable] = useState(false);

  // Links to pages are drawn from the reader's own list, and again when it changes.
  const pagesRef = useRef(pages);
  const watchers = useRef(new Set<() => void>());
  useEffect(() => { pagesRef.current = pages; watchers.current.forEach((w) => w()); }, [pages]);
  const context = useMemo<LinkContext>(() => ({
    page: (id) => pagesRef.current.find((p) => p.id === id),
    open: (href) => navigate(href),
    watch: (w) => { watchers.current.add(w); return () => { watchers.current.delete(w); }; },
  }), [navigate]);

  const addFiles = useRef<(files: File[], at?: number) => void>(() => {});
  const keys = useRef<(e: KeyboardEvent) => boolean>(() => false);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: true, defaultProtocol: "https" }, dropcursor: { color: "var(--kb-drop)", width: 2 } }),
      TaskList,
      TaskItem.configure({
        nested: true,
        // Working through a checklist while reading.
        onReadOnlyChecked: (node: PmNode, checked: boolean): boolean => {
          const e = editorRef.current;
          if (!e) return false;
          let at = -1;
          e.state.doc.descendants((n, pos) => { if (n === node) at = pos; return at < 0; });
          if (at < 0) return false;
          e.view.dispatch(e.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, checked }));
          const html = readHtml(e);
          if (html !== null) { last.current = html; live.current.onTick?.(html); }
          return true;
        },
      }),
      Image.configure({ allowBase64: false }),
      TableKit.configure({ table: { resizable: false } }),
      Details.configure({ persist: false, HTMLAttributes: { class: "morada-toggle" } }), DetailsSummary, DetailsContent,
      Details_, Detail, DetailLabel, DetailValue, Callout, FileBlock, RecordLink.configure({ context }),
      Hint.configure({ text: "Type / to add a block" }),
    ],
    content,
    editable,
    editorProps: {
      attributes: { "aria-label": "Page content" },
      transformPastedHTML: (html) => notionPasteToTiptap(html),
      handleKeyDown: (_v, e) => keys.current(e),
      handlePaste: (_v, e) => {
        const files = Array.from(e.clipboardData?.files ?? []);
        // Office apps put a picture of the text beside the text: the text wins.
        if (!files.length || e.clipboardData?.getData("text/html")) return false;
        addFiles.current(files);
        return true;
      },
      handleDrop: (view, e) => {
        const files = Array.from((e as DragEvent).dataTransfer?.files ?? []);
        if (!files.length || (view as any).dragging) return false;
        e.preventDefault();
        addFiles.current(files, view.posAtCoords({ left: (e as DragEvent).clientX, top: (e as DragEvent).clientY })?.pos);
        return true;
      },
    },
    onCreate: ({ editor: e }) => { last.current = readHtml(e); },
    onUpdate: ({ editor: e }) => {
      const html = readHtml(e);
      if (html === null) return;
      // Opening a page tidies its HTML; only a real change after that counts.
      if (loading.current || last.current === null || !e.isEditable) { last.current = html; return; }
      if (html !== last.current) { last.current = html; live.current.onChange?.(html); }
    },
    onTransaction: ({ editor: e }) => {
      if (!e.isEditable || !(e as any).schema) return;
      const { selection } = e.state;
      setInTable(e.isActive("table"));
      const { $head, empty, from, to } = selection;
      const text = $head.parent.textContent;
      try {
        if (empty && $head.parent.type.name === "paragraph" && /^\/[^/]{0,24}$/.test(text)) {
          const at = e.view.coordsAtPos($head.start());
          setSlash((s) => { if (s?.query !== text.slice(1)) setChosen(0); return { query: text.slice(1).trim().toLowerCase(), ...within(at.left, at.bottom + 6, 288, 380) }; });
        } else setSlash(null);
        if (!empty && !(selection instanceof NodeSelection) && e.state.doc.textBetween(from, to, " ").trim()) {
          const a = e.view.coordsAtPos(from);
          setBubble(within(a.left, a.top - 44, 260, 36));
        } else { setBubble(null); setLinking(null); }
      } catch { setSlash(null); setBubble(null); }
    },
    onBlur: () => setTimeout(() => { if (!wrap.current?.contains(document.activeElement)) { setBubble(null); setSlash(null); } }, 150),
  }, []);
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    const now = readHtml(editor);
    if (now === null || content === now || content === last.current) return;
    loading.current = true;
    try { editor.commands.setContent(content || "", { emitUpdate: false }); }
    catch { try { editor.commands.setContent(plainTextToHtml(htmlToPlainText(content)), { emitUpdate: false }); } catch { /* leave it as it was */ } }
    finally { loading.current = false; }
    last.current = readHtml(editor);
  }, [editor, content]);
  useEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable !== editable) editor.setEditable(editable, false);
    if (!editable) { setSlash(null); setBubble(null); setHandle(null); setInTable(false); }
  }, [editor, editable]);

  // ── Files and pictures ────────────────────────────────────────────────────
  addFiles.current = async (files, at) => {
    if (!editor) return;
    let pos = at ?? editor.state.selection.to;
    uploads.current++;
    live.current.onBusy?.(true);
    try {
      for (const file of files) {
        try {
          const up = await uploadKnowledgeFile(file);
          if (editor.isDestroyed) return;
          const node = up.contentType.startsWith("image/") && !/svg/i.test(up.contentType)
            ? { type: "image", attrs: { src: up.url, alt: up.name } }
            : { type: "kbFile", attrs: { src: up.url, name: up.name, size: String(up.size), mime: up.contentType } };
          pos = Math.min(pos, editor.state.doc.content.size);
          editor.chain().insertContentAt(pos, node).run();
          pos = editor.state.selection.to;
        } catch (e: any) {
          toast({ title: `Couldn't add ${file.name || "the file"}`, description: e?.message, variant: "destructive" });
        }
      }
    } finally {
      uploads.current--;
      live.current.onBusy?.(uploads.current > 0);
    }
  };

  // ── Slash menu ────────────────────────────────────────────────────────────
  const all = useMemo(() => blocks((p) => (p === "image" ? imageInput.current?.click() : p === "file" ? fileInput.current?.click() : setRecordOpen(true))), []);
  const found = slash ? all.filter((b) => `${b.label} ${b.words ?? ""}`.toLowerCase().includes(slash.query)) : [];
  const apply = useCallback((b: Block) => {
    if (!editor) return;
    const { $head } = editor.state.selection;
    editor.chain().focus().deleteRange({ from: $head.start(), to: $head.end() }).run();
    setSlash(null);
    b.run(editor);
  }, [editor]);
  keys.current = (e) => {
    if (!slash || !found.length) return false;
    if (e.key === "ArrowDown") { setChosen((c) => (c + 1) % found.length); return true; }
    if (e.key === "ArrowUp") { setChosen((c) => (c - 1 + found.length) % found.length); return true; }
    if (e.key === "Enter") { apply(found[Math.min(chosen, found.length - 1)]); return true; }
    if (e.key === "Escape") { setSlash(null); return true; }
    return false;
  };

  // ── Block handles ─────────────────────────────────────────────────────────
  const track = (e: React.MouseEvent) => {
    if (!editable || !editor || editor.isDestroyed || handleOpen || !wrap.current) return;
    const block = (Array.from(editor.view.dom.children) as HTMLElement[]).find((c) => { const r = c.getBoundingClientRect(); return e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4; });
    if (!block) return;
    if (handle?.el !== block) setHandle({ el: block, top: block.getBoundingClientRect().top - wrap.current.getBoundingClientRect().top });
  };
  /** The top-level block a handle belongs to. */
  const blockAt = () => {
    if (!editor || !handle?.el.isConnected) return null;
    const index = Array.from(editor.view.dom.children).indexOf(handle.el);
    const { doc } = editor.state;
    if (index < 0 || index >= doc.childCount) return null;
    let pos = 0;
    for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
    return { index, pos, node: doc.child(index) };
  };
  const startDrag = (e: React.DragEvent) => {
    const b = blockAt();
    if (!b || !editor) return e.preventDefault();
    const selection = NodeSelection.create(editor.state.doc, b.pos);
    editor.view.dispatch(editor.state.tr.setSelection(selection));
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", b.node.textContent || " ");
    e.dataTransfer.setDragImage(handle!.el, 0, 0);
    (editor.view as any).dragging = { slice: selection.content(), move: true, node: selection };
  };
  const shift = (dir: -1 | 1) => {
    const b = blockAt();
    if (!b || !editor) return;
    const { doc, tr } = editor.state;
    const other = b.index + dir;
    if (other < 0 || other >= doc.childCount) return;
    const to = dir < 0 ? b.pos - doc.child(other).nodeSize : b.pos + doc.child(other).nodeSize;
    editor.view.dispatch(tr.delete(b.pos, b.pos + b.node.nodeSize).insert(to, b.node).scrollIntoView());
    setHandle(null);
  };
  const copyBlock = () => { const b = blockAt(); if (b && editor) editor.view.dispatch(editor.state.tr.insert(b.pos + b.node.nodeSize, b.node)); };
  const dropBlock = () => { const b = blockAt(); if (b && editor) editor.view.dispatch(editor.state.tr.delete(b.pos, b.pos + b.node.nodeSize)); setHandle(null); };

  if (!editor) return null;
  const mark = (name: string, label: string, Icon: LucideIcon, run: () => void) => (
    <button type="button" aria-label={label} title={label} aria-pressed={editor.isActive(name)} onMouseDown={(e) => { e.preventDefault(); run(); }} className={cn("flex h-8 w-8 items-center justify-center rounded max-md:h-11 max-md:w-11", editor.isActive(name) ? "bg-[var(--kb-soft)] text-[var(--kb-soft-text)]" : "hover:bg-[var(--kb-hover)]")}><Icon className="h-3.5 w-3.5" /></button>
  );
  const setLink = () => {
    const href = (linking ?? "").trim();
    if (!href) editor.chain().focus().unsetLink().run();
    else editor.chain().focus().setLink({ href: /^(https?:|mailto:|tel:|\/)/i.test(href) ? href : `https://${href}` }).run();
    setLinking(null);
  };
  const tableButton = (label: string, run: () => void) => <button key={label} type="button" onMouseDown={(e) => { e.preventDefault(); run(); }} className="min-h-[26px] rounded bg-[var(--kb-chip)] px-2 text-xs text-foreground max-md:min-h-[44px] max-md:px-3">{label}</button>;

  return (
    <div
      ref={wrap} className="kb-doc relative min-w-0" data-editing={editable} data-testid="knowledge-editor"
      onMouseMove={track} onMouseLeave={() => !handleOpen && setHandle(null)}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a[href]") as HTMLAnchorElement | null;
        if (!a || e.defaultPrevented || a.target === "_blank" && a.closest('[data-testid="knowledge-file"]')) return;
        if (editable && !(e.metaKey || e.ctrlKey)) { e.preventDefault(); return; }
        const href = a.getAttribute("href")!;
        if (/^\/(?![/\\])/.test(href)) { e.preventDefault(); navigate(href); }
      }}
    >
      <div className="relative">
      <EditorContent editor={editor} />
      {editable && !compact && (
        <button
          type="button"
          className="absolute bottom-4 left-0 flex min-h-[44px] items-center gap-1.5 rounded-md text-[13px] text-[var(--kb-faint)] hover:text-foreground md:min-h-[28px]"
          onClick={() => editor.chain().focus("end").command(({ tr, state }) => {
            const end = tr.doc.content.size;
            const lastBlock = tr.doc.lastChild;
            if (lastBlock?.type.name === "paragraph" && lastBlock.content.size === 0) tr.insertText("/", end - 1);
            else tr.insert(end, state.schema.nodes.paragraph.create(null, state.schema.text("/")));
            return true;
          }).focus("end").run()}
          data-testid="button-add-block"
        >
          <Plus className="h-3.5 w-3.5" />Add a block
        </button>
      )}
      </div>
      {editable && inTable && (
        <div role="toolbar" aria-label="Table" className="sticky bottom-2 z-10 flex w-fit max-w-full select-none flex-wrap gap-1.5 rounded-md border border-[var(--kb-line)] bg-popover p-1.5 shadow-lg">
          {tableButton("+ Row", () => editor.chain().focus().addRowAfter().run())}
          {tableButton("+ Column", () => editor.chain().focus().addColumnAfter().run())}
          {tableButton("Delete row", () => editor.chain().focus().deleteRow().run())}
          {tableButton("Delete column", () => editor.chain().focus().deleteColumn().run())}
          {tableButton("Delete table", () => editor.chain().focus().deleteTable().run())}
        </div>
      )}

      {editable && handle && (
        <DropdownMenu open={handleOpen} onOpenChange={setHandleOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button" draggable onDragStart={startDrag} aria-label="Move or change this block" title="Drag to move. Click for more"
              className="absolute -left-6 flex h-6 w-5 cursor-grab items-center justify-center rounded text-[var(--kb-faint)] hover:bg-[var(--kb-hover)] max-md:hidden" style={{ top: handle.top }} data-testid="block-handle"
            ><GripVertical className="h-3.5 w-3.5" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => shift(-1)}><ArrowUp className="mr-2 h-3.5 w-3.5" />Move up</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => shift(1)}><ArrowDown className="mr-2 h-3.5 w-3.5" />Move down</DropdownMenuItem>
            <DropdownMenuItem onSelect={copyBlock}><Copy className="mr-2 h-3.5 w-3.5" />Duplicate</DropdownMenuItem>
            <DropdownMenuItem onSelect={dropBlock} className="text-destructive"><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {slash && (
        <div role="listbox" aria-label="Insert block" className="fixed z-50 max-h-[380px] w-72 overflow-y-auto rounded-lg border border-[var(--kb-line)] bg-popover p-1.5 shadow-xl" style={{ left: slash.left, top: slash.top }} data-testid="slash-menu">
          <p className="px-1.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.4px] text-[var(--kb-faint)]">Insert block</p>
          {found.map((b, i) => (
            <button
              key={b.id} type="button" role="option" aria-selected={i === chosen} onMouseEnter={() => setChosen(i)} onMouseDown={(e) => { e.preventDefault(); apply(b); }}
              ref={(n) => { if (i === chosen) n?.scrollIntoView({ block: "nearest" }); }}
              className={cn("flex min-h-[40px] w-full items-center gap-2.5 rounded-md px-2 py-1 text-left max-md:min-h-[44px]", i === chosen && "bg-[var(--kb-soft)] text-[var(--kb-soft-text)]")} data-testid={`slash-${b.id}`}
            >
              <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded bg-[var(--kb-chip)] text-[11px] font-bold">{b.icon ? <b.icon className="h-3 w-3" /> : b.text}</span>
              <span className="min-w-0"><span className="block truncate text-[12.5px] font-medium">{b.label}</span><span className="block truncate text-[11px] text-[var(--kb-faint)]">{b.hint}</span></span>
            </button>
          ))}
          {!found.length && <p className="px-2 py-2 text-xs text-muted-foreground">No block called that.</p>}
        </div>
      )}

      {editable && bubble && (
        <div role="toolbar" aria-label="Format text" className="fixed z-50 flex items-center gap-0.5 rounded-md border border-[var(--kb-line)] bg-popover p-0.5 shadow-lg" style={bubble} data-testid="format-toolbar">
          {linking === null ? (
            <>
              {mark("bold", "Bold", Bold, () => editor.chain().focus().toggleBold().run())}
              {mark("italic", "Italic", Italic, () => editor.chain().focus().toggleItalic().run())}
              {mark("code", "Code", Code, () => editor.chain().focus().toggleCode().run())}
              {mark("link", "Link", Link2, () => setLinking(editor.getAttributes("link").href ?? ""))}
            </>
          ) : (
            <form className="flex items-center gap-1 px-1" onSubmit={(e) => { e.preventDefault(); setLink(); }}>
              <input autoFocus value={linking} onChange={(e) => setLinking(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setLinking(null)} placeholder="Paste a link" aria-label="Link address" className="h-8 w-48 bg-transparent text-base outline-none md:text-xs" />
              <button type="submit" className="h-8 px-2 text-xs font-medium text-[var(--kb-soft-text)]">{linking.trim() ? "Save" : "Remove"}</button>
            </form>
          )}
        </div>
      )}

      <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) addFiles.current(f); }} data-testid="input-kb-image" />
      <input ref={fileInput} type="file" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) addFiles.current(f); }} data-testid="input-kb-file" />
      {recordOpen && (
        <RecordPicker
          pages={pages} onClose={() => setRecordOpen(false)}
          onPick={(attrs) => { setRecordOpen(false); setTimeout(() => editor.chain().focus().insertContent([{ type: "kbLink", attrs }, { type: "text", text: " " }]).run(), 0); }}
        />
      )}
    </div>
  );
}

interface LinkAttrs { kind: string; id: string; label: string | null; href: string | null }

function RecordPicker({ pages, onPick, onClose }: { pages: TreePage[]; onPick: (a: LinkAttrs) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const projects = useQuery<any[]>({ queryKey: ["/api/projects"] }).data ?? [];
  const contacts = useQuery<any[]>({ queryKey: ["/api/contacts"] }).data ?? [];
  const tasks = useQuery<any[]>({ queryKey: ["/api/tasks"] }).data ?? [];
  const seesOrders = usePermission("financial.purchase_orders", "view");
  const orders = useQuery<any[]>({ queryKey: ["/api/purchase-orders"], enabled: seesOrders }).data ?? [];
  const rfqs = useQuery<any[]>({ queryKey: ["/api/rfqs"], enabled: seesOrders }).data ?? [];
  const numbered = (number: string, title?: string | null) => [number, title].filter(Boolean).join(" · ");
  const groups: Array<{ name: string; rows: Array<LinkAttrs & { text: string; hint?: string }> }> = [
    { name: "Knowledge Base", rows: pages.map((p) => ({ kind: "page", id: p.id, label: null, href: null, text: p.title, hint: trail(pages, p.parentId).map((x) => x.title).join(" / ") })) },
    { name: "Projects", rows: projects.map((p) => ({ kind: "project", id: p.id, label: p.name, href: `/projects/${p.id}`, text: p.name })) },
    { name: "Suppliers and contacts", rows: contacts.map((c) => { const n = c.company || c.name || [c.firstName, c.lastName].filter(Boolean).join(" ") || "Contact"; return { kind: "contact", id: c.id, label: n, href: `/contacts?id=${c.id}`, text: n }; }) },
    { name: "Tasks", rows: tasks.filter((t) => t.projectId).map((t) => ({ kind: "task", id: t.id, label: t.title, href: `/projects/${t.projectId}/tasks?taskId=${t.id}`, text: t.title })) },
    { name: "Purchase orders", rows: orders.map((o) => { const n = numbered(o.poNumber, o.title); return { kind: "po", id: o.id, label: n, href: `/purchase-orders/${o.id}`, text: n }; }) },
    { name: "Quote requests", rows: rfqs.map((r) => { const n = numbered(r.rfqNumber, r.title); return { kind: "rfq", id: r.id, label: n, href: `/rfqs/${r.id}`, text: n }; }) },
  ];
  const term = q.trim().toLowerCase();
  const shown = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => r.text?.toLowerCase().includes(term)).slice(0, 6) })).filter((g) => g.rows.length);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-testid="dialog-record-picker">
        <DialogHeader>
          <DialogTitle>Link to a Morada record</DialogTitle>
          <DialogDescription>The link opens the record for anyone who has access to it.</DialogDescription>
        </DialogHeader>
        <SearchBox big autoFocus value={q} onChange={setQ} placeholder="Search projects, orders, tasks and pages…" testId="input-record-search" />
        <div className="max-h-[50vh] overflow-y-auto">
          {shown.map((g) => (
            <div key={g.name} className="pb-2">
              <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.4px] text-[var(--kb-faint)]">{g.name}</p>
              {g.rows.map(({ text, hint, ...attrs }) => (
                <button key={attrs.id} type="button" onClick={() => onPick(attrs)} className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-[var(--kb-hover)] md:min-h-[32px]" data-testid={`record-${attrs.kind}-${attrs.id}`}>
                  <span className="truncate">{text}</span>{hint && <span className="truncate text-xs text-[var(--kb-faint)]">{hint}</span>}
                </button>
              ))}
            </div>
          ))}
          {!shown.length && <p className="px-2 py-3 text-sm text-muted-foreground">Nothing found.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
