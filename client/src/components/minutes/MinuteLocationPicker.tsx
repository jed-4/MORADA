import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Check, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AddressInput } from "@/components/maps/AddressInput";
import { cn } from "@/lib/utils";
import {
  locationIcon, locationKind, presetValue, ON_SITE, OFFICE, PHONE, VIDEO, type LocationKind,
} from "./minuteLocation";

/**
 * Where the meeting was. One click for the usual places — the job's site
 * (its address from project settings), the office (company settings), a
 * phone or video call — or type any address, with Places suggestions.
 */
export function MinuteLocationPicker({ value, onChange, siteAddress, siteLabel, disabled }: {
  value: string;
  onChange: (next: string) => void;
  /** The project's site address. Business minutes have none. */
  siteAddress?: string | null;
  /** The short name shown in the preset ("22 Boanyo"), defaults to the address. */
  siteLabel?: string | null;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const kind = locationKind(value);
  useEffect(() => { if (open) setCustom(kind === "custom" ? value : ""); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: settings } = useQuery<{ address?: string | null } | null>({
    queryKey: ["/api/company-settings"],
    enabled: open,
  });
  const officeAddress = settings?.address?.trim() || null;

  const presets: { kind: LocationKind; label: string; detail?: string | null; value: string; disabled?: boolean }[] = [
    {
      kind: "onsite",
      label: "On-site",
      detail: siteLabel || siteAddress || (siteAddress === undefined ? null : "No site address on this project"),
      value: presetValue(ON_SITE, siteLabel || siteAddress),
    },
    { kind: "office", label: "Office", detail: officeAddress ?? "Set in company settings", value: presetValue(OFFICE, officeAddress) },
    { kind: "phone", label: "Phone", value: PHONE },
    { kind: "video", label: "Video call", value: VIDEO },
  ];

  const pick = (v: string) => { onChange(v); setOpen(false); };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          className="group flex items-center gap-1 min-w-0 max-w-full text-left text-[13px] rounded px-1.5 -mx-1.5 py-0.5 hover:bg-[hsl(var(--mdt-hover))]"
          data-testid="field-location"
        >
          {value ? (
            <span className="truncate text-foreground">{value}</span>
          ) : (
            <span className="text-muted-foreground">Add location</span>
          )}
          <ChevronDown className="h-3 w-3 text-muted-foreground flex-shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-1">
        <div role="listbox" aria-label="Location presets">
          {presets.map((p) => {
            const PIcon = locationIcon(p.kind);
            const selected = p.kind === kind && (p.kind === "phone" || p.kind === "video" || value === p.value);
            return (
              <button
                key={p.kind}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => pick(p.value)}
                className="w-full flex items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-[hsl(var(--mdt-hover))]"
                data-testid={`location-preset-${p.kind}`}
              >
                <PIcon className="h-3.5 w-3.5 mt-0.5 text-muted-foreground flex-shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px]">{p.label}</span>
                  {p.detail && <span className="block text-[11px] text-muted-foreground truncate">{p.detail}</span>}
                </span>
                {selected && <Check className="h-3.5 w-3.5 mt-0.5 text-primary" />}
              </button>
            );
          })}
        </div>
        <div className="border-t border-[hsl(var(--sheet-border))] mt-1 pt-1.5 px-1 pb-1 space-y-1">
          <p className="text-[11px] text-muted-foreground px-1">Another address</p>
          <AddressInput
            value={custom}
            onChange={setCustom}
            onPick={(p) => pick(p.address || custom)}
            onKeyDown={(e) => { if (e.key === "Enter" && custom.trim()) { e.preventDefault(); pick(custom.trim()); } }}
            placeholder="Type an address or place…"
            className="h-7 text-xs"
            data-testid="input-location-custom"
          />
          {value && (
            <button
              type="button"
              onClick={() => pick("")}
              className={cn("flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground px-1 pt-1")}
              data-testid="button-clear-location"
            >
              <X className="h-3 w-3" />Clear location
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
