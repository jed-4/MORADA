import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Underline } from '@tiptap/extension-underline';
import { TextStyle } from '@tiptap/extension-text-style';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import { Image } from '@tiptap/extension-image';
import { Details, DetailsSummary, DetailsContent } from '@tiptap/extension-details';
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type { Editor } from '@tiptap/core';
import { htmlToPlainText, plainTextToHtml, toEditorHtml } from '@shared/notePreview';
import { cn } from '@/lib/utils';
import { useUpload } from '@/hooks/use-upload';
import { useToast } from '@/hooks/use-toast';
import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  Heading1,
  Heading2,
  Heading3,
  AlignLeft,
  List,
  ListOrdered,
  CheckSquare,
  Code,
  Quote,
  Minus,
  RemoveFormatting,
  Image as ImageIcon,
  ChevronRight,
  ChevronDown,
  Link2,
  ArrowRight,
} from 'lucide-react';

interface NotionEditorProps {
  content?: string;
  onChange?: (html: string, text: string) => void;
  placeholder?: string;
  className?: string;
  editable?: boolean;
  /**
   * Turns a line into a task: shows "→ Task" in the selection toolbar and a
   * "→ Create task" pill when hovering a bullet or to-do line.
   */
  onCreateTask?: (text: string) => void;
  /** The block picker that appears on empty lines. Off for a quieter page. */
  showBlockMenu?: boolean;
  /** An always-visible row of formatting buttons above the page (with Photo),
   *  for people who won't discover '/' and on phones. */
  showToolbar?: boolean;
  /** True while a photo is uploading: closing the editor then would lose it. */
  onUploadingChange?: (uploading: boolean) => void;
}

/**
 * The editor's HTML, or null when it can't be read: not created yet, or
 * already destroyed. @tiptap/react destroys the editor when a Suspense
 * boundary above hides the page; when React re-shows it, effects re-run
 * against that dead editor, and getHTML() threw "reading 'cached'" — every
 * minutes page crashed (Sentry JAVASCRIPT-REACT-1P).
 */
function readHtml(ed: Editor | null | undefined): string | null {
  if (!ed || ed.isDestroyed || !(ed as any).schema) return null;
  try {
    return ed.getHTML();
  } catch {
    return null;
  }
}

type SlashItem = {
  id: string;
  label: string;
  icon: typeof Bold;
  action?: (e: any) => void;
};

const BLOCK_TYPES = [
  { id: 'h1', label: 'Heading 1', icon: Heading1, action: (e: any) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: 'h2', label: 'Heading 2', icon: Heading2, action: (e: any) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: 'h3', label: 'Heading 3', icon: Heading3, action: (e: any) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: 'p', label: 'Text', icon: AlignLeft, action: (e: any) => e.chain().focus().setParagraph().run() },
  { id: 'ul', label: 'Bullet list', icon: List, action: (e: any) => e.chain().focus().toggleBulletList().run() },
  { id: 'ol', label: 'Numbered list', icon: ListOrdered, action: (e: any) => e.chain().focus().toggleOrderedList().run() },
  { id: 'todo', label: 'To-do', icon: CheckSquare, action: (e: any) => e.chain().focus().toggleTaskList().run() },
  { id: 'toggle', label: 'Toggle', icon: ChevronRight, action: (e: any) => e.chain().focus().setDetails().run() },
  { id: 'code', label: 'Code block', icon: Code, action: (e: any) => e.chain().focus().toggleCodeBlock().run() },
  { id: 'quote', label: 'Quote', icon: Quote, action: (e: any) => e.chain().focus().toggleBlockquote().run() },
  { id: 'hr', label: 'Divider', icon: Minus, action: (e: any) => e.chain().focus().setHorizontalRule().run() },
];

