// Business → Accounting: how Morada reads and shows the company's Xero data.
// One place for the choices every money screen uses — which bank accounts
// are operating cash, short names, hidden accounts, cash adjustments, GST &
// BAS, cashflow assumptions, Xero default accounts and when Xero is read.
// READ-ONLY to Xero: nothing here writes to Xero.

import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NumericInput } from "@/components/ui/numeric-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { usePermission } from "@/hooks/use-permission";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { formatCents } from "@shared/money";
import { BANK_ACCOUNT_PURPOSES, type BankAccountPurpose, type FinancialSummaryFigures } from "@shared/financialSummary";
import { AdjustmentsEditor, invalidateCash } from "@/components/business-widgets/BusinessFinancialsWidget";
import { XeroDefaultsSection } from "@/components/accounting/XeroDefaultsSection";
import { SETTINGS_KEY, type SettingsResponse } from "@/components/cashflow/cashflowShared";
import type { CashflowSettings } from "@shared/schema";

const BANK_KEY = ["/api/business/bank-accounts"];

interface BankRow {
  id: string;
  name: string;
  xeroName: string;
  purpose: BankAccountPurpose;
  hidden: boolean;
  operating: boolean;
  balanceCents: number;
  bankCents: number;
  adjustCents: number;
}

type BankResponse =
  | { status: "not_connected" }
  | { status: "error"; error: string }
  | {
      status: "ok";
      fetchedAt: string;
      nextReadAt: string | null;
      stale: boolean;
      error: string | null;
      operatingSource: "cashflow" | "all";
      operatingCents: number;
      allTotalCents: number;
      accounts: BankRow[];
      adjustments: FinancialSummaryFigures["cash"]["adjustments"];
    };

const fieldClass =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35";

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("en-AU", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "—";

/** Saves a Cashflow setting and refreshes every screen that uses it. */
function useSaveCashflow() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: (patch: Partial<CashflowSettings>) => apiRequest("/api/cashflow/settings", "PATCH", patch),
    onSuccess: () => void invalidateCash(),
    onError: () => toast({ title: "Couldn't save", variant: "destructive" }),
  });
}

function Section({ title, description, children, testId, action }: { title: string; description: ReactNode; children: ReactNode; testId: string; action?: ReactNode }) {
  return (
    <Card data-testid={testId}>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-3">
        <div className="space-y-1">
          <CardTitle className="text-base">{title}</CardTitle>
          <CardDescription className="text-xs">{description}</CardDescription>
        </div>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** A number saved when the field loses focus (not on every keystroke). */
function NumberField({
  value,
  onSave,
  disabled,
  integer,
  min,
  max,
  testId,
}: {
  value: number | null;
  onSave: (v: number | null) => void;
  disabled?: boolean;
  integer?: boolean;
  min?: number;
  max?: number;
  testId?: string;
}) {
  const [draft, setDraft] = useState<number | null>(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <NumericInput
      value={draft}
      onCommit={setDraft}
      onBlur={() => {
        if (draft !== value) onSave(draft);
      }}
      disabled={disabled}
      integer={integer}
      min={min}
      max={max}
      className={fieldClass}
      data-testid={testId}
    />
  );
}

// ── Bank accounts ───────────────────────────────────────────────────────────

function ShortNameInput({ row, disabled }: { row: BankRow; disabled: boolean }) {
  const save = useSaveAccount();
  const current = row.name === row.xeroName ? "" : row.name;
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);
  return (
    <Input
      value={text}
      placeholder={row.xeroName}
      maxLength={40}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text.trim() !== current) save.mutate({ id: row.id, patch: { displayName: text.trim() || null } });
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className="h-8"
      data-testid={`accounting-account-name-${row.id}`}
    />
  );
}

function useSaveAccount() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<BankRow, "purpose" | "hidden">> & { displayName?: string | null } }) =>
      apiRequest(`/api/business/bank-accounts/${encodeURIComponent(id)}`, "PUT", patch),
    onSuccess: () => void invalidateCash(),
    onError: () => toast({ title: "Couldn't save", variant: "destructive" }),
  });
}

