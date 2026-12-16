/**
 * Estimates round 8 (Figma 209-9758 / 209-12269): the two chips at the top
 * right of a Details or Labour category — status and Required. One component
 * for both tabs (this is Labour's old status button, lifted out).
 */
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const CHIP = "inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px]";

/**
 * "● Not complete" (muted dot) / "✓ Complete" (green). Pass onClick to make it
 * a button (Labour sets it by hand); without it, it's a label (Details works it
 * out from Done).
 */
export function CategoryStatusChip({ complete, label, onClick, disabled, title, testId }: {
  complete: boolean;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  testId?: string;
}) {
  const body = (
    <>
      {complete
        ? <Check className="h-3 w-3" aria-hidden />
        : <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[#A39E98]" />}
      {label}
    </>
  );
  const cls = cn(
    CHIP,
    complete
      ? "bg-[#E4F0E9] text-[#3B8160] dark:bg-[#1F3329] dark:text-[#7FC29C]"
      : "bg-muted text-muted-foreground",
  );
  if (!onClick) return <span className={cls} title={title} data-testid={testId} data-complete={complete || undefined}>{body}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(cls, !disabled && "hover:brightness-95", disabled && "cursor-default")}
      data-testid={testId}
      data-complete={complete || undefined}
    >
      {body}
    </button>
  );
}

/**
 * One chip that switches between Required and Not required (small chevron).
 * Read-only (locked / archived / no edit rights): the same chip, no menu.
 */
export function CategoryRequiredChip({ required, onChange, readOnly, readOnlyReason, requiredLabel = "Required", testId }: {
  required: boolean;
  onChange: (required: boolean) => void;
  readOnly?: boolean;
  /** Tooltip when read-only, e.g. "Estimate is locked". */
  readOnlyReason?: string;
  requiredLabel?: string;
  testId?: string;
}) {
  const label = required ? requiredLabel : `Not ${requiredLabel.toLowerCase()}`;
  const cls = cn(
    CHIP,
    required
      ? "bg-[hsl(var(--primary-light))] text-primary dark:bg-[#2E2A33] dark:text-[#B9A8CC]"
      : "bg-muted text-muted-foreground",
  );
  if (readOnly) {
    const chip = <span className={cls} data-testid={testId} data-required={required ? "true" : "false"} aria-readonly>{label}</span>;
    return readOnlyReason ? (
      <Tooltip>
        <TooltipTrigger asChild>{chip}</TooltipTrigger>
        <TooltipContent side="bottom">{readOnlyReason}</TooltipContent>
      </Tooltip>
    ) : chip;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(cls, "hover:brightness-95")} data-testid={testId} data-required={required ? "true" : "false"}>
          {label}
          <ChevronDown className="h-3 w-3 opacity-70" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem className="gap-2 text-xs" onSelect={() => onChange(true)} data-testid={testId ? `${testId}-required` : undefined}>
          <Check className={cn("h-3.5 w-3.5", !required && "invisible")} /> {requiredLabel}
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 text-xs" onSelect={() => onChange(false)} data-testid={testId ? `${testId}-not-required` : undefined}>
          <Check className={cn("h-3.5 w-3.5", required && "invisible")} /> Not {requiredLabel.toLowerCase()}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The read-only line under the toolbar (E3): archived says so, with no unlock hint. */
export function readOnlyLineText(reason: "locked" | "archived" | null | undefined): string {
  return reason === "archived" ? "Archived · read-only" : "Locked — unlock to edit";
}
