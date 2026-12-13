import { forwardRef, useEffect, useRef, useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  fetchAddressSuggestions,
  resolveAddressSuggestion,
  useMapsConfig,
  type AddressSuggestion,
  type ResolvedAddress,
} from "@/lib/googleMaps";

type InputProps = Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "onSelect">;

export interface AddressInputProps extends InputProps {
  value: string | null | undefined;
  /** Every change to the text — typing, or a picked suggestion. */
  onChange: (value: string) => void;
  /** A suggestion was picked. Has the coordinates, when Google gave them. */
  onPick?: (picked: ResolvedAddress) => void;
}

/**
 * An address text box that suggests real addresses as you type (Google Places,
 * Australia only). Picking one fills in the full address.
 *
 * Typing is never blocked: with no Maps key, Places not enabled, or offline, it
 * is just an ordinary text box and whatever is typed is saved as-is.
 */
export const AddressInput = forwardRef<HTMLInputElement, AddressInputProps>(function AddressInput(
  { value, onChange, onPick, onKeyDown, onBlur, disabled, className, ...rest },
  ref,
) {
  const apiKey = useMapsConfig().data?.apiKey ?? null;
  const [items, setItems] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  // Set after a pick so the filled-in text doesn't immediately search again.
  const skipNext = useRef(false);
  // Only search for text the user typed — never for a value loaded from the server.
  const typed = useRef(false);
  // Places refused (API off / key rejected): stop trying for this page.
  const [broken, setBroken] = useState(false);
  const reqId = useRef(0);

  const text = value ?? "";
  const enabled = !!apiKey && !broken && !disabled;

  useEffect(() => {
    if (!enabled || !typed.current) return;
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }
    if (text.trim().length < 3) {
      setItems([]);
      setOpen(false);
      return;
    }
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetchAddressSuggestions(apiKey!, text);
        if (id !== reqId.current) return;
        setItems(res);
        setActive(-1);
        setOpen(res.length > 0);
      } catch (e) {
        if (id !== reqId.current) return;
        console.warn("[address] suggestions unavailable — check Places API (New) is enabled on the Maps key", e);
        setBroken(true);
        setOpen(false);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [text, enabled, apiKey]);

  const pick = async (s: AddressSuggestion) => {
    setOpen(false);
    setItems([]);
    skipNext.current = true;
    onChange(s.text);
    try {
      const r = await resolveAddressSuggestion(s);
      skipNext.current = true;
      onChange(r.address);
      onPick?.(r);
    } catch (e) {
      console.warn("[address] couldn't fetch the picked address's details", e);
      onPick?.({ address: s.text, lat: null, lng: null });
    }
  };

  return (
    <Popover open={open && items.length > 0} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="relative">
          <Input
            ref={ref}
            {...rest}
            className={cn(enabled && "pr-8", className)}
            disabled={disabled}
            value={text}
            autoComplete="off"
            role={enabled ? "combobox" : undefined}
            aria-expanded={enabled ? open : undefined}
            aria-autocomplete={enabled ? "list" : undefined}
            onChange={(e) => {
              typed.current = true;
              onChange(e.target.value);
            }}
            onKeyDown={(e) => {
              if (open && items.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((i) => (i + 1) % items.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
                  return;
                }
                if (e.key === "Enter" && active >= 0) {
                  e.preventDefault();
                  pick(items[active]);
                  return;
                }
              }
              onKeyDown?.(e);
            }}
            onBlur={(e) => {
              // A click on a suggestion lands after blur; let it through.
              setTimeout(() => setOpen(false), 150);
              onBlur?.(e);
            }}
          />
          {enabled && loading && (
            <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 animate-spin text-muted-foreground" />
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="p-1 w-[var(--radix-popover-trigger-width)] min-w-[280px]"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        data-testid="address-suggestions"
      >
        <ul role="listbox">
          {items.map((s, i) => (
            <li
              key={`${s.text}-${i}`}
              role="option"
              aria-selected={i === active}
              className={cn(
                "flex items-start gap-2 rounded-sm px-2 py-1.5 text-sm cursor-pointer",
                i === active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
              )}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(s)}
              data-testid={`address-suggestion-${i}`}
            >
              <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0">
                <span className="block truncate">{s.main}</span>
                {s.secondary && <span className="block truncate text-xs text-muted-foreground">{s.secondary}</span>}
              </span>
            </li>
          ))}
        </ul>
        <div className="px-2 pt-1 text-[10px] text-muted-foreground text-right">Powered by Google</div>
      </PopoverContent>
    </Popover>
  );
});
