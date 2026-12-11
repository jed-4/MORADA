/**
 * Add widgets (Business → Overview) — Figma "Morada UI Review" 103:367 (desktop)
 * and 104:353 (phone sheet).
 *
 * Search, category tabs, one card per widget with its size and "+ Add" /
 * "✓ Added". Adding keeps the picker open; the footer offers Undo for the
 * last add, a count of what's on this view, and Done. Retired widgets never
 * show; "Coming soon" ones show muted with no Add.
 */
import { useEffect, useMemo, useState } from "react";
import { Check, Plus, Search } from "lucide-react";
import type { WidgetDefinition } from "@/types/widgets";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

type Cat = "all" | "overview" | "money" | "projects" | "team";
const CATS: { value: Cat; label: string }[] = [
  { value: "all", label: "All" },
  { value: "overview", label: "Overview" },
  { value: "money", label: "Money" },
  { value: "projects", label: "Projects" },
  { value: "team", label: "Team" },
];
const ORDER: Cat[] = ["overview", "money", "projects", "team"];

export function AddWidgetPicker({
  open,
  onOpenChange,
  definitions,
  addedTypes,
  viewName,
  onAdd,
  onUndo,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  definitions: WidgetDefinition[];
  addedTypes: Set<string>;
  viewName: string;
  /** Returns the new widget's id, for Undo. */
  onAdd: (type: string) => string | null;
  onUndo: (widgetId: string) => void;
}) {
  const isMobile = useIsMobile();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Cat>("all");
  const [last, setLast] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (!open) {
      setQ("");
      setCat("all");
      setLast(null);
    }
  }, [open]);

  const cards = useMemo(() => definitions.filter((d) => !d.retired), [definitions]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return cards
      .filter((d) => cat === "all" || (d.category ?? "overview") === cat)
      .filter((d) => !term || d.name.toLowerCase().includes(term) || d.description.toLowerCase().includes(term))
      .sort((a, b) => Number(!!a.comingSoon) - Number(!!b.comingSoon) || ORDER.indexOf(a.category ?? "overview") - ORDER.indexOf(b.category ?? "overview"));
  }, [cards, cat, q]);
  const onView = cards.filter((d) => addedTypes.has(d.type)).length;

  const add = (d: WidgetDefinition) => {
    const id = onAdd(d.type);
    if (id) setLast({ id, name: d.name });
  };
  const isAdded = (d: WidgetDefinition) => addedTypes.has(d.type) && !d.multiInstance;

  const search = (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-bp-muted" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search widgets"
        className="h-8 w-full rounded-md border border-bp-border bg-card pl-8 pr-3 text-[13px] outline-none placeholder:text-bp-muted focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="picker-search"
      />
    </div>
  );
  const tabs = (
    <div className="flex gap-1 overflow-x-auto" role="tablist">
      {CATS.map((c) => (
        <button
          key={c.value}
          type="button"
          role="tab"
          aria-selected={cat === c.value}
          onClick={() => setCat(c.value)}
          className={cn(
            "h-7 shrink-0 rounded-full px-3 text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
            cat === c.value ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-bp-subtle",
          )}
          data-testid={`picker-tab-${c.value}`}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
  const undo = last ? (
    <span className="flex items-center gap-2 rounded-md bg-foreground px-3 py-1.5 text-[12px] text-background" data-testid="picker-undo-toast">
      {last.name} added
      <span className="text-background/40">|</span>
      <button
        type="button"
        className="font-medium underline-offset-2 hover:underline"
        onClick={() => {
          onUndo(last.id);
          setLast(null);
        }}
        data-testid="picker-undo"
      >
        Undo
      </button>
    </span>
  ) : null;

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent className="max-h-[90vh]" data-testid="picker-sheet">
          <DrawerTitle className="sr-only">Add widgets</DrawerTitle>
          <DrawerDescription className="sr-only">Choose what shows on {viewName}</DrawerDescription>
          <div className="flex items-center justify-between px-4 pb-2 pt-1">
            <div>
              <div className="text-[15px] font-semibold text-bp-card-foreground">Add widgets</div>
              <div className="text-[12px] text-bp-muted">{onView} of {cards.length} on this view</div>
            </div>
            <button type="button" onClick={() => onOpenChange(false)} className="text-[14px] font-medium text-primary" data-testid="picker-done">
              Done
            </button>
          </div>
          <div className="space-y-2 px-4 pb-2">
            {search}
            {tabs}
          </div>
          <div className="divide-y divide-bp-border overflow-y-auto px-4 pb-4">
            {shown.map((d) => {
              const added = isAdded(d);
              return (
                <div key={d.type} className={cn("flex items-center gap-3 py-2.5", d.comingSoon && "opacity-50")} data-testid={`add-widget-${d.type}`}>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-bp-subtle">
                    <d.icon className="h-4 w-4 text-muted-foreground" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] text-bp-card-foreground">{d.name}</span>
                    <span className="block truncate text-[12px] text-bp-muted">{d.description}</span>
                  </span>
                  {d.comingSoon ? (
                    <span className="text-[11px] text-bp-muted">Soon</span>
                  ) : added ? (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sage-light" aria-label="Added">
                      <Check className="h-4 w-4 text-status-success" />
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => add(d)}
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-bp-border text-primary"
                      aria-label={`Add ${d.name}`}
                      data-testid={`picker-add-${d.type}`}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {undo && <div className="flex justify-center px-4 pb-4">{undo}</div>}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(720px,90vh)] max-w-[760px] flex-col gap-0 p-0" data-testid="picker-dialog">
        <div className="space-y-3 border-b border-bp-border px-5 pb-3 pt-4">
          <div>
            <DialogTitle className="text-[16px] font-semibold text-bp-card-foreground">Add widgets</DialogTitle>
            <DialogDescription className="text-[12.5px] text-bp-muted">{viewName} dashboard · choose what shows for you</DialogDescription>
          </div>
          {search}
          {tabs}
        </div>
        <div className="grid flex-1 grid-cols-2 gap-3 overflow-y-auto p-5 md:grid-cols-3">
          {shown.length === 0 && <div className="col-span-full py-8 text-center text-[13px] text-bp-muted">No widgets match “{q}”</div>}
          {shown.map((d) => {
            const added = isAdded(d);
            return (
              <div
                key={d.type}
                className={cn(
                  "flex flex-col rounded-lg border border-bp-border p-3",
                  d.comingSoon ? "bg-bp-subtle/60 opacity-60" : "bg-card",
                  added && "border-primary/30",
                )}
                data-testid={`add-widget-${d.type}`}
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex h-7 w-7 items-center justify-center rounded-md bg-bp-subtle">
                    <d.icon className="h-3.5 w-3.5 text-muted-foreground" />
                  </span>
                  <span className="rounded border border-bp-border px-1.5 py-0.5 text-[10.5px] text-bp-muted">
                    {d.comingSoon ? "Coming soon" : d.sizeTag ?? "Normal"}
                  </span>
                </div>
                <div className="text-[13px] font-medium text-bp-card-foreground">{d.name}</div>
                <div className="mt-0.5 line-clamp-2 flex-1 text-[12px] text-bp-muted">{d.description}</div>
                <div className="mt-3">
                  {d.comingSoon ? (
                    <span className="text-[12px] text-bp-muted">Not available yet</span>
                  ) : added ? (
                    <span className="inline-flex h-7 items-center gap-1 text-[12px] font-medium text-status-success" data-testid={`picker-added-${d.type}`}>
                      <Check className="h-3.5 w-3.5" /> Added
                    </span>
                  ) : (
                    <Button size="sm" variant="outline" className="h-7 px-2.5 text-[12px]" onClick={() => add(d)} data-testid={`picker-add-${d.type}`}>
                      <Plus className="mr-1 h-3.5 w-3.5" /> Add
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-bp-border px-5 py-3">
          <div className="min-h-[30px]">{undo}</div>
          <div className="flex items-center gap-3">
            <span className="text-[12px] tabular-nums text-bp-muted" data-testid="picker-count">
              {onView} of {cards.length} on this view
            </span>
            <Button size="sm" onClick={() => onOpenChange(false)} data-testid="picker-done">
              Done
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
