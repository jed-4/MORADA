/** Small pieces the Morada table and its cells share. Colours come from the `.mdt` tokens in index.css. */
import { usePageCrumbs } from "@/components/layout/PageFrame";
import { cn } from "@/lib/utils";

/** A pale dash for an empty value. */
export function Dash() {
  return <span className="text-[hsl(var(--mdt-faint))]" aria-label="None">—</span>;
}

/** The live on/off switch: green when on, grey when off. */
export function MoradaSwitch({
  checked, onChange, disabled, label, size = "sm", testId, tone = "on",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  size?: "sm" | "md";
  testId?: string;
  /** "on" = green (a live on/off), "primary" = plum (a display setting, e.g. Properties). */
  tone?: "on" | "primary";
}) {
  const md = size === "md";
  const onBg = tone === "primary" ? "bg-primary" : "bg-[hsl(var(--mdt-on))]";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      data-testid={testId}
      onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
      className={cn(
        "relative inline-flex flex-shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 disabled:cursor-not-allowed disabled:opacity-50",
        md ? "h-5 w-9" : "h-4 w-7",
        checked ? onBg : "bg-[hsl(var(--mdt-off))]",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block rounded-full bg-white shadow-sm transition-transform",
          md ? "h-4 w-4" : "h-3 w-3",
          checked ? (md ? "translate-x-[18px]" : "translate-x-[14px]") : "translate-x-0.5",
        )}
      />
    </button>
  );
}

/** A tinted pill, e.g. a group header or an exception value. `color` is any CSS colour; leave out for neutral. */
export function TonePill({ color, children, caps = false, className }: {
  color?: string;
  children: React.ReactNode;
  caps?: boolean;
  className?: string;
}) {
  const style = color
    ? { backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)`, color: `color-mix(in srgb, ${color} 72%, hsl(var(--foreground)))` }
    : undefined;
  return (
    <span
      className={cn(
        "inline-flex items-center h-5 px-2 rounded text-[11px] font-medium whitespace-nowrap",
        caps && "uppercase tracking-[0.06em] font-semibold",
        !color && "bg-muted text-muted-foreground",
        className,
      )}
      style={style}
    >
      {children}
    </span>
  );
}

const AVATAR_HUES = [270, 184, 11, 147, 42, 220, 330];
function hueFor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length];
}
export const initialsOf = (name: string) =>
  name.split(/\s+/).filter(Boolean).map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "?";

/** A 20px tinted initials circle; warm grey when `neutral` (Tasks, where colour means status or project). */
export function InitialsAvatar({ name, size = 20, neutral }: { name: string; size?: number; neutral?: boolean }) {
  const hue = hueFor(name);
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-full flex-shrink-0 font-semibold",
        neutral && "border border-[#E5E2DC] bg-[#F2EFE9] text-[#6B6561] dark:border-[#4A4540] dark:bg-[#38342F] dark:text-[#B5AFA8]",
      )}
      style={{
        width: size, height: size, fontSize: Math.round(size * 0.42),
        ...(neutral ? {} : { backgroundColor: `hsl(${hue} 40% 92%)`, color: `hsl(${hue} 35% 35%)` }),
      }}
      aria-hidden
    >
      {initialsOf(name)}
    </span>
  );
}

/**
 * Sets the page's breadcrumb in the PageFrame strip (last crumb = title). It
 * draws nothing itself: the frame shows the breadcrumb above the sheet, and
 * the page's PageToolbar is the first thing in the sheet. count / subtitle
 * are no longer shown (the view tabs carry counts).
 */
export function MoradaPageHeader({ crumbs = [], title }: {
  /** Parent pages, e.g. [{ label: "Settings", href: "/settings" }]. */
  crumbs?: { label: string; href?: string }[];
  title: string;
  count?: number;
  countTitle?: string;
  subtitle?: React.ReactNode;
}) {
  usePageCrumbs([...crumbs, { label: title }]);
  return null;
}

/** The small bordered pill the hover actions use (Open, Run…). */
export const HOVER_PILL =
  "inline-flex items-center gap-1 h-6 px-2 rounded-md border border-border bg-card text-xs text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]";