function BankAccountsSection({ data, canEdit, settings }: { data: Extract<BankResponse, { status: "ok" }>; canEdit: boolean; settings: CashflowSettings | null }) {
  const saveAccount = useSaveAccount();
  const saveCf = useSaveCashflow();
  const operating = new Set(data.accounts.filter((a) => a.operating).map((a) => a.id));
  const toggleOperating = (id: string, on: boolean) => {
    const next = new Set(operating);
    if (on) next.add(id);
    else next.delete(id);
    if (next.size === 0) return;
    saveCf.mutate({ bankAccountIds: Array.from(next) });
  };
  const visible = data.accounts.filter((a) => !a.hidden);
  const sorted = [...data.accounts].sort((a, b) => Number(a.hidden) - Number(b.hidden) || b.balanceCents - a.balanceCents);

  return (
    <Section
      title="Bank accounts"
      testId="accounting-bank-accounts"
      description="Every Xero bank account. Ticked accounts add up to operating cash — the figure the dashboard, KPIs, buffer and cashflow forecast use. Short names show everywhere in Morada; Xero keeps its own."
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="py-2 pr-3 font-medium">Account</th>
              <th className="w-[150px] py-2 pr-3 font-medium">Purpose</th>
              <th className="w-[90px] py-2 pr-3 text-center font-medium">Operating</th>
              <th className="w-[70px] py-2 pr-3 text-center font-medium">Hide</th>
              <th className="w-[130px] py-2 text-right font-medium">Balance</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((a) => (
              <tr key={a.id} className={cn("border-b last:border-0", a.hidden && "opacity-60")} data-testid={`accounting-account-${a.id}`}>
                <td className="py-2 pr-3">
                  <ShortNameInput row={a} disabled={!canEdit} />
                  {a.name !== a.xeroName && <div className="mt-0.5 truncate text-[11px] text-muted-foreground">Xero: {a.xeroName}</div>}
                </td>
                <td className="py-2 pr-3">
                  <Select
                    value={a.purpose}
                    disabled={!canEdit}
                    onValueChange={(v) => v && saveAccount.mutate({ id: a.id, patch: { purpose: v as BankAccountPurpose } })}
                  >
                    <SelectTrigger className="h-8" data-testid={`accounting-account-purpose-${a.id}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BANK_ACCOUNT_PURPOSES.map((p) => (
                        <SelectItem key={p.value} value={p.value}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </td>
                <td className="py-2 pr-3 text-center">
                  <Checkbox
                    checked={a.operating}
                    disabled={!canEdit || saveCf.isPending || (a.operating && operating.size === 1) || a.hidden}
                    onCheckedChange={(v) => toggleOperating(a.id, v === true)}
                    data-testid={`accounting-account-operating-${a.id}`}
                  />
                </td>
                <td className="py-2 pr-3 text-center">
                  {a.operating && !a.hidden ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span>
                          <Switch checked={false} disabled />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>Untick Operating first</TooltipContent>
                    </Tooltip>
                  ) : (
                    <Switch
                      checked={a.hidden}
                      disabled={!canEdit}
                      onCheckedChange={(v) => saveAccount.mutate({ id: a.id, patch: { hidden: v } })}
                      data-testid={`accounting-account-hidden-${a.id}`}
                    />
                  )}
                </td>
                <td className="py-2 text-right tabular-nums">
                  {formatCents(a.balanceCents)}
                  {a.adjustCents !== 0 && (
                    <div className="text-[11px] text-muted-foreground">Xero {formatCents(a.bankCents)}</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t text-sm font-medium">
              <td className="pt-3" colSpan={4}>
                Operating cash
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  · {operating.size} {operating.size === 1 ? "account" : "accounts"}
                  {data.operatingSource === "all" && " (none ticked yet, so every account counts)"}
                </span>
              </td>
              <td className="pt-3 text-right tabular-nums" data-testid="accounting-operating-total">
                {formatCents(data.operatingCents)}
              </td>
            </tr>
            <tr className="text-sm">
              <td className="pt-1 text-muted-foreground" colSpan={4}>
                All accounts <span className="text-xs">· {visible.length} shown{data.accounts.length > visible.length ? `, ${data.accounts.length - visible.length} hidden` : ""}</span>
              </td>
              <td className="pt-1 text-right tabular-nums text-muted-foreground" data-testid="accounting-all-total">
                {formatCents(data.allTotalCents)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {settings?.manualOpeningBalanceCents != null && (
        <ManualBalanceNote canEdit={canEdit} />
      )}
    </Section>
  );
}

/** Xero is connected but the forecast starts from a typed-in balance. */
function ManualBalanceNote({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast();
  const sync = useMutation({
    mutationFn: () => apiRequest("/api/cashflow/opening-balance/sync", "POST"),
    onSuccess: () => void invalidateCash(),
    onError: () => toast({ title: "Couldn't read Xero", variant: "destructive" }),
  });
  return (
    <div className="mt-3 flex items-center justify-between gap-3 rounded-md border border-status-warning/40 bg-status-warning-bg p-3 text-xs text-status-warning">
      <span>The cashflow forecast starts from a balance typed in by hand, not these accounts.</span>
      {canEdit && (
        <Button size="sm" variant="outline" className="h-7" onClick={() => sync.mutate()} disabled={sync.isPending}>
          Use Xero instead
        </Button>
      )}
    </div>
  );
}

/** No Xero: the forecast starts from today's balance, typed in. */
function ManualBalanceSection({ settings, canEdit }: { settings: CashflowSettings | null; canEdit: boolean }) {
  const save = useSaveCashflow();
  return (
    <Section
      title="Bank balance"
      testId="accounting-manual-balance"
      description="Xero isn't connected, so enter today's bank balance for the cashflow forecast. Connect Xero under Settings → Integrations to read every account."
    >
      <div className="max-w-xs space-y-1.5">
        <Label>Today's balance ($)</Label>
        <NumberField
          value={settings?.manualOpeningBalanceCents == null ? null : settings.manualOpeningBalanceCents / 100}
          onSave={(v) => save.mutate({ manualOpeningBalanceCents: v == null ? null : Math.round(v * 100) })}
          disabled={!canEdit}
          testId="accounting-manual-opening"
        />
      </div>
    </Section>
  );
}

// ── GST & BAS, cashflow assumptions ─────────────────────────────────────────

function GstSection({ s, canEdit }: { s: CashflowSettings; canEdit: boolean }) {
  const save = useSaveCashflow();
  return (
    <Section
      title="GST & BAS"
      testId="accounting-gst"
      description="How the dashboard's GST to set aside and the forecast's BAS payments are worked out."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="space-y-1.5">
          <Label>GST basis</Label>
          <Select value={s.gstBasis === "accrual" ? "accrual" : "cash"} disabled={!canEdit} onValueChange={(v) => v && save.mutate({ gstBasis: v })}>
            <SelectTrigger data-testid="accounting-gst-basis"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="cash">Cash (when paid)</SelectItem>
              <SelectItem value="accrual">Accrual (when invoiced)</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">As registered with the ATO.</p>
        </div>
        <div className="space-y-1.5">
          <Label>BAS lodged</Label>
          <Select value={s.basFrequency === "monthly" ? "monthly" : "quarterly"} disabled={!canEdit} onValueChange={(v) => v && save.mutate({ basFrequency: v })}>
            <SelectTrigger data-testid="accounting-bas-frequency"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="quarterly">Quarterly</SelectItem>
              <SelectItem value="monthly">Monthly</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div className="space-y-0.5">
            <Label>Lodged by an agent</Label>
            <p className="text-xs text-muted-foreground">Later quarterly due dates.</p>
          </div>
          <Switch checked={s.basViaAgent} disabled={!canEdit} onCheckedChange={(v) => save.mutate({ basViaAgent: v })} data-testid="accounting-bas-agent" />
        </div>
      </div>
    </Section>
  );
}

function CashflowSection({ s, canEdit }: { s: CashflowSettings; canEdit: boolean }) {
  const save = useSaveCashflow();
  return (
    <Section
      title="Cashflow assumptions"
      testId="accounting-cashflow"
      description="Used by the cashflow forecast and the dashboard's cash buffer, for the whole business."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Safety buffer ($)</Label>
          <NumberField value={s.bufferCents / 100} min={0} disabled={!canEdit} onSave={(v) => save.mutate({ bufferCents: Math.round((v ?? 0) * 100) })} testId="accounting-buffer" />
          <p className="text-xs text-muted-foreground">Warns when operating cash drops below this.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Clients pay after (days)</Label>
          <NumberField integer value={s.clientPayDays} min={0} max={365} disabled={!canEdit} onSave={(v) => save.mutate({ clientPayDays: v ?? 0 })} testId="accounting-client-days" />
        </div>
        <div className="space-y-1.5">
          <Label>You pay suppliers after (days)</Label>
          <NumberField integer value={s.supplierPayDays} min={0} max={365} disabled={!canEdit} onSave={(v) => save.mutate({ supplierPayDays: v ?? 0 })} testId="accounting-supplier-days" />
        </div>
        <div className="space-y-1.5">
          <Label>Default margin (%)</Label>
          <NumberField integer value={s.defaultMarginPercent} min={0} max={99} disabled={!canEdit} onSave={(v) => save.mutate({ defaultMarginPercent: v ?? 0 })} testId="accounting-margin" />
          <p className="text-xs text-muted-foreground">Estimates costs for jobs with no budget.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Forecast shows by</Label>
          <Select value={s.defaultPeriod === "fortnight" ? "fortnight" : "month"} disabled={!canEdit} onValueChange={(v) => v && save.mutate({ defaultPeriod: v })}>
            <SelectTrigger data-testid="accounting-period"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="month">Month</SelectItem>
              <SelectItem value="fortnight">Fortnight</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Pay cycle starts</Label>
          <Input
            type="date"
            defaultValue={s.fortnightAnchor ?? ""}
            key={s.fortnightAnchor ?? ""}
            disabled={!canEdit}
            onBlur={(e) => {
              const v = e.target.value || null;
              if (v !== (s.fortnightAnchor ?? null)) save.mutate({ fortnightAnchor: v });
            }}
            data-testid="accounting-pay-cycle"
          />
          <p className="text-xs text-muted-foreground">Lines fortnights up with pay days.</p>
        </div>
      </div>
    </Section>
  );
}

// ── Xero reads ──────────────────────────────────────────────────────────────

function XeroReadsSection({ data }: { data: Extract<BankResponse, { status: "ok" }> }) {
  const { toast } = useToast();
  const refresh = useMutation({
    mutationFn: () => apiRequest("/api/business/bank-accounts?refresh=1", "GET"),
    onSuccess: (fresh: BankResponse) => {
      queryClient.setQueryData(BANK_KEY, fresh);
      void invalidateCash();
    },
    onError: () => toast({ title: "Couldn't read Xero", variant: "destructive" }),
  });
  return (
    <Section
      title="Xero reads"
      testId="accounting-xero-reads"
      description="Morada reads bank balances, invoices, bills and the P&L from Xero at 4am and 12pm (Sydney), so every screen shows the same figures all day. It never writes to Xero."
      action={
        <Button size="sm" variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending} data-testid="accounting-refresh">
          {refresh.isPending ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
          Refresh now
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-4 text-sm md:max-w-md">
        <div>
          <div className="text-xs text-muted-foreground">Last read</div>
          <div data-testid="accounting-last-read">{when(data.fetchedAt)}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">Next read</div>
          <div>{when(data.nextReadAt)}</div>
        </div>
      </div>
      {data.stale && <p className="mt-2 text-xs text-status-warning">{data.error ?? "Xero couldn't be read"} — showing the last good figures.</p>}
      <p className="mt-2 text-xs text-muted-foreground">Refresh re-reads at most every 5 minutes.</p>
    </Section>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function BusinessAccounting() {
  const canEdit = usePermission("business.cashflow", "edit");
  const [, navigate] = useLocation();
  const bank = useQuery<BankResponse>({ queryKey: BANK_KEY });
  const cf = useQuery<SettingsResponse>({ queryKey: SETTINGS_KEY });
  const settings = cf.data?.settings ?? null;
  const b = bank.data;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4" data-testid="page-accounting">
      <div>
        <h1 className="text-lg font-semibold">Accounting</h1>
        <p className="text-sm text-muted-foreground">
          How Morada reads and shows your Xero figures. These choices apply to every money screen: the dashboard, KPIs and the
          cashflow forecast.
        </p>
      </div>

      {bank.isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : b?.status === "ok" ? (
        <>
          <BankAccountsSection data={b} canEdit={canEdit} settings={settings} />
          <Section
            title="Cash adjustments"
            testId="accounting-adjustments"
            description="Money spoken for but not moved yet, e.g. a transfer to the home loan offset. Operating cash counts the adjusted balance; press Transferred once it's gone through so it isn't taken off twice."
          >
            <AdjustmentsEditor
              accounts={b.accounts.filter((a) => !a.hidden)}
              adjustments={b.adjustments}
              canEdit={canEdit}
              bare
            />
          </Section>
        </>
      ) : b?.status === "not_connected" ? (
        <ManualBalanceSection settings={settings} canEdit={canEdit} />
      ) : (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            {b?.status === "error" ? b.error : "Couldn't load the bank accounts."}
          </CardContent>
        </Card>
      )}

      {settings && <GstSection s={settings} canEdit={canEdit} />}
      {settings && <CashflowSection s={settings} canEdit={canEdit} />}

      <Section
        title="Xero defaults"
        testId="accounting-xero-defaults-card"
        description="Tracking categories and the accounts used when a bill or invoice line has none of its own."
        action={
          <Button size="sm" variant="ghost" onClick={() => navigate("/settings?tab=integrations")} data-testid="accounting-open-integrations">
            Xero connection
          </Button>
        }
      >
        <XeroDefaultsSection canEdit={canEdit} />
      </Section>

      {b?.status === "ok" && <XeroReadsSection data={b} />}
    </div>
  );
}
