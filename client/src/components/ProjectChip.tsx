import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** The fallback ProjectIcon uses when a project has no colour of its own. */
const DEFAULT_PROJECT_COLOR = "#3b82f6";

/**
 * A small chip naming which job a row belongs to, in that project's own
 * colour — the colour of its square in the sidebar and the Minutes Project
 * column. A tint of the colour behind, the colour darkened (light mode) or
 * lightened (dark mode) for the text, so any project colour stays readable.
 * Items with no project get a neutral "Business" chip. The chip is as wide
 * as its name; it only cuts the name off when the row runs out of room.
 */
export function ProjectChip({
  name,
  color,
  business = false,
  className,
  "data-testid": testId,
}: {
  name: string;
  color?: string | null;
  /** The business's own item: neutral chip, no project colour. */
  business?: boolean;
  className?: string;
  "data-testid"?: string;
}) {
  const style = business ? undefined : ({ "--chip": color || DEFAULT_PROJECT_COLOR } as CSSProperties);
  return (
    <span
      className={cn(
        "inline-flex items-center min-w-[3.25rem] max-w-full h-[18px] px-1.5 rounded text-[10.5px] leading-[18px] font-medium align-middle",
        business
          ? "bg-muted text-muted-foreground"
          : "bg-[color-mix(in_srgb,var(--chip)_14%,transparent)] text-[color-mix(in_srgb,var(--chip)_62%,black)] dark:bg-[color-mix(in_srgb,var(--chip)_24%,transparent)] dark:text-[color-mix(in_srgb,var(--chip)_55%,white)]",
        className,
      )}
      style={style}
      title={name}
      data-testid={testId ?? "project-chip"}
    >
      <span className="truncate">{name}</span>
    </span>
  );
}
