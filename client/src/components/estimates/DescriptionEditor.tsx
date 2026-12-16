/**
 * The side panel's Description / scope box (round 5 §8): a small rich-text
 * editor — bold, italic, bullet list, line breaks. It shows the stored HTML
 * as formatted text (never raw tags or &amp;) and saves sanitised HTML when
 * focus leaves it. Read-only on a locked / archived estimate.
 */
import { useEffect, useRef } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Italic, List } from "lucide-react";
import { cn } from "@/lib/utils";
import { cleanDescriptionHtml, toEditorHtml } from "@/lib/descriptionHtml";

const extensions = [
  StarterKit.configure({
    heading: false,
    blockquote: false,
    codeBlock: false,
    code: false,
    horizontalRule: false,
    orderedList: false,
    strike: false,
    underline: false,
    link: false,
  } as any),
];

export function DescriptionEditor({
  value,
  disabled,
  failed,
  onCommit,
  testId,
  autoFocus,
  sheet,
  onUpdate,
  onSubmit,
  onCancel,
  bare,
  ariaLabel,
  placeholder,
  onEnter,
  onTab,
}: {
  value: string;
  disabled?: boolean;
  failed?: boolean;
  /** Sanitised HTML ("" when empty), on blur, only when it changed. */
  onCommit: (html: string) => void;
  testId: string;
  /** Round 6 §4: the group description editor opens focused, caret at the end. */
  autoFocus?: boolean;
  /** Round 6 §4: drawn on a white sheet (no own border / tint). */
  sheet?: boolean;
  /** Every change, sanitised — for a caller that saves on its own close. */
  onUpdate?: (html: string) => void;
  /** ⌘/Ctrl+Enter. */
  onSubmit?: () => void;
  /** Esc (after the text is put back). */
  onCancel?: () => void;
  /** In a table cell: no toolbar (⌘B / ⌘I still work), no box, no min height. */
  bare?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  /** Round 8 fast entry: plain Enter (Shift+Enter still makes a new line). */
  onEnter?: () => void;
  /** Round 8 fast entry: Tab / Shift+Tab. */
  onTab?: (back: boolean) => void;
}) {
  const saved = useRef(cleanDescriptionHtml(toEditorHtml(value)));
  const cbRef = useRef({ onSubmit, onCancel, onUpdate, autoFocus, onEnter, onTab });
  cbRef.current = { onSubmit, onCancel, onUpdate, autoFocus, onEnter, onTab };
  const editor = useEditor({
    extensions,
    content: toEditorHtml(value),
    editable: !disabled,
    editorProps: {
      attributes: {
        class: bare
          ? "rich-text min-h-[20px] px-0 py-0 text-[13px] leading-snug focus:outline-none"
          : "rich-text min-h-[64px] px-2 py-1.5 text-[13px] leading-snug focus:outline-none",
        "data-testid": testId,
        "aria-label": ariaLabel ?? "Description / scope",
        ...(placeholder ? { "data-placeholder": placeholder } : {}),
      },
      handleKeyDown: (_view, e) => {
        // Esc puts it back and leaves (the panel's Esc then closes the panel).
        if (e.key === "Escape") {
          editorRef.current?.commands.setContent(toEditorHtml(value));
          (editorRef.current?.view.dom as HTMLElement | undefined)?.blur();
          cbRef.current.onCancel?.();
          return true;
        }
        if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && cbRef.current.onEnter) {
          e.preventDefault();
          cbRef.current.onEnter();
          return true;
        }
        if (e.key === "Tab" && cbRef.current.onTab) {
          e.preventDefault();
          cbRef.current.onTab(e.shiftKey);
          return true;
        }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && cbRef.current.onSubmit) {
          cbRef.current.onSubmit();
          return true;
        }
        return false;
      },
    },
    // The baseline is what the editor itself makes of the stored value, so
    // focusing and leaving without typing never writes (TipTap turns <b> into
    // <strong>, drops spans…).
    onCreate: ({ editor: ed }) => {
      saved.current = cleanDescriptionHtml(ed.getHTML());
      if (cbRef.current.autoFocus) ed.commands.focus("end");
    },
    onUpdate: ({ editor: ed }) => { cbRef.current.onUpdate?.(cleanDescriptionHtml(ed.getHTML())); },
    onBlur: ({ editor: ed }) => {
      const html = cleanDescriptionHtml(ed.getHTML());
      if (html !== saved.current) {
        saved.current = html;
        onCommit(html);
      }
    },
  });
  const editorRef = useRef(editor);
  editorRef.current = editor;

  // Another line, or a save from elsewhere: show the new value unless typing.
  useEffect(() => {
    if (!editor || editor.isFocused) return;
    editor.commands.setContent(toEditorHtml(value), { emitUpdate: false } as any);
    saved.current = cleanDescriptionHtml(editor.getHTML());
  }, [value, editor]);
  useEffect(() => { editor?.setEditable(!disabled); }, [disabled, editor]);

  const btn = (active: boolean) =>
    cn("h-6 w-6 inline-flex items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40",
      active && "bg-muted text-foreground");

  return (
    <div
      className={cn(
        sheet || bare
          ? "bg-transparent"
          : "rounded border border-[#E5E2DC] dark:border-[#36332F] bg-muted/30 focus-within:ring-1 focus-within:ring-primary/40",
        disabled && "cursor-not-allowed opacity-80",
        failed && "ring-1 ring-destructive",
      )}
    >
      {!disabled && !bare && (
        <div className="flex items-center gap-0.5 border-b border-[#EFECE7] dark:border-[#36332F] px-1 py-0.5" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className={btn(!!editor?.isActive("bold"))} onClick={() => editor?.chain().focus().toggleBold().run()} aria-label="Bold" title="Bold (⌘B)" data-testid={`${testId}-bold`}>
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button type="button" className={btn(!!editor?.isActive("italic"))} onClick={() => editor?.chain().focus().toggleItalic().run()} aria-label="Italic" title="Italic (⌘I)" data-testid={`${testId}-italic`}>
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button type="button" className={btn(!!editor?.isActive("bulletList"))} onClick={() => editor?.chain().focus().toggleBulletList().run()} aria-label="Bullet list" title="Bullet list" data-testid={`${testId}-bullets`}>
            <List className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
