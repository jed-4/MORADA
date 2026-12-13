import { useEffect, useState } from "react";
import { enAU } from "date-fns/locale";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { TimeSelect } from "@/components/ui/time-select";
import { formatAuDateTime, formatAuNumericDate, parseAuNumericDate } from "@shared/minuteDisplay";

/**
 * The meeting's date and time, Australian style.
 *
 * This replaces <input type="datetime-local">, which the BROWSER formats in its
 * own locale — on a US-configured Mac a 4 November meeting read 11/04/2026.
 * Shown as "Wed 4 Nov 2026 · 3:00 PM"; edited as DD/MM/YYYY, a calendar that
 * starts on Monday, and a 15-minute time list.
 */
export function MinuteDateTimeField({ value, onChange, disabled }: {
  value: Date;
  onChange: (next: Date) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(formatAuNumericDate(value));
  const [textError, setTextError] = useState(false);
  useEffect(() => { setText(formatAuNumericDate(value)); setTextError(false); }, [value]);

  const hhmm = `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;

  const setDay = (y: number, m: number, d: number) => {
    const next = new Date(value);
    next.setFullYear(y, m, d);
    onChange(next);
  };

  const commitText = () => {
    if (text.trim() === formatAuNumericDate(value)) return;
    const parsed = parseAuNumericDate(text);
    if (!parsed) { setTextError(true); return; }
    setDay(parsed.year, parsed.month - 1, parsed.day);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          className="text-left text-[13px] text-foreground rounded px-1.5 -mx-1.5 py-0.5 hover:bg-[hsl(var(--mdt-hover))] disabled:hover:bg-transparent"
          data-testid="field-meeting-datetime"
        >
          {formatAuDateTime(value)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2 space-y-2">
        <div className="flex items-center gap-2">
          <input
            value={text}
            onChange={(e) => { setText(e.target.value); setTextError(false); }}
            onBlur={commitText}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitText(); } }}
            placeholder="DD/MM/YYYY"
            aria-label="Date (DD/MM/YYYY)"
            className={`h-7 w-[112px] rounded-md border bg-transparent px-2 text-xs tabular-nums outline-none focus:ring-1 focus:ring-border ${textError ? "border-destructive" : "border-[hsl(var(--sheet-border))]"}`}
            data-testid="input-meeting-date"
          />
          <TimeSelect
            value={hhmm}
            onChange={(v) => {
              // Radix emits "" when the current value isn't one of its options
              // (a meeting at 3:07). That is not the user clearing the time.
              if (!v) return;
              const [h, m] = v.split(":").map(Number);
              const next = new Date(value);
              next.setHours(h, m, 0, 0);
              onChange(next);
            }}
            className="h-7 text-xs w-[118px]"
            data-testid="select-meeting-time"
          />
        </div>
        {textError && <p className="text-[11px] text-destructive">Use day/month/year, e.g. 04/11/2026</p>}
        <Calendar
          mode="single"
          locale={enAU}
          weekStartsOn={1}
          selected={value}
          defaultMonth={value}
          onSelect={(d) => { if (d) { setDay(d.getFullYear(), d.getMonth(), d.getDate()); } }}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}
