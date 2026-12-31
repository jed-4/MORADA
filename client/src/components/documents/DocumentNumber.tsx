import { useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useNextNumber, useNumberCheck } from "@/lib/documentNumbers";
import { cn } from "@/lib/utils";
import { displayNumber, type DocumentType } from "@shared/documentNumbers";
import { JobNumberNotice } from "./JobNumberPrompt";

const pencil = "inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground";

/** A document's number: one unbroken string, digits lined up. */
export function NumberText({ children, className, ...rest }: { children: string | null | undefined; className?: string } & Omit<React.HTMLAttributes<HTMLSpanElement>, "children">) {
  return <span className={cn("whitespace-nowrap tabular-nums", className)} {...rest}>{displayNumber(children)}</span>;
}

/**
 * The pencil beside a draft's number. Checks for duplicates as you type. The
 * server refuses it once the document is past Draft, so only show it on drafts.
 */
export function NumberOverrideButton({ type, id, number, invalidate, onChanged }: {
  type: DocumentType;
  id: string;
  number: string | null | undefined;
  /** Query keys that show this document. */
  invalidate: unknown[][];
  onChanged?: (number: string) => void;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const same = displayNumber(value) === displayNumber(number);
  const check = useNumberCheck(type, open && !same ? value : "", id);

  const save = async () => {
    if (same) return setOpen(false);
    if (!check.ok || saving) return;
    setSaving(true);
    try {
      const saved = await apiRequest(`/api/document-numbers/${type}/${id}`, "PATCH", { number: value });
      invalidate.forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
      onChanged?.(saved.number);
      setOpen(false);
      toast({ title: `Number changed to ${saved.number}` });
    } catch (e: any) {
      toast({ title: "Number not changed", description: e?.payload?.error ?? "Please try again.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setValue(displayNumber(number)); }}>
      <PopoverTrigger asChild>
        <button type="button" className={pencil} title="Override number" aria-label="Override number" data-testid="button-override-number">
          <Pencil className="h-3 w-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 space-y-2">
        <p className="text-xs font-medium">Override number</p>
        <div className="flex items-center gap-1.5">
          <Input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }}
            className="h-8 tabular-nums"
            aria-invalid={!!check.problem}
            data-testid="input-override-number"
          />
          <button
            type="button" onClick={() => void save()} disabled={saving || (!same && !check.ok)} aria-label="Save number"
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-50"
            data-testid="button-save-number"
          >
            <Check className="h-4 w-4" />
          </button>
        </div>
        <p className={cn("min-h-4 text-xs", check.problem ? "text-destructive" : "text-muted-foreground")} role="status" data-testid="text-number-check">
          {check.problem ?? (check.checking ? "Checking…" : same ? "Only drafts can be renumbered." : check.ok ? "Not used yet." : "Enter a number.")}
        </p>
      </PopoverContent>
    </Popover>
  );
}

/**
 * On a create form: the number the document will get, with the pencil to type
 * another. `override` null = automatic. Nothing is taken until it is saved.
 */
export function NewDocumentNumber({ type, projectId, override, onOverride, canOverride = true, className }: {
  type: DocumentType;
  projectId: string | null | undefined;
  override: string | null;
  onOverride?: (value: string | null) => void;
  canOverride?: boolean;
  className?: string;
}) {
  const { number, blocked } = useNextNumber(type, projectId);
  const check = useNumberCheck(type, override ?? "");
  if (blocked) return <JobNumberNotice block={blocked} />;
  if (override === null) {
    return (
      <span className={cn("inline-flex items-center gap-1 text-sm", className)}>
        <NumberText className="text-foreground" data-testid="text-next-number">{number ?? "Given on save"}</NumberText>
        {canOverride && onOverride && number && (
          <button type="button" className={pencil} onClick={() => onOverride(number)} title="Override number" aria-label="Override number" data-testid="button-override-number">
            <Pencil className="h-3 w-3" />
          </button>
        )}
      </span>
    );
  }
  return (
    <span className={cn("block space-y-1", className)}>
      <span className="flex items-center gap-1">
        <Input
          autoFocus value={override} onChange={(e) => onOverride?.(e.target.value)}
          className="h-7 min-w-0 text-xs tabular-nums" aria-invalid={!!check.problem} data-testid="input-override-number"
        />
        <button type="button" className={pencil} onClick={() => onOverride?.(null)} title="Use the automatic number" aria-label="Use the automatic number" data-testid="button-automatic-number">
          <X className="h-3 w-3" />
        </button>
      </span>
      {check.problem && <span className="block text-xs text-destructive" role="status" data-testid="text-number-check">{check.problem}</span>}
    </span>
  );
}
