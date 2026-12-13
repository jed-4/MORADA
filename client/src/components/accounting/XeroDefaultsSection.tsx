// Xero defaults: tracking categories and the default accounts / tax rate
// used when a bill or client-invoice line has none of its own. Lives on
// Business → Accounting (moved from Settings → Integrations, where
// connecting and disconnecting Xero stays).

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { FALLBACK_SALES_TAX_RATES } from "@shared/xeroSalesTax";

type XeroAccount = { code: string; name: string; type: string; accountId: string };

export function XeroDefaultsSection({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast();
  const [tc1Id, setTc1Id] = useState("");
  const [tc2Id, setTc2Id] = useState("");

  const { data: xeroStatus } = useQuery<{
    connected: boolean;
    trackingCategory1Id?: string;
    trackingCategory2Id?: string;
  }>({ queryKey: ["/api/xero/status"] });
  const connected = !!xeroStatus?.connected;

  const { data: trackingCategories } = useQuery<Array<{ trackingCategoryId: string; name: string }>>({
    queryKey: ["/api/xero/tracking-categories"],
    enabled: connected,
  });
  useEffect(() => {
    if (xeroStatus?.trackingCategory1Id) setTc1Id(xeroStatus.trackingCategory1Id);
    if (xeroStatus?.trackingCategory2Id) setTc2Id(xeroStatus.trackingCategory2Id);
  }, [xeroStatus]);

  const { data: companySettings } = useQuery<{
    clientInvoiceDefaultXeroAccount?: string | null;
    clientInvoiceDefaultXeroTaxType?: string | null;
    billDefaultXeroAccount?: string | null;
  }>({ queryKey: ["/api/company-settings"] });
  const { data: xeroAccounts = [] } = useQuery<XeroAccount[]>({ queryKey: ["/api/xero/accounts"], enabled: connected });
  const { data: revenueAccounts = [] } = useQuery<XeroAccount[]>({ queryKey: ["/api/xero/accounts?kind=revenue"], enabled: connected });
  const { data: salesTaxRates = [] } = useQuery<Array<{ taxType: string; name: string }>>({
    queryKey: ["/api/xero/tax-rates"],
    enabled: connected,
  });

  const saveSetting = useMutation({
    mutationFn: (patch: Record<string, string | null>) => apiRequest("/api/company-settings", "PATCH", patch),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Saved" });
    },
    onError: () => toast({ title: "Couldn't save", variant: "destructive" }),
  });

  const saveTracking = useMutation({
    mutationFn: () => {
      const tc1 = trackingCategories?.find((t) => t.trackingCategoryId === tc1Id);
      const tc2 = trackingCategories?.find((t) => t.trackingCategoryId === tc2Id);
      return apiRequest("/api/xero/settings", "PATCH", {
        trackingCategory1Id: tc1Id,
        trackingCategory1Name: tc1?.name || "",
        trackingCategory2Id: tc2Id,
        trackingCategory2Name: tc2?.name || "",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/xero/status"] });
      toast({ title: "Tracking categories saved" });
    },
    onError: (e: any) => toast({ title: "Couldn't save", description: e?.message, variant: "destructive" }),
  });

  if (!connected) {
    return <p className="text-sm text-muted-foreground">Connect Xero under Settings → Integrations to set these.</p>;
  }

  const byName = (list: XeroAccount[]) =>
    [...list].sort((a, b) => (a.name || "").localeCompare(b.name || "")).map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }));

  return (
    <div className="space-y-5" data-testid="accounting-xero-defaults">
      <div className="space-y-3">
        <div>
          <h4 className="text-sm font-medium">Tracking categories</h4>
          <p className="text-xs text-muted-foreground">So cost codes and jobs are tagged on bills in Xero.</p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[
            { label: "Cost codes (TC1)", value: tc1Id, set: setTc1Id, hint: "Map each cost code to an option in this category" },
            { label: "Jobs / projects (TC2)", value: tc2Id, set: setTc2Id, hint: "Projects link to an option in this category, matched by name" },
          ].map((f) => (
            <div key={f.label} className="space-y-1.5">
              <label className="text-xs font-medium">{f.label}</label>
              <Select value={f.value} onValueChange={f.set} disabled={!canEdit}>
                <SelectTrigger>
                  <SelectValue placeholder="Select tracking category..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {trackingCategories?.map((tc) => (
                    <SelectItem key={tc.trackingCategoryId} value={tc.trackingCategoryId}>
                      {tc.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{f.hint}</p>
            </div>
          ))}
        </div>
        {canEdit && (
          <Button size="sm" onClick={() => saveTracking.mutate()} disabled={saveTracking.isPending}>
            {saveTracking.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save tracking categories
          </Button>
        )}
      </div>

      <div className="space-y-3">
        <div>
          <h4 className="text-sm font-medium">Default accounts</h4>
          <p className="text-xs text-muted-foreground">
            Used when a line has no account of its own. Without a sales account, progress claims and variations have no
            account to post to and Xero rejects them.
          </p>
        </div>
        {!companySettings?.clientInvoiceDefaultXeroAccount && (
          <div
            className="flex items-start gap-2 rounded-md border border-status-warning/40 bg-status-warning-bg p-3"
            data-testid="alert-no-default-sales-account"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-status-warning" />
            <p className="text-xs text-status-warning">No sales account set. Client invoices won't sync until you choose one.</p>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Client invoices (sales)</label>
            <SearchableSelect
              value={companySettings?.clientInvoiceDefaultXeroAccount || ""}
              onValueChange={(v) => saveSetting.mutate({ clientInvoiceDefaultXeroAccount: v || null })}
              disabled={!canEdit || saveSetting.isPending}
              allowClear
              placeholder="Select account..."
              searchPlaceholder="Search accounts..."
              emptyMessage="No sales accounts found."
              triggerClassName="w-full"
              data-testid="select-default-xero-account"
              options={byName(revenueAccounts)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Client invoices (tax rate)</label>
            <SearchableSelect
              value={companySettings?.clientInvoiceDefaultXeroTaxType || "OUTPUT"}
              onValueChange={(v) => saveSetting.mutate({ clientInvoiceDefaultXeroTaxType: v || null })}
              disabled={!canEdit || saveSetting.isPending}
              placeholder="GST on Income"
              searchPlaceholder="Search tax rates..."
              emptyMessage="No tax rates found."
              triggerClassName="w-full"
              data-testid="select-default-xero-tax-type"
              options={(salesTaxRates.length > 0 ? salesTaxRates : FALLBACK_SALES_TAX_RATES).map((r) => ({ value: r.taxType, label: r.name }))}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Bills (expense)</label>
            <SearchableSelect
              value={companySettings?.billDefaultXeroAccount || ""}
              onValueChange={(v) => saveSetting.mutate({ billDefaultXeroAccount: v || null })}
              disabled={!canEdit || saveSetting.isPending}
              allowClear
              placeholder="Select account..."
              searchPlaceholder="Search accounts..."
              emptyMessage="No accounts found."
              triggerClassName="w-full"
              data-testid="select-bill-default-xero-account"
              options={byName(xeroAccounts)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
