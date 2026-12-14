import { useMemo, useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus, X, ChevronRight, ArrowLeft, Search, Building2, UserPlus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { personName } from "@/lib/people";
import { cn } from "@/lib/utils";
import {
  attendeeKind, attendeeLabel, attendeeName, sameAttendee, type AttendeeKind, type MinuteAttendee,
} from "@shared/minuteAttendees";
import { cleanPersonName } from "@shared/minuteDisplay";

/**
 * Who was at the meeting, in four groups with a pill style each:
 *
 *   Team               staff logins and team contacts          sage
 *   Clients            this job's client (contact or login)    stone
 *   Trades & Suppliers company first, then the person          warm amber   "Dave · Coastline Electrical"
 *   Other / Guest      typed name, optional role or company    outline      "Mark Evans · Certifier"
 *
 * A trade's person is often someone with no record ("the sparky's apprentice"),
 * so step 2 lets you type them and, if you like, save them as a contact on that
 * company.
 */

export const ATTENDEE_PILL: Record<AttendeeKind, string> = {
  team: "bg-[hsl(var(--sage-light))] text-[hsl(147_35%_28%)] dark:bg-[hsl(147_25%_20%)] dark:text-[hsl(147_40%_78%)] border-transparent",
  client: "bg-[hsl(30_10%_92%)] text-[hsl(27_8%_32%)] dark:bg-[hsl(30_6%_22%)] dark:text-[hsl(30_10%_80%)] border-transparent",
  trade: "bg-[hsl(var(--amber-light))] text-[hsl(38_55%_30%)] dark:bg-[hsl(38_30%_20%)] dark:text-[hsl(40_60%_78%)] border-transparent",
  guest: "bg-transparent text-foreground/80 border-[hsl(var(--sheet-border))]",
};

export function AttendeePill({ attendee, onRemove }: { attendee: MinuteAttendee; onRemove?: () => void }) {
  const kind = attendeeKind(attendee);
  return (
    <span
      className={cn("group inline-flex items-center gap-1 h-[22px] pl-1.5 pr-1.5 rounded border text-[12px] max-w-full", ATTENDEE_PILL[kind])}
      data-testid={`attendee-pill-${kind}`}
    >
      <span className="truncate">{attendeeLabel(attendee)}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${attendeeName(attendee)}`}
          className="opacity-0 group-hover:opacity-70 hover:!opacity-100 focus:opacity-100 -mr-0.5"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

type ContactRow = {
  id: string;
  name: string;
  company?: string | null;
  position?: string | null;
  contactType?: string | null;
  isArchived?: boolean | null;
};

type Candidate = { key: string; attendee: MinuteAttendee; label: string; detail?: string };

type Step =
  | { kind: "list" }
  | { kind: "company"; company: string; contactType: "trade" | "supplier" }
  | { kind: "guest" };

export function MinuteAttendeesPicker({ value, onChange, projectId, disabled }: {
  value: MinuteAttendee[];
  onChange: (next: MinuteAttendee[]) => void;
  projectId?: string | null;
  disabled?: boolean;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [step, setStep] = useState<Step>({ kind: "list" });
  const [person, setPerson] = useState("");
  const [guestExtra, setGuestExtra] = useState("");
  const [saveContact, setSaveContact] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const { data: users = [] } = useQuery<any[]>({
    queryKey: ["/api/users/assignable", projectId ?? "none"],
    queryFn: async () => {
      const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      const res = await fetch(`/api/users/assignable${qs}`, { credentials: "include" });
      return res.ok ? res.json() : [];
    },
    enabled: open,
  });
  const { data: contacts = [] } = useQuery<ContactRow[]>({ queryKey: ["/api/contacts"], enabled: open });
  const { data: projects = [] } = useQuery<Array<{ id: string; clientId?: string | null; clientName?: string | null }>>({ queryKey: ["/api/projects"] });
  // The job's own record and its client contact, read directly — the shared
  // project / contact lists can be stale or trimmed, which hid the client.
  const { data: projectRow } = useQuery<{ id: string; clientId?: string | null; clientName?: string | null }>({
    queryKey: [`/api/projects/${projectId}`],
    enabled: open && !!projectId,
  });
  const projectClientId = projectRow?.clientId ?? (projectId ? projects.find((p) => p.id === projectId)?.clientId ?? null : null);
  const projectClientName = projectRow?.clientName ?? (projectId ? projects.find((p) => p.id === projectId)?.clientName ?? null : null);
  const { data: clientContact } = useQuery<ContactRow>({
    queryKey: [`/api/contacts/${projectClientId}`],
    enabled: open && !!projectClientId,
  });

  const live = useMemo(() => contacts.filter((c) => !c.isArchived), [contacts]);

  const team = useMemo<Candidate[]>(() => {
    const out: Candidate[] = [];
    const seen = new Set<string>();
    for (const u of users) {
      if (u?.userCategory === "client" || u?.isActive === false) continue;
      const name = cleanPersonName(personName(u));
      if (!name) continue;
      seen.add(name.toLowerCase());
      out.push({ key: `user:${u.id}`, attendee: { name, userId: u.id, kind: "team" }, label: name, detail: u.roleName || undefined });
    }
    for (const c of live) {
      if (c.contactType !== "team" || seen.has((c.name || "").toLowerCase())) continue;
      out.push({ key: `contact:${c.id}`, attendee: { name: c.name, contactId: c.id, kind: "team" }, label: c.name, detail: c.position || undefined });
    }
    return out;
  }, [users, live]);

  const clients = useMemo<Candidate[]>(() => {
    const out: Candidate[] = [];
    if (projectClientId) {
      const c = live.find((x) => x.id === projectClientId) ?? (clientContact?.id === projectClientId ? clientContact : undefined);
      const name = c?.name || projectClientName || "";
      if (name) out.push({ key: `contact:${projectClientId}`, attendee: { name, contactId: projectClientId, kind: "client" }, label: name, detail: "Client" });
    } else if (projectClientName) {
      out.push({ key: `client:${projectClientName}`, attendee: { name: projectClientName, kind: "client" }, label: projectClientName, detail: "Client" });
    }
    for (const u of users) {
      if (u?.userCategory !== "client") continue;
      const name = personName(u);
      if (!name || out.some((o) => o.label.toLowerCase() === name.toLowerCase())) continue;
      out.push({ key: `user:${u.id}`, attendee: { name, userId: u.id, kind: "client" }, label: name, detail: "Client portal" });
    }
    return out;
  }, [projectClientId, projectClientName, clientContact, live, users]);

  /** Trade and supplier COMPANIES, each with the people on file there. */
  const companies = useMemo(() => {
    const map = new Map<string, { company: string; contactType: "trade" | "supplier"; people: ContactRow[] }>();
    for (const c of live) {
      if (c.contactType !== "trade" && c.contactType !== "supplier") continue;
      const company = (c.company || c.name || "").trim();
      if (!company) continue;
      const k = company.toLowerCase();
      const entry = map.get(k) ?? { company, contactType: c.contactType as "trade" | "supplier", people: [] };
      // A row whose name IS the company is the business itself, not a person.
      if (c.company && c.name.trim().toLowerCase() !== k) entry.people.push(c);
      map.set(k, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.company.localeCompare(b.company));
  }, [live]);

  const chosen = (a: MinuteAttendee) => value.some((v) => sameAttendee(v, a));
  const match = (s: string | undefined) => !q.trim() || (s || "").toLowerCase().includes(q.trim().toLowerCase());

  const add = (a: MinuteAttendee) => {
    if (!attendeeName(a).trim() || chosen(a)) return;
    onChange([...value, a]);
  };

  const reset = () => { setStep({ kind: "list" }); setQ(""); setPerson(""); setGuestExtra(""); setSaveContact(false); };

  const createContact = useMutation({
    mutationFn: async (args: { name: string; company: string; contactType: "trade" | "supplier" }) =>
      apiRequest("/api/contacts", "POST", { name: args.name, company: args.company, contactType: args.contactType }) as Promise<ContactRow>,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/contacts"] }),
  });

  const addTradePerson = async () => {
    if (step.kind !== "company") return;
    const name = person.trim();
    if (!name) return;
    let contactId: string | undefined;
    if (saveContact) {
      try {
        const c = await createContact.mutateAsync({ name, company: step.company, contactType: step.contactType });
        contactId = c?.id;
      } catch (e: any) {
        toast({ title: "Added, but not saved as a contact", description: e?.message, variant: "destructive" });
      }
    }
    add({ name, company: step.company, kind: "trade", ...(contactId ? { contactId } : {}) });
    reset();
  };

  const addGuest = () => {
    const name = person.trim();
    if (!name) return;
    add({ name, kind: "guest", ...(guestExtra.trim() ? { role: guestExtra.trim() } : {}) });
    reset();
  };

  const Row = ({ c }: { c: Candidate }) => (
    <button
      type="button"
      onClick={() => add(c.attendee)}
      className="w-full flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-[hsl(var(--mdt-hover))]"
      data-testid={`attendee-option-${c.key}`}
    >
      <span className="flex-1 min-w-0 truncate text-[13px]">{c.label}</span>
      {c.detail && <span className="text-[11px] text-muted-foreground truncate max-w-[45%]">{c.detail}</span>}
    </button>
  );

  const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div className="py-1">
      <p className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{title}</p>
      {children}
    </div>
  );

  const teamShown = team.filter((c) => !chosen(c.attendee) && (match(c.label) || match(c.detail)));
  const clientsShown = clients.filter((c) => !chosen(c.attendee) && match(c.label));
  // Searching: the company's other client contacts too (a client met before
  // their job was set up, or one on another job).
  const otherClients: Candidate[] = q.trim()
    ? live
        .filter((c) => c.contactType === "client" && match(c.name) && !clients.some((x) => x.key === `contact:${c.id}`))
        .slice(0, 5)
        .map((c) => ({ key: `contact:${c.id}`, attendee: { name: c.name, contactId: c.id, kind: "client" as const }, label: c.name, detail: "Client" }))
        .filter((c) => !chosen(c.attendee))
    : [];
  const companiesShown = companies.filter((c) => match(c.company) || c.people.some((p) => match(p.name)));
  const typed = q.trim();
  const typedIsCompany = !!typed && companies.some((c) => c.company.toLowerCase() === typed.toLowerCase());

  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="field-attendees">
      {value.map((a, i) => (
        <AttendeePill key={`${attendeeName(a)}-${i}`} attendee={a} onRemove={disabled ? undefined : () => onChange(value.filter((_, j) => j !== i))} />
      ))}
      {!disabled && (
        <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
          <PopoverTrigger asChild>
            <button type="button" className="inline-flex items-center gap-0.5 h-[22px] px-1 text-[12px] text-muted-foreground hover:text-foreground" data-testid="button-add-attendee">
              <Plus className="h-3 w-3" />Add
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[300px] p-0" onOpenAutoFocus={(e) => { e.preventDefault(); inputRef.current?.focus(); }}>
            {step.kind === "list" && (
              <>
                <div className="flex items-center gap-1.5 px-2 h-8 border-b border-[hsl(var(--sheet-border))]">
                  <Search className="h-3 w-3 text-muted-foreground" />
                  <input
                    ref={inputRef}
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Find a person or company…"
                    className="flex-1 bg-transparent text-xs outline-none"
                    data-testid="input-attendee-search"
                  />
                </div>
                <div className="max-h-[320px] overflow-y-auto p-1">
                  <Section title="Team">
                    {teamShown.map((c) => <Row key={c.key} c={c} />)}
                    {teamShown.length === 0 && (
                      <p className="px-2 py-1 text-[12px] text-muted-foreground" data-testid="attendee-team-empty">
                        {q.trim() ? "No one on the team by that name." : "Everyone on the team is already here."}
                      </p>
                    )}
                  </Section>
                  {/* All four groups always show (Figma 148-394), so a job with no
                      client or trade contacts on file still offers them. */}
                  <Section title="Clients">
                    {[...clientsShown, ...otherClients].map((c) => <Row key={c.key} c={c} />)}
                    {typed ? (
                      <button
                        type="button"
                        onClick={() => { add({ name: typed, kind: "client" }); setQ(""); }}
                        className="w-full flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-[hsl(var(--mdt-hover))]"
                        data-testid="attendee-add-client"
                      >
                        <UserPlus className="h-3 w-3 text-muted-foreground" />
                        <span className="text-[13px] truncate">Add “{typed}” as a client</span>
                      </button>
                    ) : clientsShown.length === 0 ? (
                      <p className="px-2 py-1 text-[12px] text-muted-foreground" data-testid="attendee-clients-empty">
                        {!projectId
                          ? "Business minutes — type a client's name to find or add them."
                          : clients.length > 0
                            ? "The job's clients are already here."
                            : "No client on this job yet — type a name to add one."}
                      </p>
                    ) : null}
                  </Section>
                  {(
                    <Section title="Trades & Suppliers">
                      {companiesShown.map((co) => (
                        <button
                          key={co.company}
                          type="button"
                          onClick={() => { setStep({ kind: "company", company: co.company, contactType: co.contactType }); setPerson(""); }}
                          className="w-full flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-[hsl(var(--mdt-hover))]"
                          data-testid={`attendee-company-${co.company}`}
                        >
                          <Building2 className="h-3 w-3 text-muted-foreground flex-shrink-0" />
                          <span className="flex-1 min-w-0 truncate text-[13px]">{co.company}</span>
                          <span className="text-[11px] text-muted-foreground">{co.contactType === "supplier" ? "Supplier" : "Trade"}</span>
                          <ChevronRight className="h-3 w-3 text-muted-foreground" />
                        </button>
                      ))}
                      {typed && !typedIsCompany ? (
                        <button
                          type="button"
                          onClick={() => { setStep({ kind: "company", company: typed, contactType: "trade" }); setPerson(""); }}
                          className="w-full flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-[hsl(var(--mdt-hover))]"
                          data-testid="attendee-add-company"
                        >
                          <Building2 className="h-3 w-3 text-muted-foreground flex-shrink-0" />
                          <span className="flex-1 min-w-0 truncate text-[13px]">Add “{typed}” as a company…</span>
                          <ChevronRight className="h-3 w-3 text-muted-foreground" />
                        </button>
                      ) : companiesShown.length === 0 ? (
                        <p className="px-2 py-1 text-[12px] text-muted-foreground" data-testid="attendee-companies-empty">
                          Type a company name, then pick or type the person.
                        </p>
                      ) : null}
                    </Section>
                  )}
                  <Section title="Other / Guest">
                    <button
                      type="button"
                      onClick={() => { setStep({ kind: "guest" }); setPerson(q.trim()); setGuestExtra(""); }}
                      className="w-full flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-[hsl(var(--mdt-hover))]"
                      data-testid="attendee-add-guest"
                    >
                      <UserPlus className="h-3 w-3 text-muted-foreground" />
                      <span className="text-[13px]">{q.trim() ? `Add “${q.trim()}” as a guest` : "Add a guest…"}</span>
                    </button>
                  </Section>
                </div>
              </>
            )}

            {step.kind === "company" && (() => {
              const co = companies.find((c) => c.company === step.company);
              const people = (co?.people ?? []).filter((p) => !chosen({ name: p.name, contactId: p.id }));
              const typedExists = people.some((p) => p.name.toLowerCase() === person.trim().toLowerCase());
              return (
                <div className="p-1" data-testid="attendee-step-company">
                  <button type="button" onClick={() => setStep({ kind: "list" })} className="flex items-center gap-1 px-2 h-7 text-xs text-muted-foreground hover:text-foreground">
                    <ArrowLeft className="h-3 w-3" />{step.company}
                  </button>
                  {people.length > 0 && (
                    <Section title="People on file">
                      {people.map((p) => (
                        <Row
                          key={p.id}
                          c={{ key: `contact:${p.id}`, attendee: { name: p.name, contactId: p.id, company: step.company, kind: "trade" }, label: p.name, detail: p.position || undefined }}
                        />
                      ))}
                    </Section>
                  )}
                  <div className="px-2 pt-1 pb-2 space-y-1.5 border-t border-[hsl(var(--sheet-border))] mt-1">
                    <p className="text-[11px] text-muted-foreground pt-1">Who attended from {step.company}?</p>
                    <input
                      autoFocus
                      value={person}
                      onChange={(e) => setPerson(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addTradePerson(); } }}
                      placeholder="Name, e.g. Dave"
                      className="h-7 w-full rounded-md border border-[hsl(var(--sheet-border))] bg-transparent px-2 text-xs outline-none focus:ring-1 focus:ring-border"
                      data-testid="input-trade-person"
                    />
                    {person.trim() && !typedExists && (
                      <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                        <Checkbox checked={saveContact} onCheckedChange={(v) => setSaveContact(v === true)} className="h-3.5 w-3.5" data-testid="checkbox-save-contact" />
                        Save as a contact on {step.company}
                      </label>
                    )}
                    <button
                      type="button"
                      disabled={!person.trim() || createContact.isPending}
                      onClick={() => void addTradePerson()}
                      className="h-6 px-2 rounded-md bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                      data-testid="button-add-trade-person"
                    >
                      Add {person.trim() ? `${person.trim()} · ${step.company}` : ""}
                    </button>
                  </div>
                </div>
              );
            })()}

            {step.kind === "guest" && (
              <div className="p-2 space-y-1.5" data-testid="attendee-step-guest">
                <button type="button" onClick={() => setStep({ kind: "list" })} className="flex items-center gap-1 h-6 text-xs text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="h-3 w-3" />Guest
                </button>
                <input
                  autoFocus
                  value={person}
                  onChange={(e) => setPerson(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addGuest(); } }}
                  placeholder="Name, e.g. Mark Evans"
                  className="h-7 w-full rounded-md border border-[hsl(var(--sheet-border))] bg-transparent px-2 text-xs outline-none focus:ring-1 focus:ring-border"
                  data-testid="input-guest-name"
                />
                <input
                  value={guestExtra}
                  onChange={(e) => setGuestExtra(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addGuest(); } }}
                  placeholder="Role or company (optional), e.g. Certifier"
                  className="h-7 w-full rounded-md border border-[hsl(var(--sheet-border))] bg-transparent px-2 text-xs outline-none focus:ring-1 focus:ring-border"
                  data-testid="input-guest-role"
                />
                <button
                  type="button"
                  disabled={!person.trim()}
                  onClick={addGuest}
                  className="h-6 px-2 rounded-md bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
                  data-testid="button-add-guest"
                >
                  Add guest
                </button>
              </div>
            )}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
