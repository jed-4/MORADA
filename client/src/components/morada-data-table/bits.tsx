/** Small pieces the Morada table and its cells share. Colours come from the `.mdt` tokens in index.css. */
import { Link } from "wouter";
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

/** A 20px tinted initials circle. */
export function InitialsAvatar({ name, size = 20 }: { name: string; size?: number }) {
  const hue = hueFor(name);
  return (
    <span
      className="inline-flex items-center justify-center rounded-full flex-shrink-0 font-semibold"
      style={{
        width: size, height: size, fontSize: Math.round(size * 0.42),
        backgroundColor: `hsl(${hue} 40% 92%)`, color: `hsl(${hue} 35% 35%)`,
      }}
      aria-hidden
    >
      {initialsOf(name)}
    </span>
  );
}

/**
 * The page header every MoradaDataTable page uses: breadcrumb, big title, a
 * count chip and a one-line note (the note hides on phones).
 */
export function MoradaPageHeader({ crumbs = [], title, count, countTitle, subtitle, right }: {
  /** Parent pages, e.g. [{ label: "Settings", href: "/settings" }]. */
  crumbs?: { label: string; href?: string }[];
  title: string;
  count?: number;
  countTitle?: string;
  subtitle?: React.ReactNode;
  /** Anything that sits on the title line, right-aligned (rare). */
  right?: React.ReactNode;
}) {
  return (
    <header className="flex-shrink-0 px-4 md:px-8 pt-5 md:pt-7 pb-3">
      {crumbs.length > 0 && (
        <nav className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-label="Breadcrumb" data-testid="breadcrumbs">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1.5">
              {c.href ? <Link href={c.href} className="hover:text-foreground">{c.label}</Link> : <span>{c.label}</span>}
              <span className="text-muted-foreground/50">/</span>
            </span>
          ))}
          <span>{title}</span>
        </nav>
      )}
      <div className={cn("flex items-center gap-2.5", crumbs.length > 0 && "mt-2")}>
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-foreground" data-testid="text-page-title">
          {title}
        </h1>
        {count !== undefined && (
          <span
            className="inline-flex items-center h-5 px-1.5 rounded bg-muted text-xs tabular-nums text-muted-foreground"
            data-testid="text-page-count"
            title={countTitle}
          >
            {count}
          </span>
        )}
        {right && <span className="ml-auto">{right}</span>}
      </div>
      {subtitle && <p className="mt-1.5 hidden md:block text-[13px] text-muted-foreground">{subtitle}</p>}
    </header>
  );
}

/** The small bordered pill the hover actions use (Open, Run…). */
export const HOVER_PILL =
  "inline-flex items-center gap-1 h-6 px-2 rounded-md border border-border bg-card text-xs text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]";
