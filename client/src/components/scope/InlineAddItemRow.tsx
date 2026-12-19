import { useEffect, useRef, useState } from "react";
import { Circle } from "lucide-react";
import { HAIRLINE } from "./ScopeUI";
import { cn } from "@/lib/utils";

/**
 * A blank row for a new item. Enter saves and leaves a fresh blank row, Esc
 * cancels, leaving it saves what's typed (or cancels when empty).
 */
export function InlineAddItemRow({ stage, onSave, onCancel }: {
  stage: string;
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const slug = stage.toLowerCase().replace(/\s+/g, "-");

  useEffect(() => { input.current?.focus(); }, []);

  return (
    <div className={cn("flex h-10 items-center gap-2 border-b bg-[#F8F5FA] pl-[42px] pr-3 dark:bg-[#2C2832]", HAIRLINE)} data-testid={`inline-add-row-${slug}`}>
      <Circle className="h-4 w-4 shrink-0 text-muted-foreground/40" />
      <input
        ref={input}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const t = value.trim();
            if (!t) return onCancel();
            onSave(t);
            setValue("");
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelled.current = true;
            onCancel();
          }
        }}
        onBlur={() => {
          if (cancelled.current) return;
          const t = value.trim();
          if (t) { onSave(t); setValue(""); }
          onCancel();
        }}
        placeholder="Item name (Enter to save, Esc to cancel)"
        aria-label={`New item in ${stage}`}
        className="h-7 min-w-0 flex-1 bg-transparent text-base md:text-[12.5px] font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground"
        data-testid={`input-inline-add-${slug}`}
      />
    </div>
  );
}

export default InlineAddItemRow;
