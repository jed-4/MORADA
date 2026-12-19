/**
 * Stage type chip: Our crew / Subcontractor / Both, on project scope groups
 * and scope template groups. One look in both places. Colours are the
 * existing section accents (teal, amber) and the plum wash for Both — no new
 * colours.
 *
 * Changing the type only changes what a later Load Template copies; it never
 * removes anything already in the group.
 */
import { Check, ChevronDown, HardHat, Handshake, Users } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  STAGE_CREW_TYPES,
  STAGE_CREW_TYPE_LABEL,
  normItemCrewTag,
  normStageCrewType,
  type StageCrewType,
} from "@shared/scopeCrewType";

const ICON: Record<StageCrewType, typeof Users> = {
  our_crew: HardHat,
  subcontractor: Handshake,
  both: Users,
};

/** Tinted pill classes per type (existing tokens only). */
const TONE: Record<StageCrewType, string> = {
  our_crew: "bg-teal-light text-foreground border-teal/50 dark:bg-teal/15 dark:border-teal/40",
  subcontractor: "bg-amber-light text-foreground border-amber/60 dark:bg-amber/15 dark:border-amber/40",
  // The usual case, so it stays quiet on the stage bar.
  both: "bg-[hsl(var(--sheet,var(--card)))] text-muted-foreground border-[hsl(var(--sheet-border,var(--border)))]",
};

const DOT: Record<StageCrewType, string> = {
  our_crew: "bg-teal",
  subcontractor: "bg-amber",
  both: "bg-primary",
};

interface StageCrewTypeChipProps {
  value: unknown;
  /** Omit for a read-only chip. */
  onChange?: (next: StageCrewType) => void;
  /** Shown under the menu heading, e.g. what changing it does. */
  hint?: string;
  testId?: string;
  /** Show only the icon below the sm breakpoint (tight group headers). */
  compactOnPhone?: boolean;
}

export function StageCrewTypeChip({ value, onChange, hint, testId, compactOnPhone = true }: StageCrewTypeChipProps) {
  const type = normStageCrewType(value);
  const Icon = ICON[type];
  const pill = (
    <span
      className={`inline-flex h-5 items-center gap-1 rounded-full border px-1.5 text-data font-medium whitespace-nowrap ${TONE[type]}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      {/* Phone: icon only, so the group name keeps the room. */}
      <span className={compactOnPhone ? "hidden sm:inline" : undefined}>{STAGE_CREW_TYPE_LABEL[type]}</span>
      {onChange && <ChevronDown className="h-2.5 w-2.5 opacity-60" />}
    </span>
  );

  if (!onChange) {
    return <span className="shrink-0" data-testid={testId} title={`Stage type: ${STAGE_CREW_TYPE_LABEL[type]}`}>{pill}</span>;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="shrink-0 rounded-full hover-elevate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(e) => e.stopPropagation()}
          aria-label={`Stage type: ${STAGE_CREW_TYPE_LABEL[type]}. Change`}
          title={`Stage type: ${STAGE_CREW_TYPE_LABEL[type]}`}
          data-testid={testId}
        >
          {pill}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel className="text-xs">Stage type</DropdownMenuLabel>
        {hint && <p className="px-2 pb-1.5 text-xs text-muted-foreground leading-snug">{hint}</p>}
        <DropdownMenuSeparator />
        {STAGE_CREW_TYPES.map((t) => {
          const I = ICON[t];
          return (
            <DropdownMenuItem
              key={t}
              onClick={(e) => {
                e.stopPropagation();
                if (t !== type) onChange(t);
              }}
              data-testid={testId ? `${testId}-option-${t}` : undefined}
            >
              <I className="h-3.5 w-3.5 mr-2 text-muted-foreground" />
              <span className="flex-1">{STAGE_CREW_TYPE_LABEL[t]}</span>
              {t === type && <Check className="h-3.5 w-3.5 text-primary" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Small tag on a template item: which crew type it's for. Nothing when untagged. */
export function ItemCrewTagBadge({ tag, testId }: { tag: unknown; testId?: string }) {
  const t = normItemCrewTag(tag);
  if (!t) return null;
  return (
    <span
      className={`inline-flex h-4 items-center gap-1 rounded border px-1 text-data font-medium whitespace-nowrap shrink-0 ${TONE[t]}`}
      title={`Only loaded into ${STAGE_CREW_TYPE_LABEL[t]} or Both groups`}
      data-testid={testId}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[t]}`} />
      {STAGE_CREW_TYPE_LABEL[t]} only
    </span>
  );
}
