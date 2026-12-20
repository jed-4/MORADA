import { useEffect, useRef, useState } from "react";
import { HAIRLINE, TickMark } from "./ScopeUI";
import { cn } from "@/lib/utils";

/**
 * A blank row for a new item. Enter saves and leaves a fresh blank row, Esc
 * cancels, leaving it saves what's typed (or cancels when empty). The type stays
 * for the next one, so several POs can be typed in a row.
 */
export function InlineAddItemRow({ stage, kind, typeOptions, onSave, onCancel }: {
  stage: string;
  /** Matches the rows around it: a circle on a project, a square on a template. */
  kind: "done" | "select";
  typeOptions: { value: string; label: string }[];
  onSave: (title: string, itemType: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const [type, setType] = useState(typeOptions.find((t) => t.value === "scope")?.value ?? typeOptions[0]?.value ?? "scope");
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const slug = stage.toLowerCase().replace(/\s+/g, "-");

  useEffect(() => { input.current?.focus(); }, []);

  return (
    <div className={cn("flex h-10 items-center gap-2 border-b bg-[#F8F5FA] pl-4 pr-3 dark:bg-[#2C2832] md:pl-[42px]", HAIRLINE)}
      onBlur={(e) => {
        // Moving to the type keeps the row open.
        if (cancelled.current || e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        const t = value.trim();
        if (t) { onSave(t, type); setValue(""); }
        onCancel();
      }}
      data-testid={`inline-add-row-${slug}`}>
      <TickMark kind={kind} on={false} className="h-4 w-4 opacity-60" />
      <input
        ref={input}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const t = value.trim();
            if (!t) return onCancel();
            onSave(t, type);
            setValue("");
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelled.current = true;
            onCancel();
          }
        }}
        placeholder="Item name (Enter to save, Esc to cancel)"
        aria-label={`New item in ${stage}`}
        className="h-7 min-w-0 flex-1 bg-transparent text-base md:text-[12.5px] font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground"
        data-testid={`input-inline-add-${slug}`}
      />
      <select
        value={type}
        onChange={(e) => { setType(e.target.value); input.current?.focus(); }}
        aria-label="Item type"
        className="h-7 shrink-0 cursor-pointer rounded border border-transparent bg-transparent px-1 text-base text-muted-foreground outline-none hover:border-border focus-visible:border-border md:text-[11.5px]"
        data-testid={`select-inline-type-${slug}`}
      >
        {typeOptions.map((t) => <option key={t.value} value={t.value} className="bg-background text-foreground">{t.label}</option>)}
      </select>
    </div>
  );
}

export default InlineAddItemRow;
