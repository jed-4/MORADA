import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  DOCUMENT_TYPES, DOCUMENT_TYPE_INFO, MAX_PADDING, PREFIX_RE, formatNumber, numberSettingsProblem, numberStem,
  type DocumentNumberSettings, type DocumentType, type NumberScope,
} from "@shared/documentNumbers";

const KEY = ["/api/document-numbering"];
interface View {
  settings: DocumentNumberSettings;
  nextNumbers: Partial<Record<DocumentType, number>>;
  sampleJob: { name: string; jobNumber: string } | null;
}
const COLS = "md:grid md:grid-cols-[minmax(130px,1.3fr)_110px_150px_84px_110px_minmax(150px,1fr)] md:items-center md:gap-3";

/** Settings > System Configuration > Documents: what every new document is numbered from. */
export function DocumentNumberingSettings() {
  const { toast } = useToast();
  const { data, isLoading, isError } = useQuery<View>({ queryKey: KEY, staleTime: 0, refetchOnMount: "always" });
  const [rules, setRules] = useState<DocumentNumberSettings | null>(null);
  // Only the company-wide numbers someone typed; the rest carry on by themselves.
  const [next, setNext] = useState<Partial<Record<DocumentType, string>>>({});

  const reset = () => { if (data) { setRules(data.settings); setNext({}); } };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reset, [data]);

  const save = useMutation({
    mutationFn: () => apiRequest("/api/document-numbering", "PUT", { settings: rules, nextNumbers: next }) as Promise<View>,
    onSuccess: (view) => {
      queryClient.setQueryData(KEY, view);
      queryClient.invalidateQueries({ queryKey: ["/api/document-numbers/next"] });
      toast({ title: "Numbering saved", description: "New documents use it from now on. Existing numbers haven't changed." });
    },
    onError: (e: any) => toast({ title: "Not saved", description: e?.payload?.error ?? "Please try again.", variant: "destructive" }),
  });

  const problem = useMemo(() => {
    if (!rules) return null;
    const p = numberSettingsProblem(rules);
    if (p) return p;
    const bad = DOCUMENT_TYPES.find((t) => next[t] !== undefined && rules[t].scope === "company" && !/^[1-9]\d{0,5}$/.test(next[t]!));
    return bad ? `${DOCUMENT_TYPE_INFO[bad].label}: enter the next number, from 1 to 999999.` : null;
  }, [rules, next]);

  if (isError) return <p className="text-sm text-destructive">Couldn't load document numbering. Refresh to try again.</p>;
  if (isLoading || !rules || !data) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const dirty = Object.keys(next).length > 0 || JSON.stringify(rules) !== JSON.stringify(data.settings);
  const set = (type: DocumentType, patch: Partial<DocumentNumberSettings[DocumentType]>) =>
    setRules((r) => ({ ...r!, [type]: { ...r![type], ...patch } }));
  const job = data.sampleJob?.jobNumber ?? "6702";

  return (
    <Card
      // Inside the page's own form: Enter here must not save the other tabs.
      onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault(); }}
      data-testid="document-numbering-settings"
    >
      <CardHeader>
        <CardTitle>Document Numbering</CardTitle>
        <CardDescription>
          Used for every new document. Existing numbers never change.{" "}
          {data.sampleJob ? `Previews use ${data.sampleJob.name} (job ${job}).` : `Previews use ${job} as an example job number.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className={`${COLS} hidden border-b border-border pb-2 text-xs font-medium text-muted-foreground`}>
          <span>Document</span><span>Prefix</span><span>Scope</span><span>Padding</span><span>Next number</span><span>Preview</span>
        </div>
        {DOCUMENT_TYPES.map((type) => {
          const info = DOCUMENT_TYPE_INFO[type];
          const rule = rules[type];
          const company = rule.scope === "company";
          // Known only for a run that is already company-wide under this prefix.
          const saved = data.settings[type];
          const current = saved.scope === "company" && saved.prefix === rule.prefix ? data.nextNumbers[type] : undefined;
          const shown = next[type] ?? (current ? String(current) : "");
          const sequence = company ? Number(shown) || 1 : 1;
          return (
            <div key={type} className={`${COLS} grid grid-cols-2 gap-x-3 gap-y-2 border-b border-border/60 py-3 last:border-0 md:py-2`} data-testid={`row-numbering-${type}`}>
              <span className="col-span-2 text-sm font-medium md:col-span-1">{info.label}</span>
              <label className="block text-xs font-normal text-muted-foreground">
                <span className="mb-1 block md:hidden">Prefix</span>
                <Input
                  value={rule.prefix} maxLength={8} className="h-8 text-foreground" aria-label={`${info.label} prefix`}
                  aria-invalid={!PREFIX_RE.test(rule.prefix)}
                  onChange={(e) => set(type, { prefix: e.target.value.toUpperCase().replace(/\s/g, "") })}
                  data-testid={`input-prefix-${type}`}
                />
              </label>
              <div className="text-xs text-muted-foreground">
                <span className="mb-1 block md:hidden">Scope</span>
                {info.fixedScope ? (
                  <span className="flex h-8 items-center text-sm" title="Some bills have no job">Company-wide</span>
                ) : (
                  <Select value={rule.scope} onValueChange={(v) => v && set(type, { scope: v as NumberScope })}>
                    <SelectTrigger className="h-8 text-foreground" aria-label={`${info.label} scope`} data-testid={`select-scope-${type}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="project">Per project</SelectItem>
                      <SelectItem value="company">Company-wide</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
              <label className="block text-xs font-normal text-muted-foreground">
                <span className="mb-1 block md:hidden">Padding</span>
                <Input
                  type="number" min={1} max={MAX_PADDING} value={rule.padding || ""} className="h-8 text-foreground" aria-label={`${info.label} padding`}
                  onChange={(e) => set(type, { padding: Number(e.target.value) })}
                  data-testid={`input-padding-${type}`}
                />
              </label>
              <label className="block text-xs font-normal text-muted-foreground">
                <span className="mb-1 block md:hidden">Next number</span>
                {company ? (
                  <Input
                    inputMode="numeric" value={shown} placeholder="1" className="h-8 tabular-nums text-foreground" aria-label={`${info.label} next number`}
                    onChange={(e) => setNext((n) => ({ ...n, [type]: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
                    data-testid={`input-next-${type}`}
                  />
                ) : (
                  <span className="flex h-8 items-center">Per project</span>
                )}
              </label>
              <div className="col-span-2 md:col-span-1">
                <span className="whitespace-nowrap rounded-md bg-muted px-2 py-1 text-sm tabular-nums" data-testid={`text-preview-${type}`}>
                  {formatNumber(numberStem(rule, job), sequence, Math.min(Math.max(rule.padding || 1, 1), MAX_PADDING))}
                </span>
              </div>
            </div>
          );
        })}
        <p className="pt-3 text-xs text-muted-foreground">
          Estimate and proposal revisions follow the number (Rev B). Suppliers on an RFQ add a letter (-A, -B). A document with no project, such as company minutes, leaves the job number out.
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-4">
          {problem && <p className="mr-auto text-sm text-destructive" role="alert" data-testid="text-numbering-problem">{problem}</p>}
          <Button type="button" variant="outline" onClick={reset} disabled={!dirty || save.isPending} data-testid="button-discard-numbering">Discard changes</Button>
          <Button type="button" onClick={() => save.mutate()} disabled={!dirty || !!problem || save.isPending} data-testid="button-save-numbering">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save numbering
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
