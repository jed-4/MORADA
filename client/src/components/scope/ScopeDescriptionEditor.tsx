import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Italic, List, ListOrdered, Underline } from "lucide-react";
import { cn } from "@/lib/utils";
import { descriptionHtml } from "./scopeText";

const SAVE_AFTER_MS = 700;

/** A description with nothing typed in it is saved as empty, not as "<p></p>". */
const cleanHtml = (html: string, empty: boolean) => (empty ? "" : html);

/**
 * The drawer's description box. Formatting buttons sit in the label row and
 * only show while you're typing, so the box itself holds nothing but text.
 * Saves shortly after you stop, when you leave it, and when the drawer closes;
 * opening it saves nothing.
 */
export function ScopeDescriptionEditor({ value, onSave, onDirty, placeholder }: {
  value: string | null | undefined;
  onSave: (html: string) => void;
  /** Typed but not sent yet. */
  onDirty: (dirty: boolean) => void;
  placeholder: string;
}) {
  const [focused, setFocused] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const waiting = useRef<string | null>(null);
  const save = useRef(onSave);
  save.current = onSave;
  const dirty = useRef(onDirty);
  dirty.current = onDirty;

  const flush = useRef(() => {
    clearTimeout(timer.current);
    if (waiting.current === null) return;
    const html = waiting.current;
    waiting.current = null;
    save.current(html);
    dirty.current(false);
  }).current;

  const editor = useEditor({
    // StarterKit already brings underline; adding it again is what warned
    // "Duplicate extension names found".
    extensions: [StarterKit.configure({ link: { openOnClick: false } })],
    content: descriptionHtml(value),
    editorProps: {
      attributes: {
        class: "rich-text min-h-[120px] px-3 py-2.5 text-base leading-6 md:text-[12.5px] md:leading-5 text-foreground outline-none break-words",
        "aria-label": "Description",
        "data-testid": "detail-description",
      },
    },
    onUpdate: ({ editor: ed }) => {
      waiting.current = cleanHtml(ed.getHTML(), ed.isEmpty);
      dirty.current(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_AFTER_MS);
    },
    onFocus: () => setFocused(true),
    onBlur: () => { setFocused(false); flush(); },
  });

  useEffect(() => flush, [flush]);

  const on = useEditorState({
    editor,
    selector: ({ editor: ed }) => ed ? {
      bold: ed.isActive("bold"),
      italic: ed.isActive("italic"),
      underline: ed.isActive("underline"),
      bullets: ed.isActive("bulletList"),
      numbers: ed.isActive("orderedList"),
      empty: ed.isEmpty,
    } : null,
  });

  const buttons = [
    { id: "bold", label: "Bold", icon: Bold, active: on?.bold, run: () => editor?.chain().focus().toggleBold().run() },
    { id: "italic", label: "Italic", icon: Italic, active: on?.italic, run: () => editor?.chain().focus().toggleItalic().run() },
    { id: "underline", label: "Underline", icon: Underline, active: on?.underline, run: () => editor?.chain().focus().toggleUnderline().run() },
    { id: "bullet", label: "Bullets", icon: List, active: on?.bullets, run: () => editor?.chain().focus().toggleBulletList().run() },
    { id: "ordered", label: "Numbers", icon: ListOrdered, active: on?.numbers, run: () => editor?.chain().focus().toggleOrderedList().run() },
  ];

  return (
    <div>
      <div className="mb-1.5 flex h-6 items-center justify-between">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#898680] dark:text-[#A39E98]">Description</span>
        <div className={cn("flex items-center gap-0.5 transition-opacity", focused ? "opacity-100" : "pointer-events-none opacity-0")} aria-hidden={!focused} data-testid="detail-format-bar">
          {buttons.map((b) => (
            <button
              key={b.id}
              type="button"
              tabIndex={-1}
              // Keep the cursor and selection in the text.
              onMouseDown={(e) => { e.preventDefault(); b.run(); }}
              aria-label={b.label}
              aria-pressed={!!b.active}
              title={b.label}
              className={cn("flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]", b.active && "bg-[#F3EFF7] text-[#68547D] dark:bg-[#3A3344] dark:text-[#C9B8DC]")}
              data-testid={`detail-toolbar-${b.id}`}
            >
              <b.icon className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
      </div>
      <div className="relative cursor-text rounded-lg border border-transparent bg-[#F9F6F1] transition-colors hover:border-[#DAD4CA] focus-within:border-[#87749A]/60 hover:focus-within:border-[#87749A]/60 dark:bg-white/5 dark:hover:border-white/20" data-testid="detail-tiptap-editor">
        {on?.empty && <span className="pointer-events-none absolute left-3 top-2.5 text-base leading-6 md:text-[12.5px] md:leading-5 text-muted-foreground/70">{placeholder}</span>}
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
