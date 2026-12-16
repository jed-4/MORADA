/**
 * Round 6 §4: a group's Description cell — select, then open.
 *
 * One click selects the cell (1px #87749A inset ring flush to its edges,
 * #F7F4FA / dark #2F2A35). A second click or Enter opens ONE rich-text editor
 * anchored to the cell's top-left: 420px+ wide, grows to 320px then scrolls,
 * white sheet, #E5E2DC border, 8px radius, soft shadow. Click-away or
 * ⌘/Ctrl+Enter saves (sanitised HTML, only when it changed); Esc cancels.
 * Read-only: the cell still selects but never opens.
 */
import { useEffect, useRef, useState } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { htmlToLinesText } from "@shared/notePreview";
import { cleanDescriptionHtml, toEditorHtml } from "@/lib/descriptionHtml";
import { DescriptionEditor } from "./DescriptionEditor";

export const GROUP_DESC_ACTIVE =
  "shadow-[inset_0_0_0_1px_#87749A] bg-[#F7F4FA] dark:bg-[#2F2A35]";

export function GroupDescriptionCell({
  groupId,
  html,
  canEdit,
  className,
  onSave,
}: {
  groupId: string;
  html: string | null | undefined;
  canEdit: boolean;
  /** The grid column's own cell classes (padding, width). */
  className: string;
  onSave: (html: string) => void;
}) {
  const [active, setActive] = useState(false);
  const [open, setOpen] = useState(false);
  const cellRef = useRef<HTMLDivElement>(null);
  const draft = useRef<string | null>(null);
  const cancelled = useRef(false);
  const stored = cleanDescriptionHtml(toEditorHtml(html ?? ""));
  const preview = htmlToLinesText(html ?? "").replace(/\n/g, " · ");

  // A press anywhere else drops the selection (the editor's own press doesn't).
  useEffect(() => {
    if (!active || open) return;
    const onDown = (e: PointerEvent) => {
      if (!cellRef.current?.contains(e.target as Node)) setActive(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [active, open]);

  const openEditor = () => {
    if (!canEdit) return;
    draft.current = null;
    cancelled.current = false;
    setOpen(true);
  };

  const close = (save: boolean) => {
    if (save && !cancelled.current && draft.current !== null && draft.current !== stored) {
      onSave(draft.current);
    }
    cancelled.current = true;
    setOpen(false);
    // Back to the selected cell, so Enter re-opens and arrows carry on.
    requestAnimationFrame(() => cellRef.current?.focus());
  };

  return (
    <Popover open={open} onOpenChange={(next) => { if (!next) close(true); }}>
      <PopoverAnchor asChild>
        <div
          ref={cellRef}
          role="gridcell"
          tabIndex={0}
          aria-selected={active}
          className={cn(className, "outline-none", (active || open) && GROUP_DESC_ACTIVE)}
          onClick={(e) => {
            e.stopPropagation();
            if (!active) setActive(true);
            else openEditor();
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && active && !open) {
              e.preventDefault();
              e.stopPropagation();
              openEditor();
            }
            if (e.key === "Escape" && active && !open) setActive(false);
          }}
          onBlur={(e) => {
            if (!open && !cellRef.current?.contains(e.relatedTarget as Node)) setActive(false);
          }}
          data-testid={`group-description-${groupId}`}
          data-active={active ? "true" : "false"}
        >
          <div className="truncate w-full min-w-0 text-xs text-muted-foreground font-normal" title={preview || undefined}>
            {preview || (canEdit && (
              // r7 C5: an empty cell said nothing, so the column read as gone.
              <span
                className={cn("italic text-[#A39E98] transition-opacity", active || open ? "opacity-100" : "opacity-0 group-hover/ghead:opacity-100")}
                data-testid={`group-description-empty-${groupId}`}
              >
                Add a description…
              </span>
            ))}
          </div>
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={-(cellRef.current?.offsetHeight ?? 36)}
        avoidCollisions={false}
        className="min-w-[420px] w-auto max-w-[560px] p-0 rounded-[8px] border border-[#E5E2DC] dark:border-[#36332F] bg-white dark:bg-[#252321] shadow-[0_8px_24px_rgba(44,40,37,0.12)]"
        onOpenAutoFocus={(e) => e.preventDefault()}
        // Radix sees Esc before the editor does; Esc cancels, never saves.
        onEscapeKeyDown={(e) => { e.preventDefault(); cancelled.current = true; close(false); }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        data-panel-keep-open
        data-testid={`group-description-editor-${groupId}`}
      >
        <div className="max-h-[320px] overflow-y-auto">
          <DescriptionEditor
            value={html ?? ""}
            sheet
            autoFocus
            onCommit={() => { /* saved on close */ }}
            onUpdate={(h) => { draft.current = h; }}
            onSubmit={() => close(true)}
            onCancel={() => { cancelled.current = true; close(false); }}
            testId={`group-description-input-${groupId}`}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
