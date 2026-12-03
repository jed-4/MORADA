import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { SearchableSelect, type SearchableSelectOption } from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DEFECT_RESPONSIBLE, DEFECT_RESPONSIBLE_LABELS, type DefectResponsible } from "@shared/defects";
import type { TeamUserOption } from "./defectHooks";

const ANYONE = "__anyone__";

export interface TradeContactOption {
  id: string;
  label: string;
  email: string | null;
  contactType: string | null;
}

/** A contact's display name: the company if there is one. */
export function contactLabel(c: { company?: string | null; name?: string | null }): string {
  return (c.company?.trim() || c.name?.trim() || "Unnamed") as string;
}

/**
 * Contacts a defect can go to. Trades first; suppliers and others behind a
 * collapsed group; never clients or team (they're picked another way).
 */
export function useTradeContacts(): TradeContactOption[] {
  const { data = [] } = useQuery<any[]>({ queryKey: ["/api/contacts"] });
  return useMemo(
    () => data
      .filter((c) => c && c.id && c.contactType !== "client" && c.contactType !== "team")
      .map((c) => ({
        id: c.id as string,
        label: contactLabel(c),
        email: (c.email ?? null) as string | null,
        contactType: (c.contactType ?? null) as string | null,
      }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    [data],
  );
}

const OTHERS = "Suppliers & others";

export function TradeContactSelect({
  value,
  fallbackName,
  disabled,
  onChange,
  testId = "select-trade-contact",
}: {
  value: string | null;
  fallbackName?: string | null;
  disabled?: boolean;
  onChange: (id: string | null) => void;
  testId?: string;
}) {
  const contacts = useTradeContacts();
  const options: SearchableSelectOption[] = useMemo(() => {
    const opts: SearchableSelectOption[] = [];
    // Keep a contact that's no longer listed selectable, or the trigger goes blank.
    if (value && !contacts.some((c) => c.id === value)) {
      opts.push({ value, label: fallbackName || "Current trade", group: "Trades" });
    }
    for (const c of contacts) {
      opts.push({
        value: c.id,
        label: c.label,
        description: c.email ?? undefined,
        group: c.contactType === "trade" ? "Trades" : OTHERS,
      });
    }
    // Trades group first.
    return opts.sort((a, b) => (a.group === b.group ? 0 : a.group === "Trades" ? -1 : 1));
  }, [contacts, value, fallbackName]);

  return (
    <SearchableSelect
      options={options}
      value={value ?? undefined}
      onValueChange={(v) => onChange(v || null)}
      placeholder="Pick the trade company"
      searchPlaceholder="Search trades…"
      emptyMessage="No trade found. Add them in Contacts first."
      disabled={disabled}
      allowClear
      collapsedGroups={[OTHERS]}
      data-testid={testId}
    />
  );
}

export interface ResponsibleValue {
  responsible: DefectResponsible | null;
  assignedContactId: string | null;
  responsibleUserId: string | null;
}

/**
 * Who fixes it: Our team (optionally one person) / a Trade company / the
 * Client. Separate from "Checked by" (the owner), who checks and closes it.
 */
export function ResponsibleField({
  value,
  onChange,
  teamUsers,
  fallbackContactName,
  fallbackUserName,
  disabled,
  testIdPrefix = "responsible",
}: {
  value: ResponsibleValue;
  onChange: (v: ResponsibleValue) => void;
  teamUsers: TeamUserOption[];
  fallbackContactName?: string | null;
  fallbackUserName?: string | null;
  disabled?: boolean;
  testIdPrefix?: string;
}) {
  const pick = (r: DefectResponsible | null) => {
    if (r === value.responsible) return;
    onChange({
      responsible: r,
      assignedContactId: r === "trade" ? value.assignedContactId : null,
      responsibleUserId: r === "team" ? value.responsibleUserId : null,
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex rounded-md border border-border bg-muted/30 p-0.5 h-9" role="radiogroup" aria-label="Who fixes it">
        {[...DEFECT_RESPONSIBLE, null].map((r) => {
          const active = value.responsible === r;
          const label = r ? DEFECT_RESPONSIBLE_LABELS[r] : "Not set";
          return (
            <button
              key={r ?? "none"}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => pick(r)}
              className={`flex-1 rounded text-xs font-medium transition-colors disabled:cursor-default ${
                active ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              } ${r === null ? "flex-[0.8]" : ""}`}
              data-testid={`${testIdPrefix}-${r ?? "none"}`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {value.responsible === "trade" && (
        <TradeContactSelect
          value={value.assignedContactId}
          fallbackName={fallbackContactName}
          disabled={disabled}
          onChange={(id) => onChange({ ...value, assignedContactId: id })}
          testId={`${testIdPrefix}-contact`}
        />
      )}

      {value.responsible === "team" && (
        <Select
          value={value.responsibleUserId ?? ANYONE}
          onValueChange={(v) => onChange({ ...value, responsibleUserId: v === ANYONE ? null : v })}
          disabled={disabled}
        >
          <SelectTrigger className="h-9" data-testid={`${testIdPrefix}-user`}>
            <SelectValue placeholder="Anyone on our team" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANYONE}>Anyone on our team</SelectItem>
            {value.responsibleUserId && !teamUsers.some((u) => u.id === value.responsibleUserId) && (
              <SelectItem value={value.responsibleUserId}>{fallbackUserName || "Former team member"}</SelectItem>
            )}
            {teamUsers.map((u) => (
              <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {value.responsible === "client" && (
        <p className="text-[11px] text-muted-foreground">
          For things the client sorts out — their own supplied items, access, and so on.
        </p>
      )}
    </div>
  );
}
