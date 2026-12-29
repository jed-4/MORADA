import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import type { Contact } from "@shared/schema";

export interface PickedSupplier { supplierId: string; supplierName: string; supplierEmail: string | null; contactName: string | null }

const picked = (c: Contact): PickedSupplier => {
  const person = [c.firstName, c.lastName].filter(Boolean).join(" ");
  return { supplierId: c.id, supplierName: c.name, supplierEmail: c.email?.trim() || null, contactName: person && person !== c.name ? person : c.position || null };
};

/** "Plasterer" should find "Plastering": match on the first five letters of each word. */
function fitsTrade(c: Contact, trade: string): boolean {
  const labels = Array.isArray(c.labels) ? (c.labels as unknown[]).filter((l): l is string => typeof l === "string") : [];
  const text = [c.name, c.position, c.role, ...labels].filter(Boolean).join(" ").toLowerCase();
  return trade.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3).some((w) => text.includes(w.slice(0, 5)));
}

/** Search Contacts, this trade first, or add someone new without leaving the page. */
export function SupplierPicker({ trade, taken, onPick, trigger, align = "end" }: {
  trade?: string | null;
  /** Contact ids already on the RFQ. */
  taken: Set<string>;
  onPick: (s: PickedSupplier) => void;
  trigger: React.ReactNode;
  align?: "start" | "end";
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState("");
  const { data: contacts = [], isLoading } = useQuery<Contact[]>({ queryKey: ["/api/contacts"], enabled: open });

  const { matches, others } = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = contacts
      .filter((c) => (c.contactType === "supplier" || c.contactType === "trade") && !c.isArchived && !taken.has(c.id))
      .filter((c) => !term || [c.name, c.firstName, c.lastName, c.email].some((v) => v?.toLowerCase().includes(term)))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { matches: trade ? list.filter((c) => fitsTrade(c, trade)) : [], others: trade ? list.filter((c) => !fitsTrade(c, trade)) : list };
  }, [contacts, q, trade, taken]);

  const close = () => { setOpen(false); setQ(""); setEmail(""); setAdding(false); };
  const choose = (c: Contact) => { onPick(picked(c)); close(); };
  const create = useMutation({
    mutationFn: () => apiRequest("/api/contacts", "POST", { name: q.trim(), email: email.trim() || null, contactType: "supplier" }) as Promise<Contact>,
    onSuccess: (c) => { queryClient.invalidateQueries({ queryKey: ["/api/contacts"] }); onPick(picked(c)); close(); },
    onError: (e: any) => toast({ title: "Couldn't add the supplier", description: e?.message, variant: "destructive" }),
  });

  const option = (c: Contact) => (
    <button key={c.id} type="button" onClick={() => choose(c)} className="block w-full rounded px-2 py-1.5 text-left hover:bg-muted" data-testid={`option-supplier-${c.id}`}>
      <span className="block truncate text-[13px]">{c.name}</span>
      <span className={cn("block truncate text-xs", c.email ? "text-muted-foreground" : "text-destructive")}>{c.email || "No email"}</span>
    </button>
  );
  const heading = "px-2 pb-1 pt-2 text-[11px] text-muted-foreground";

  return (
    <Popover open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-72 p-1.5" align={align}>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={adding ? "Supplier name" : "Search suppliers…"} className="h-8 w-full rounded bg-muted/60 px-2 text-[13px] outline-none" data-testid="input-supplier-search" />
        {adding ? (
          <div className="space-y-2 pt-2">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (optional)" className="h-8 w-full rounded bg-muted/60 px-2 text-[13px] outline-none" data-testid="input-new-supplier-email" />
            <p className="px-1 text-xs text-muted-foreground">They'll be saved to Contacts too.</p>
            <div className="flex justify-end gap-1.5">
              <Button size="sm" variant="ghost" className="h-7" onClick={() => setAdding(false)}>Back</Button>
              <Button size="sm" className="h-7" disabled={!q.trim() || create.isPending} onClick={() => create.mutate()} data-testid="button-save-new-supplier">
                {create.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Add supplier
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="max-h-64 overflow-y-auto">
              {matches.length > 0 && <><p className={heading}>{trade}</p>{matches.map(option)}<p className={heading}>Everyone else</p></>}
              {others.map(option)}
              {!matches.length && !others.length && <p className="px-2 py-3 text-xs text-muted-foreground">{isLoading ? "Loading…" : "No suppliers match."}</p>}
            </div>
            <button type="button" onClick={() => setAdding(true)} className="mt-1 flex w-full items-center gap-1.5 rounded border-t px-2 py-2 text-left text-[13px] hover:bg-muted" data-testid="button-new-supplier">
              <Plus className="h-3.5 w-3.5" />{q.trim() ? `Add “${q.trim()}”` : "Add a new supplier"}
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