export default function NotionEditor({
  content: rawContent = '',
  onChange,
  placeholder = 'Write something, or type \'/\' for commands…',
  className,
  editable = true,
  onCreateTask,
  showBlockMenu = true,
  showToolbar = false,
  onUploadingChange,
}: NotionEditorProps) {
  // Whatever the record stored (HTML, text, a JSON doc) → HTML it can open.
  const content = useMemo(() => toEditorHtml(rawContent), [rawContent]);
  const isInternalChange = useRef(false);
  // The last HTML handed to onChange (or loaded). TipTap normalises what it's
  // given (&nbsp;, attribute order…) and v3's setContent emits an update, so
  // just OPENING a note used to report a "change" and autosave it — bumping
  // updated_at and jumping old notes to the top. Only a document that differs
  // from this is a real edit.
  const lastHtmlRef = useRef<string | null>(null);
  // True while WE are loading content. An extension can append its own
  // transaction to setContent, and that one fires onUpdate even with
  // emitUpdate:false — before setContent returns — so it must count as loading.
  const loadingRef = useRef(false);
  const onCreateTaskRef = useRef(onCreateTask);
  onCreateTaskRef.current = onCreateTask;
  const [blockPickerOpen, setBlockPickerOpen] = useState(false);
  const [linkEditing, setLinkEditing] = useState<string | null>(null);
  const [hoverLine, setHoverLine] = useState<{ top: number; text: string; el: HTMLElement } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [slashMenu, setSlashMenu] = useState<{ open: boolean; query: string; x: number; y: number }>({
    open: false, query: '', x: 0, y: 0,
  });
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const slashMenuOpen = useRef(false);

  const [bubbleMenu, setBubbleMenu] = useState<{ visible: boolean; x: number; y: number }>({
    visible: false, x: 0, y: 0,
  });
  const [floatingMenu, setFloatingMenu] = useState<{ visible: boolean; x: number; y: number }>({
    visible: false, x: 0, y: 0,
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const { uploadFile } = useUpload();
  const { toast } = useToast();
  const uploadsRef = useRef(0);
  const touchedRef = useRef(false);
  const onUploadingChangeRef = useRef(onUploadingChange);
  onUploadingChangeRef.current = onUploadingChange;
  // Held in a ref so the paste/drop handlers (bound once at editor init) can call
  // the latest insert function that closes over the current editor instance.
  const insertImageRef = useRef<(file: File) => void>(() => {});

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ underline: false, link: { openOnClick: false, autolink: true } }),
      Underline,
      TextStyle,
      TaskList,
      // Ticking is allowed while READING too, so someone can work through an
      // SOP's checklist. Those ticks aren't saved: callers ignore onChange
      // when the editor isn't editable (the Library does).
      TaskItem.configure({ nested: true, onReadOnlyChecked: () => true }),
      Image.configure({ inline: false, allowBase64: false }),
      // Notion-style toggles. Open/closed isn't saved with the document.
      Details.configure({ persist: false, HTMLAttributes: { class: 'morada-toggle' } }),
      DetailsSummary,
      DetailsContent,
    ],
    content,
    editable,
    editorProps: {
      attributes: {
        class: 'outline-none',
      },
      // Pasting from Notion: its to-dos and toggles become real to-dos and
      // toggles here instead of plain bullets.
      transformPastedHTML: (html) => notionPasteToTiptap(html),
      handlePaste: (_view, event) => {
        const items = event.clipboardData?.items;
        if (!items) return false;
        for (let i = 0; i < items.length; i++) {
          if (items[i].type.startsWith('image/')) {
            const file = items[i].getAsFile();
            if (file) {
              insertImageRef.current(file);
              event.preventDefault();
              return true;
            }
          }
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const files = (event as DragEvent).dataTransfer?.files;
        if (!files || files.length === 0) return false;
        let handled = false;
        for (let i = 0; i < files.length; i++) {
          if (files[i].type.startsWith('image/')) {
            insertImageRef.current(files[i]);
            handled = true;
          }
        }
        if (handled) event.preventDefault();
        return handled;
      },
    },
    onCreate: ({ editor: e }) => {
      lastHtmlRef.current = readHtml(e);
    },
    onUpdate: ({ editor: e }) => {
      const html = readHtml(e);
      if (html === null) return;
      if (loadingRef.current || lastHtmlRef.current === null) {
        // Still loading (or not created yet): this is the document as opened.
        lastHtmlRef.current = html;
      } else if (html !== lastHtmlRef.current) {
        lastHtmlRef.current = html;
        isInternalChange.current = true;
        onChange?.(html, e.getText());
      }

      const { selection, doc } = e.state;
      const { $head } = selection;
      const lineText = $head.parent.textContent;

      if (lineText.startsWith('/')) {
        const query = lineText.slice(1).toLowerCase();
        const { view } = e;
        const coords = view.coordsAtPos(selection.from);
        setSlashMenu({ open: true, query, x: coords.left, y: coords.bottom + 4 });
        slashMenuOpen.current = true;
      } else if (slashMenuOpen.current) {
        setSlashMenu(prev => ({ ...prev, open: false }));
        slashMenuOpen.current = false;
      }
    },
    onSelectionUpdate: ({ editor: e }) => {
      const { selection } = e.state;
      const { empty, from, to } = selection;

      if (!empty && editable) {
        try {
          const { view } = e;
          const start = view.coordsAtPos(from);
          const end = view.coordsAtPos(to);
          const x = (start.left + end.left) / 2;
          const y = start.top - 8;
          setBubbleMenu({ visible: true, x, y });
        } catch {
          setBubbleMenu(prev => ({ ...prev, visible: false }));
        }
      } else {
        setBubbleMenu(prev => ({ ...prev, visible: false }));
        setBlockPickerOpen(false);
        setLinkEditing(null);
      }

      if (editable && showBlockMenu) {
        const { $head } = selection;
        const isEmpty = $head.parent.textContent === '' && $head.parent.type.name === 'paragraph';
        if (isEmpty && empty) {
          try {
            const { view } = e;
            const coords = view.coordsAtPos(from);
            setFloatingMenu({ visible: true, x: coords.left, y: coords.top });
          } catch {
            setFloatingMenu(prev => ({ ...prev, visible: false }));
          }
        } else {
          setFloatingMenu(prev => ({ ...prev, visible: false }));
        }
      }
    },
    onFocus: () => {
      touchedRef.current = true;
      setIsFocused(true);
    },
    onBlur: () => {
      setIsFocused(false);
      setTimeout(() => {
        setBubbleMenu(prev => ({ ...prev, visible: false }));
        setFloatingMenu(prev => ({ ...prev, visible: false }));
      }, 150);
    },
  }, []);

  useEffect(() => {
    if (!editor) return;
    if (isInternalChange.current) {
      isInternalChange.current = false;
      return;
    }
    const current = readHtml(editor);
    if (current === null) return; // not ready, or torn down by a Suspense hide
    if (content !== current) {
      loadingRef.current = true;
      try {
        editor.commands.setContent(content || '', { emitUpdate: false });
      } catch {
        // Content the schema can't take: open its text instead of crashing.
        try {
          editor.commands.setContent(plainTextToHtml(htmlToPlainText(content)), { emitUpdate: false });
        } catch { /* leave the editor as it is */ }
      } finally {
        loadingRef.current = false;
      }
      lastHtmlRef.current = readHtml(editor);
    }
  }, [editor, content]);

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (slashMenuRef.current && !slashMenuRef.current.contains(e.target as Node)) {
        setSlashMenu(prev => ({ ...prev, open: false }));
        slashMenuOpen.current = false;
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Upload an image via the existing presigned-URL flow (useUpload → /api/uploads)
  // and insert it at the cursor. We store the returned relative object path in the
  // <img src> exactly as the mobile note editor does, so the same /objects route
  // serves it and the src round-trips through getHTML() unchanged.
  const insertImage = useCallback(
    async (file: File) => {
      if (!editor || !file.type.startsWith('image/')) return;
      uploadsRef.current += 1;
      onUploadingChangeRef.current?.(true);
      try {
        const result = await uploadFile(file);
        if (!result?.objectPath) {
          toast({ title: "Couldn't add the photo", description: 'Check your connection and try again.', variant: 'destructive' });
        } else if (!editor.isDestroyed) {
          // After whatever is selected, never over it: a photo just added stays
          // selected, so a plain setImage would replace it with the next one.
          // If nobody has clicked into the page yet, it goes at the end.
          const at = touchedRef.current ? editor.state.selection.to : editor.state.doc.content.size;
          editor.chain().focus().insertContentAt(at, { type: 'image', attrs: { src: result.objectPath } }).run();
        }
      } finally {
        uploadsRef.current -= 1;
        onUploadingChangeRef.current?.(uploadsRef.current > 0);
      }
    },
    [editor, uploadFile, toast]
  );

  useEffect(() => {
    insertImageRef.current = insertImage;
  }, [insertImage]);

  const openImagePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFilePicked = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) insertImage(file);
      e.target.value = '';
    },
    [insertImage]
  );

  const applySlashCommand = useCallback((blockType: SlashItem) => {
    if (!editor) return;
    const { $head } = editor.state.selection;
    const lineStart = $head.start();
    const lineEnd = $head.end();
    editor.chain().focus().deleteRange({ from: lineStart, to: lineEnd }).run();
    if (blockType.id === 'image') {
      openImagePicker();
    } else if (blockType.action) {
      blockType.action(editor);
    }
    setSlashMenu(prev => ({ ...prev, open: false }));
    slashMenuOpen.current = false;
  }, [editor, openImagePicker]);

  const SLASH_ITEMS: SlashItem[] = [
    ...BLOCK_TYPES,
    { id: 'image', label: 'Image', icon: ImageIcon },
  ];

  const filteredBlocks = slashMenu.query
    ? SLASH_ITEMS.filter(b => b.label.toLowerCase().includes(slashMenu.query))
    : SLASH_ITEMS;

  if (!editor) return null;

  // "→ Create task" on the bullet / to-do line under the mouse.
  const trackHover = (e: React.MouseEvent) => {
    if (!onCreateTask || !editable) return;
    const target = e.target as HTMLElement;
    if (target.closest('[data-create-task-pill]')) return;
    const li = target.closest('.ProseMirror li') as HTMLElement | null;
    if (!li || !wrapperRef.current) {
      if (hoverLine) { hoverLine.el.classList.remove('note-line-hover'); setHoverLine(null); }
      return;
    }
    if (hoverLine?.el === li) return;
    hoverLine?.el.classList.remove('note-line-hover');
    li.classList.add('note-line-hover');
    const ownText = Array.from(li.children)
      .filter((c) => !/^(UL|OL)$/.test(c.tagName))
      .map((c) => c.textContent ?? '')
      .join(' ')
      .trim();
    const top = li.getBoundingClientRect().top - wrapperRef.current.getBoundingClientRect().top;
    setHoverLine({ top, text: ownText, el: li });
  };
  const clearHover = () => {
    if (hoverLine) { hoverLine.el.classList.remove('note-line-hover'); setHoverLine(null); }
  };

  return (
    <div
      ref={wrapperRef}
      className={cn('relative', className)}
      onMouseMove={trackHover}
      onMouseLeave={clearHover}
    >
      {onCreateTask && hoverLine && hoverLine.text && (
        <button
          type="button"
          data-create-task-pill
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { onCreateTaskRef.current?.(hoverLine.text); clearHover(); }}
          className="absolute right-1.5 z-10 h-5 px-1.5 inline-flex items-center gap-1 rounded-full bg-[hsl(var(--primary-light))] text-[11px] font-medium text-primary hover:bg-primary hover:text-primary-foreground transition-colors"
          style={{ top: hoverLine.top + 3 }}
          data-testid="line-create-task"
        >
          <ArrowRight className="h-3 w-3" />
          Create task
        </button>
      )}
      {/* Hidden file input for image uploads (slash command / floating menu) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFilePicked}
      />

      {showToolbar && editable && (
        <div
          className="sticky top-0 z-20 mb-4 flex flex-wrap items-center gap-0.5 rounded-md border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] p-1"
          role="toolbar"
          aria-label="Formatting"
          data-testid="editor-toolbar"
        >
          {[
            { label: 'Heading', icon: Heading2, on: editor.isActive('heading', { level: 2 }), run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
            { label: 'Bold', icon: Bold, on: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
            { label: 'Bullets', icon: List, on: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
            { label: 'Numbers', icon: ListOrdered, on: editor.isActive('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
            { label: 'Checklist', icon: CheckSquare, on: editor.isActive('taskList'), run: () => editor.chain().focus().toggleTaskList().run() },
            { label: 'Toggle', icon: ChevronRight, on: editor.isActive('details'), run: () => editor.chain().focus().setDetails().run() },
            { label: 'Photo', icon: ImageIcon, on: false, run: openImagePicker },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              aria-pressed={b.on}
              onMouseDown={(e) => e.preventDefault()}
              onClick={b.run}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded px-2 text-xs transition-colors',
                b.on ? 'bg-[hsl(var(--primary-light))] text-primary' : 'text-muted-foreground hover:bg-[hsl(var(--mdt-hover))] hover:text-foreground',
              )}
              data-testid={`editor-toolbar-${b.label.toLowerCase()}`}
            >
              <b.icon className="h-3.5 w-3.5" />
              {b.label}
            </button>
          ))}
        </div>
      )}

      {/* Selection toolbar (Figma "Editor · Floating selection toolbar"):
          a 32px white pill — Text ⌄ | B I U S | Link | → Task. */}
      {bubbleMenu.visible && (
        <div
          className="fixed z-50 flex items-center h-8 px-1 rounded-[8px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] shadow-[0_4px_14px_rgba(44,40,37,0.10)]"
          style={{ left: bubbleMenu.x, top: bubbleMenu.y, transform: 'translate(-50%, -100%)' }}
          onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault(); }}
          data-testid="selection-toolbar"
        >
          {linkEditing !== null ? (
            <input
              autoFocus
              value={linkEditing}
              onChange={(e) => setLinkEditing(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const href = linkEditing.trim();
                  const chain = editor.chain().focus().extendMarkRange('link');
                  if (href) chain.setLink({ href: /^(https?:|mailto:|tel:|\/)/i.test(href) ? href : `https://${href}` }).run();
                  else chain.unsetLink().run();
                  setLinkEditing(null);
                } else if (e.key === 'Escape') {
                  setLinkEditing(null);
                  editor.commands.focus();
                }
              }}
              placeholder="Paste a link, Enter to apply"
              className="h-6 w-56 px-2 text-xs bg-transparent outline-none"
              data-testid="selection-link-input"
            />
          ) : (
            <>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setBlockPickerOpen((v) => !v)}
                  className="h-6 px-1.5 flex items-center gap-0.5 rounded text-xs text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]"
                  data-testid="selection-block-type"
                >
                  {currentBlockLabel(editor)}
                  <ChevronDown className="h-3 w-3" />
                </button>
                {blockPickerOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-40 rounded-[8px] border border-[hsl(var(--sheet-border))] bg-[hsl(var(--sheet))] shadow-lg py-1">
                    {BLOCK_TYPES.filter((b) => b.id !== 'hr' && b.id !== 'toggle').map((bt) => (
                      <button
                        key={bt.id}
                        type="button"
                        onClick={() => { bt.action(editor); setBlockPickerOpen(false); }}
                        className="flex items-center gap-2 w-full px-2.5 py-1 text-xs text-left hover:bg-[hsl(var(--mdt-hover))]"
                      >
                        <bt.icon className="h-3.5 w-3.5 text-muted-foreground" />
                        {bt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <ToolbarDivider />
              <BubbleBtn onClick={() => editor.chain().focus().toggleBold().run()} active={editor.isActive('bold')} title="Bold">
                <Bold className="h-3.5 w-3.5" />
              </BubbleBtn>
              <BubbleBtn onClick={() => editor.chain().focus().toggleItalic().run()} active={editor.isActive('italic')} title="Italic">
                <Italic className="h-3.5 w-3.5" />
              </BubbleBtn>
              <BubbleBtn onClick={() => editor.chain().focus().toggleUnderline().run()} active={editor.isActive('underline')} title="Underline">
                <UnderlineIcon className="h-3.5 w-3.5" />
              </BubbleBtn>
              <BubbleBtn onClick={() => editor.chain().focus().toggleStrike().run()} active={editor.isActive('strike')} title="Strikethrough">
                <Strikethrough className="h-3.5 w-3.5" />
              </BubbleBtn>
              <ToolbarDivider />
              <BubbleBtn
                onClick={() => setLinkEditing((editor.getAttributes('link').href as string | undefined) ?? '')}
                active={editor.isActive('link')}
                title="Link"
              >
                <Link2 className="h-3.5 w-3.5" />
              </BubbleBtn>
              {onCreateTask && (
                <>
                  <ToolbarDivider />
                  <button
                    type="button"
                    onClick={() => {
                      const { from, to } = editor.state.selection;
                      const text = editor.state.doc.textBetween(from, to, ' ').trim();
                      if (text) onCreateTaskRef.current?.(text);
                    }}
                    className="h-6 px-1.5 flex items-center gap-1 rounded text-xs font-medium text-primary hover:bg-[hsl(var(--primary-light))]"
                    data-testid="selection-create-task"
                  >
                    <ArrowRight className="h-3 w-3" />
                    Task
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Floating Menu — shown on empty paragraphs */}
      {showBlockMenu && floatingMenu.visible && (
        <div
          className="fixed z-50 flex items-center gap-0.5 rounded-md border bg-popover shadow-md p-1"
          style={{ left: floatingMenu.x - 8, top: floatingMenu.y, transform: 'translate(-100%, -50%)' }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {BLOCK_TYPES.slice(0, 7).map(bt => (
            <button
              key={bt.id}
              type="button"
              title={bt.label}
              onClick={() => bt.action(editor)}
              className="h-6 w-6 flex items-center justify-center rounded text-muted-foreground hover-elevate active-elevate-2"
            >
              <bt.icon className="h-3.5 w-3.5" />
            </button>
          ))}
          <button
            type="button"
            title="Image"
            onMouseDown={(e) => e.preventDefault()}
            onClick={openImagePicker}
            className="h-6 w-6 flex items-center justify-center rounded text-muted-foreground hover-elevate active-elevate-2"
          >
            <ImageIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Slash command menu */}
      {slashMenu.open && filteredBlocks.length > 0 && (
        <div
          ref={slashMenuRef}
          className="fixed z-50 w-52 rounded-md border bg-popover shadow-lg py-1 text-sm"
          style={{ left: slashMenu.x, top: slashMenu.y }}
        >
          {filteredBlocks.map(bt => (
            <button
              key={bt.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                applySlashCommand(bt);
              }}
              className="flex items-center gap-2 w-full px-3 py-1.5 text-left hover-elevate active-elevate-2"
            >
              <bt.icon className="h-4 w-4 text-muted-foreground shrink-0" />
              <span>{bt.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Editor content */}
      <div className="relative">
        <EditorContent
          editor={editor}
          className={cn(
            '[&_.ProseMirror]:outline-none',
            '[&_.ProseMirror]:min-h-[200px]',
            '[&_.ProseMirror]:break-words',
            '[&_.ProseMirror_h1]:text-2xl [&_.ProseMirror_h1]:font-bold [&_.ProseMirror_h1]:mt-6 [&_.ProseMirror_h1]:mb-2',
            '[&_.ProseMirror_h2]:text-xl [&_.ProseMirror_h2]:font-semibold [&_.ProseMirror_h2]:mt-5 [&_.ProseMirror_h2]:mb-1.5',
            '[&_.ProseMirror_h3]:text-lg [&_.ProseMirror_h3]:font-semibold [&_.ProseMirror_h3]:mt-4 [&_.ProseMirror_h3]:mb-1',
            '[&_.ProseMirror_p]:my-1 [&_.ProseMirror_p]:leading-relaxed',
            '[&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:ml-5 [&_.ProseMirror_ul]:my-1',
            '[&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:ml-5 [&_.ProseMirror_ol]:my-1',
            '[&_.ProseMirror_li]:my-0.5',
            '[&_.ProseMirror_ul[data-type="taskList"]]:list-none [&_.ProseMirror_ul[data-type="taskList"]]:ml-0',
            // To-do rows live in index.css (.ProseMirror ul[data-type="taskList"] > li):
            // this TipTap version writes <li data-checked> WITHOUT data-type="taskItem",
            // so the old li[data-type="taskItem"] rules never matched and every
            // checkbox sat on its own line above its text.
            '[&_.ProseMirror_pre]:bg-muted [&_.ProseMirror_pre]:rounded-md [&_.ProseMirror_pre]:p-3 [&_.ProseMirror_pre]:my-2 [&_.ProseMirror_pre]:text-sm [&_.ProseMirror_pre]:font-mono [&_.ProseMirror_pre]:overflow-x-auto',
            '[&_.ProseMirror_code]:bg-muted [&_.ProseMirror_code]:rounded [&_.ProseMirror_code]:px-1 [&_.ProseMirror_code]:py-0.5 [&_.ProseMirror_code]:text-sm [&_.ProseMirror_code]:font-mono',
            '[&_.ProseMirror_pre_code]:bg-transparent [&_.ProseMirror_pre_code]:p-0',
            '[&_.ProseMirror_blockquote]:border-l-4 [&_.ProseMirror_blockquote]:border-border [&_.ProseMirror_blockquote]:pl-4 [&_.ProseMirror_blockquote]:my-2 [&_.ProseMirror_blockquote]:text-muted-foreground [&_.ProseMirror_blockquote]:italic',
            '[&_.ProseMirror_hr]:border-border [&_.ProseMirror_hr]:my-4',
            '[&_.ProseMirror_img]:max-w-full [&_.ProseMirror_img]:h-auto [&_.ProseMirror_img]:rounded-md [&_.ProseMirror_img]:my-2',
          )}
        />
        {editor?.isEmpty && !isFocused && editable && (
          <p className="absolute top-0 left-0 text-muted-foreground pointer-events-none select-none leading-relaxed">
            {placeholder}
          </p>
        )}
      </div>
    </div>
  );
}

function BubbleBtn({
  onClick,
  active,
  title,
  children,
}: {
  onClick: () => void;
  active: boolean;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onMouseDown={(e) => {
        e.preventDefault();
        onClick();
      }}
      className={cn(
        'h-6 w-6 flex items-center justify-center rounded transition-colors',
        active
          ? 'bg-[hsl(var(--primary-light))] text-primary'
          : 'text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]'
      )}
    >
      {children}
    </button>
  );
}


function ToolbarDivider() {
  return <div className="w-px h-4 bg-[hsl(var(--border))] mx-1" aria-hidden />;
}

function currentBlockLabel(editor: any): string {
  if (editor.isActive('heading', { level: 1 })) return 'Heading 1';
  if (editor.isActive('heading', { level: 2 })) return 'Heading 2';
  if (editor.isActive('heading', { level: 3 })) return 'Heading 3';
  if (editor.isActive('taskList')) return 'To-do';
  if (editor.isActive('bulletList')) return 'Bullets';
  if (editor.isActive('orderedList')) return 'Numbered';
  if (editor.isActive('blockquote')) return 'Quote';
  if (editor.isActive('codeBlock')) return 'Code';
  return 'Text';
}

/**
 * Notion's clipboard HTML → markup our extensions parse.
 *  - to-dos: <ul class="to-do-list"><li><div class="checkbox checkbox-on">… and
 *    plain "[ ] / [x]" bullets → task list items.
 *  - toggles: <details><summary>…</summary>…</details> (often wrapped in
 *    <ul class="toggle"><li>) → Details with its body in a detailsContent div;
 *    a heading inside the summary ("toggle heading") is flattened to its text.
 * Anything else passes through untouched.
 */
export function notionPasteToTiptap(html: string): string {
  if (typeof window === 'undefined' || !/to-do|checkbox|<details|\[[ xX]\]/.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');

  // Toggle lists: unwrap <ul class="toggle"><li><details>.
  doc.querySelectorAll('ul.toggle').forEach((ul) => {
    const frag = doc.createDocumentFragment();
    ul.querySelectorAll(':scope > li').forEach((li) => { while (li.firstChild) frag.appendChild(li.firstChild); });
    ul.replaceWith(frag);
  });
  doc.querySelectorAll('details').forEach((det) => {
    const summary = det.querySelector(':scope > summary');
    if (summary) {
      const h = summary.querySelector('h1,h2,h3,h4');
      if (h) summary.textContent = h.textContent ?? '';
    }
    const body = doc.createElement('div');
    body.setAttribute('data-type', 'detailsContent');
    Array.from(det.childNodes).forEach((n) => { if (n !== summary) body.appendChild(n); });
    if (!body.textContent?.trim() && !body.querySelector('img')) body.innerHTML = '<p></p>';
    det.appendChild(body);
  });

  // To-dos.
  const toTaskItem = (li: Element, checked: boolean, text: string) => {
    const item = doc.createElement('li');
    item.setAttribute('data-type', 'taskItem');
    item.setAttribute('data-checked', checked ? 'true' : 'false');
    const p = doc.createElement('p');
    p.textContent = text.trim();
    item.appendChild(p);
    li.replaceWith(item);
  };
  doc.querySelectorAll('ul').forEach((ul) => {
    const items = Array.from(ul.querySelectorAll(':scope > li'));
    if (!items.length) return;
    const isNotionTodo = ul.classList.contains('to-do-list') || items.every((li) => li.querySelector('.checkbox'));
    const isBracketTodo = items.every((li) => /^\s*\[[ xX]\]/.test(li.textContent ?? ''));
    if (!isNotionTodo && !isBracketTodo) return;
    ul.setAttribute('data-type', 'taskList');
    items.forEach((li) => {
      if (isNotionTodo) {
        const box = li.querySelector('.checkbox');
        const checked = !!box?.classList.contains('checkbox-on') || !!li.querySelector('.to-do-children-checked');
        box?.remove();
        toTaskItem(li, checked, li.textContent ?? '');
      } else {
        const m = /^\s*\[([ xX])\]\s*/.exec(li.textContent ?? '')!;
        toTaskItem(li, m[1].toLowerCase() === 'x', (li.textContent ?? '').slice(m[0].length));
      }
    });
  });
  return doc.body.innerHTML;
}
