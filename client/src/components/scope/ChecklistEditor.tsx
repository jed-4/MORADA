import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ChecklistItem } from "./types";
import { ChecklistLines, type ChecklistScope } from "./ChecklistLines";

interface ChecklistEditorProps {
  /** Item id, for test ids and the drag context. */
  itemId: string;
  lines: ChecklistItem[];
  /** "project": lines tick. "template": no done state (templates never tick). */
  scope: ChecklistScope;
  /** Called with the whole list after any add / tick / reorder / delete. */
  onChange: (lines: ChecklistItem[]) => void;
  /** Phone: tall rows and big tick boxes. */
  large?: boolean;
}

/**
 * A checklist's lines plus the "Add checklist item" row. The one editor for
 * both the project Scope page and the scope template editor.
 */
export function ChecklistEditor({ itemId, lines, scope, onChange, large = false }: ChecklistEditorProps) {
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);

  const add = () => {
    const t = text.trim();
    if (!t) return;
    onChange([...lines, { id: crypto.randomUUID(), text: t, completed: false }]);
    setText("");
  };

  return (
    <>
      {lines.length === 0 && scope === "template" && (
        <p className="text-xs text-muted-foreground py-0.5">No lines yet — an empty checklist is fine.</p>
      )}
      <ChecklistLines
        scopeItemId={itemId}
        lines={lines}
        scope={scope}
        onToggle={(id) => onChange(lines.map((l) => (l.id === id ? { ...l, completed: !l.completed } : l)))}
        onDelete={(id) => onChange(lines.filter((l) => l.id !== id))}
        onReorder={onChange}
        large={large}
        editing={!large || editing}
      />
      <div className="flex items-center gap-2 mt-1">
        <Plus className="h-4 w-4 text-muted-foreground" />
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Add checklist item..."
          className="flex-1 min-w-0 h-7 text-base md:text-xs bg-transparent border-0 focus:outline-none focus:ring-1 focus:ring-primary/30 rounded px-2"
          data-testid={`input-new-checklist-item-${itemId}`}
        />
        <Button
          size="sm"
          variant="ghost"
          onClick={add}
          disabled={!text.trim()}
          className={text.trim() ? "h-6" : "hidden"}
          data-testid={`button-add-checklist-item-${itemId}`}
        >
          Add
        </Button>
        {large && lines.length > 0 && !text.trim() && (
          <button type="button" className="h-10 shrink-0 px-2 text-[13px] font-medium text-primary" onClick={() => setEditing(!editing)} aria-pressed={editing} data-testid={`button-edit-checklist-${itemId}`}>
            {editing ? "Done" : "Edit list"}
          </button>
        )}
      </div>
    </>
  );
}
