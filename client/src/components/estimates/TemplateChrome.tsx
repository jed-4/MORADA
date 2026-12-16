/**
 * Round 9 §6 (Figma 214:12192 / 216:12390): the pieces every estimate
 * template editor shares — Details, Labour and Estimate items. One copy each:
 *  - TemplateBadge: the "Template" chip next to the name.
 *  - templateMetaLine(): "Estimate template · 66 categories · Updated 2h ago by Jed Smith".
 *  - TemplateMoreMenu: the toolbar ⋮ — Properties… / Item specification /
 *    — / Hide not required / Export template (in that order). Items a type
 *    doesn't have are left out, never reordered.
 * Templates leave out Saved, Lock, Comments, Approve, Send to client, the
 * status chips, the Scope/Client tabs and "Next category"; Search stays.
 */
import { Check, MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function TemplateBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full bg-[hsl(var(--primary-light))] px-2 text-[11px] font-medium text-primary dark:bg-[#2E2A33] dark:text-[#B9A8CC]",
        className,
      )}
      data-testid="badge-template"
    >
      Template
    </span>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** AU date with the year: "17 Nov 2026". */
export function auDate(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** "just now" / "5m ago" / "2h ago" inside a day, else "17 Nov 2026". */
export function whenText(at: Date | string | null | undefined, now: Date = new Date()): string | null {
  if (!at) return null;
  const d = typeof at === "string" ? new Date(at) : at;
  if (Number.isNaN(d.getTime())) return null;
  const mins = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return auDate(d);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The meta line under a template's name. `kind` is the type's name
 * ("Estimate template" for Details / Labour, "Estimate items template").
 * When nothing records an update, it says when the template was made.
 */
export function templateMetaLine(opts: {
  kind: string;
  counts: Array<[number, string, string?]>;
  updatedAt?: Date | string | null;
  updatedBy?: string | null;
  createdAt?: Date | string | null;
  now?: Date;
}): string {
  const parts = [opts.kind, ...opts.counts.map(([n, one, many]) => plural(n, one, many))];
  const upd = whenText(opts.updatedAt, opts.now);
  if (upd) parts.push(`Updated ${upd}${opts.updatedBy ? ` by ${opts.updatedBy}` : ""}`);
  else {
    const made = whenText(opts.createdAt, opts.now);
    if (made) parts.push(`Created ${made}`);
  }
  return parts.join(" · ");
}

export const TEMPLATE_MENU_ORDER = ["Properties…", "Item specification", "—", "Hide not required", "Export template"] as const;

export function TemplateMoreMenu({
  onProperties,
  onItemSpecification,
  hideNotRequired,
  onToggleHideNotRequired,
  onExport,
  testIdPrefix = "template",
}: {
  onProperties?: () => void;
  onItemSpecification?: () => void;
  hideNotRequired?: boolean;
  onToggleHideNotRequired?: () => void;
  onExport?: () => void;
  testIdPrefix?: string;
}) {
  const item = "gap-2 rounded-[6px] px-2 py-1.5 text-[13px] text-[#2C2825] focus:bg-[#F6F3EE] dark:text-foreground dark:focus:bg-[#2E2B28]";
  const top = [onProperties, onItemSpecification].some(Boolean);
  const bottom = [onToggleHideNotRequired, onExport].some(Boolean);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B6561] hover:bg-[#F2EFEA] dark:text-[#A39E98] dark:hover:bg-[#2A2724]"
          aria-label="More"
          data-testid={`${testIdPrefix}-more-menu`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-52 rounded-[8px] border border-[#E5E2DC] bg-card p-1 font-sans text-[13px] shadow-[0_8px_24px_rgba(44,40,37,0.10)] dark:border-[#36332F] dark:bg-[#282623]"
        data-testid={`${testIdPrefix}-more-menu-content`}
      >
        {onProperties && <DropdownMenuItem className={item} onSelect={onProperties} data-testid={`${testIdPrefix}-menu-properties`}>Properties…</DropdownMenuItem>}
        {onItemSpecification && <DropdownMenuItem className={item} onSelect={onItemSpecification} data-testid={`${testIdPrefix}-menu-item-spec`}>Item specification</DropdownMenuItem>}
        {top && bottom && <DropdownMenuSeparator className="my-1 bg-[#EFECE7] dark:bg-[#36332F]" />}
        {onToggleHideNotRequired && (
          <DropdownMenuItem className={item} onSelect={onToggleHideNotRequired} data-testid={`${testIdPrefix}-menu-hide-not-required`}>
            <span className="flex-1">Hide not required</span>
            <Check className={cn("h-3.5 w-3.5 text-primary", !hideNotRequired && "invisible")} />
          </DropdownMenuItem>
        )}
        {onExport && <DropdownMenuItem className={item} onSelect={onExport} data-testid={`${testIdPrefix}-menu-export`}>Export template</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One CSV cell: quoted when it holds a comma, quote or line break. */
export function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Builds a CSV (header + rows) — the "Export template" for Details and Labour sets. */
export function templateCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map(r => r.map(csvCell).join(",")).join("\n");
}

/** Downloads `templateCsv` output as `<name>.csv`. Read-only: sends nothing to the server. */
export function downloadTemplateCsv(name: string, header: string[], rows: unknown[][]): void {
  const blob = new Blob([templateCsv(header, rows)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(name || "template").replace(/[\\/:*?"<>|]+/g, "-")}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
