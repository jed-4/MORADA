/**
 * Round 5 §30: the estimate's Details tab — its settings as a calm
 * Notion-style property sheet. Replaces the ⋮ → "Layout & settings" popover
 * (which closed itself ~300ms after opening) and the "Edit estimate details"
 * dialog. Each value edits in place and saves on Enter / blur (the header's
 * "Saved" follows it); Esc puts it back. Read-only estimates show the same
 * rows as plain text with one note at the top.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Download, Eye, EyeOff, FileText, LayoutTemplate, Lock, Package, Upload,
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { usePeople } from "@/hooks/use-people";
import { cn } from "@/lib/utils";
import { MultiUserSelect } from "@/components/MultiUserSelect";
import { ProjectSelect } from "@/components/ProjectSelect";
import { DescriptionEditor } from "./DescriptionEditor";
import { EstimateStatusPill } from "./EstimateStatusPill";
import { revLabel } from "./EstimateHeaderParts";
import { formatAuDateTime } from "@shared/estimateDates";
import { estimateLifecycle } from "@shared/estimateStatus";
import { parsePercent, readOnlyNote } from "./estimateDetailsModel";
import { cleanDescriptionHtml, toEditorHtml } from "@/lib/descriptionHtml";

const LABEL = "w-[168px] shrink-0 pt-[5px] text-[13px] text-[#6B6561] dark:text-[#A39E98]";
const VALUE = "min-w-0 flex-1 text-[13px] text-foreground";
const CELL = "min-h-[30px] rounded-[5px] px-2 py-[5px] -mx-2";
const CELL_EDITABLE = "cursor-text hover:bg-[#F1EFEA] dark:hover:bg-[#36332F]";

type Estimate = {
  id: string;
  name: string;
  projectId: string;
  version?: number | null;
  status?: string | null;
  isLocked?: boolean | null;
  projectMarkupPercent?: number | null;
  defaultLineMarkupPercent?: number | null;
  hideAllowanceMargin?: boolean | null;
  assigneeIds?: string[] | null;
  notes?: string | null;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
  approvedAt?: string | Date | null;
  approvedById?: string | null;
};

export type EstimateDetailsTabProps = {
  estimate: Estimate;
  project: { id: string; name?: string | null; clientId?: string | null } | null | undefined;
  client: { id: string; name: string } | null | undefined;
  groupCount: number;
  lineCount: number;
  readOnly: boolean;
  isAdmin: boolean;
  lockInfo?: { by: string | null; at: string | Date | null } | null;
  hideAddLines: boolean;
  onToggleHideAddLines: () => void;
  onMarginCommit: (percent: number) => void;
  onOpenRevisions: () => void;
  onOpenHiddenMargin: () => void;
  onUnlock: () => void;
  onImport: () => void;
  onExport: () => void;
  onDownloadTemplate: () => void;
  onLoadTemplate: () => void;
  onAddAssembly: () => void;
};

function Row({ label, children, testId }: { label: string; children: ReactNode; testId: string }) {
  return (
    <div className="flex items-start gap-3 py-[3px]" data-testid={`details-row-${testId}`}>
      <div className={LABEL}>{label}</div>
      <div className={VALUE}>{children}</div>
    </div>
  );
}

/** Click to edit, Enter / blur saves, Esc puts it back. */
function InlineText({
  value, display, readOnly, onCommit, testId, suffix, placeholder, validate,
}: {
  value: string;
  display?: ReactNode;
  readOnly: boolean;
  onCommit: (v: string) => void;
  testId: string;
  suffix?: string;
  placeholder?: string;
  validate?: (v: string) => boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  useEffect(() => {
    if (editing) { cancelled.current = false; ref.current?.focus(); ref.current?.select(); }
  }, [editing]);

  if (readOnly || !editing) {
    return (
      <div
        role={readOnly ? undefined : "button"}
        tabIndex={readOnly ? undefined : 0}
        onClick={() => !readOnly && setEditing(true)}
        onKeyDown={(e) => { if (!readOnly && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setEditing(true); } }}
        className={cn(CELL, !readOnly && CELL_EDITABLE, "truncate")}
        data-testid={testId}
      >
        {display ?? (value ? <>{value}{suffix}</> : <span className="text-muted-foreground/70">{placeholder ?? "Empty"}</span>)}
      </div>
    );
  }
  // Enter, blur and Esc can all arrive for one edit; only the first counts.
  const commit = () => {
    if (cancelled.current) return;
    cancelled.current = true;
    setEditing(false);
    const v = draft.trim();
    if (v === value.trim()) return;
    if (validate && !validate(v)) { setDraft(value); return; }
    onCommit(v);
  };
  return (
    <div className={cn(CELL, "flex items-center bg-[#F1EFEA] dark:bg-[#36332F] py-0")}>
      <input
        ref={ref}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelled.current = true; setDraft(value); setEditing(false); }
        }}
        className="h-[30px] w-full min-w-0 bg-transparent text-[13px] outline-none"
        data-testid={`${testId}-input`}
      />
      {suffix && <span className="pl-1 text-[13px] text-muted-foreground">{suffix.trim()}</span>}
    </div>
  );
}

function DataButton({ icon, children, onClick, disabled, testId }: { icon: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean; testId: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 -mx-0 text-[13px] text-foreground hover:bg-[#F1EFEA] dark:hover:bg-[#36332F] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
      data-testid={testId}
    >
      <span className="text-[#6B6561] dark:text-[#A39E98]">{icon}</span>
      {children}
    </button>
  );
}

export function EstimateDetailsTab(p: EstimateDetailsTabProps) {
  const { estimate: e, readOnly } = p;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const { byId } = usePeople();
  const note = readOnlyNote(e);
  const life = estimateLifecycle(e.status);
  const canUnlock = p.isAdmin && !!e.isLocked && life !== "contract" && life !== "archived";

  const patch = useMutation({
    mutationFn: async (body: Record<string, unknown>) => apiRequest(`/api/estimates/${e.id}`, "PATCH", body),
    onMutate: async (body) => {
      const key = ["/api/estimates", e.id];
      await queryClient.cancelQueries({ queryKey: key });
      const prev = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old: any) => (old ? { ...old, ...body } : old));
      return { prev };
    },
    onError: (err: any, _b, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(["/api/estimates", e.id], ctx.prev);
      toast({ title: "Couldn't save", description: String(err?.message ?? "").replace(/^\d{3}:\s*/, ""), variant: "destructive" });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates", e.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"], exact: true });
    },
  });

  const moveProject = useMutation({
    mutationFn: async (projectId: string) => apiRequest(`/api/estimates/${e.id}/project`, "POST", { projectId }),
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/estimates"] });
      toast({ title: "Moved", description: data?.moved > 1 ? `The estimate and its ${data.moved - 1} other revision${data.moved > 2 ? "s" : ""} moved.` : "The estimate moved." });
      if (data?.projectId) setLocation(`/projects/${data.projectId}/estimates/${e.id}`);
    },
    onError: (err: any) =>
      toast({ title: "Couldn't move it", description: String(err?.message ?? "").replace(/^\d{3}:\s*/, ""), variant: "destructive" }),
  });

  const pct = (n: number | null | undefined) => String(Number(n ?? 0));
  const approver = e.approvedById ? byId.get(e.approvedById) : null;
  const approverName = approver ? [approver.firstName, approver.lastName].filter(Boolean).join(" ") || approver.email : null;
  const notesHtml = cleanDescriptionHtml(toEditorHtml(e.notes ?? ""));

  return (
    <div className="flex-1 min-h-0 overflow-y-auto" data-testid="estimate-details-tab">
      <div className="mx-auto max-w-[760px] px-6 py-6">
        {note && (
          <div className="mb-4 flex items-center gap-2 text-[13px] text-[#6B6561] dark:text-[#A39E98]" data-testid="details-readonly-note">
            <Lock className="h-3.5 w-3.5" />
            <span>{note}</span>
            {canUnlock && (
              <button type="button" onClick={p.onUnlock} className="ml-1 text-[#87749A] dark:text-[#A08DB3] hover:underline" data-testid="details-unlock">
                Unlock
              </button>
            )}
          </div>
        )}

        <Row label="Name" testId="name">
          <InlineText value={e.name} readOnly={readOnly} onCommit={(v) => v && patch.mutate({ name: v })} testId="details-name" validate={(v) => v.length > 0} />
        </Row>
        <Row label="Project" testId="project">
          {readOnly ? (
            <div className={CELL}>
              <Link href={`/projects/${e.projectId}`} className="hover:underline" data-testid="details-project-link">{p.project?.name ?? ""}</Link>
            </div>
          ) : (
            <div className="-mx-2 max-w-[340px]">
              <ProjectSelect
                value={e.projectId}
                onValueChange={(v) => v && v !== "none" && v !== e.projectId && moveProject.mutate(v)}
                allowNone={false}
                disabled={moveProject.isPending}
                className="h-[30px] border-transparent bg-transparent shadow-none hover:bg-[#F1EFEA] dark:hover:bg-[#36332F] text-[13px]"
                data-testid="details-project"
              />
            </div>
          )}
        </Row>
        <Row label="Client" testId="client">
          <div className={CELL}>
            {p.client ? (
              <Link href={`/contacts?id=${p.client.id}`} className="hover:underline" data-testid="details-client-link">{p.client.name}</Link>
            ) : (
              <span className="text-muted-foreground/70">No client on the job</span>
            )}
          </div>
        </Row>
        <Row label="Revision" testId="revision">
          <div className={cn(CELL, "flex items-center gap-2")}>
            <button type="button" onClick={p.onOpenRevisions} className="hover:underline" data-testid="details-revision">
              {revLabel(e.version)}
            </button>
            <EstimateStatusPill status={e.status ?? "draft"} />
          </div>
        </Row>
        <Row label="Builder margin" testId="margin">
          <InlineText
            value={pct(e.projectMarkupPercent)}
            suffix=" %"
            readOnly={readOnly}
            validate={(v) => parsePercent(v) !== null}
            onCommit={(v) => { const n = parsePercent(v); if (n !== null) p.onMarginCommit(n); }}
            testId="details-margin"
          />
        </Row>
        <Row label="Hidden margin" testId="hidden-margin">
          <div
            className={cn(CELL, !readOnly && CELL_EDITABLE)}
            role={readOnly ? undefined : "button"}
            tabIndex={readOnly ? undefined : 0}
            onClick={readOnly ? undefined : p.onOpenHiddenMargin}
            onKeyDown={(k) => !readOnly && k.key === "Enter" && p.onOpenHiddenMargin()}
            data-testid="details-hidden-margin"
          >
            {e.hideAllowanceMargin ? "On" : "Off"}
          </div>
        </Row>
        <Row label="Default line markup" testId="line-markup">
          <InlineText
            value={pct(e.defaultLineMarkupPercent)}
            suffix=" %"
            readOnly={readOnly}
            validate={(v) => parsePercent(v) !== null}
            onCommit={(v) => { const n = parsePercent(v); if (n !== null) patch.mutate({ defaultLineMarkupPercent: n || null }); }}
            testId="details-line-markup"
          />
        </Row>
        <Row label="Assignees" testId="assignees">
          {readOnly ? (
            <div className={CELL} data-testid="details-assignees-text">
              {(e.assigneeIds ?? []).length
                ? (e.assigneeIds ?? []).map((id) => {
                    const u = byId.get(id);
                    return u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : null;
                  }).filter(Boolean).join(", ")
                : <span className="text-muted-foreground/70">Empty</span>}
            </div>
          ) : (
          <div className="-mx-2 max-w-[340px]">
            <MultiUserSelect
              value={e.assigneeIds ?? []}
              onValueChange={(assigneeIds) => patch.mutate({ assigneeIds })}
              placeholder="Empty"
              disabled={readOnly}
              className="h-auto min-h-[30px] border-transparent bg-transparent shadow-none hover:bg-[#F1EFEA] dark:hover:bg-[#36332F]"
              data-testid="details-assignees"
            />
          </div>
          )}
        </Row>
        <Row label="Description / notes" testId="notes">
          <div className="-mx-2 rounded-[5px] hover:bg-[#F1EFEA]/60 dark:hover:bg-[#36332F]/60">
            {readOnly && !notesHtml ? (
              <div className={cn(CELL, "mx-0 text-muted-foreground/70")}>Empty</div>
            ) : (
              <DescriptionEditor
                key={e.id}
                value={e.notes ?? ""}
                disabled={readOnly}
                onCommit={(html) => patch.mutate({ notes: html || null })}
                testId="details-notes"
              />
            )}
          </div>
        </Row>

        <div className="my-4 h-px bg-[#EFECE7] dark:bg-[#36332F]" />

        <Row label="Created" testId="created">
          <div className={CELL}>{formatAuDateTime(e.createdAt) || "—"}</div>
        </Row>
        <Row label="Updated" testId="updated">
          <div className={CELL}>{formatAuDateTime(e.updatedAt) || "—"}</div>
        </Row>
        <Row label="Locked" testId="locked">
          <div className={CELL} data-testid="details-locked">
            {e.isLocked || life === "contract"
              ? [p.lockInfo?.by, p.lockInfo?.at ? formatAuDateTime(p.lockInfo.at) : null].filter(Boolean).join(" · ") || "Locked"
              : <span className="text-muted-foreground/70">Not locked</span>}
          </div>
        </Row>
        <Row label="Approved" testId="approved">
          <div className={CELL}>
            {e.approvedAt
              ? [approverName, formatAuDateTime(e.approvedAt)].filter(Boolean).join(" · ")
              : <span className="text-muted-foreground/70">Not approved</span>}
          </div>
        </Row>
        <Row label="Contents" testId="counts">
          <div className={cn(CELL, "tabular-nums")} data-testid="details-counts">
            {p.groupCount} group{p.groupCount === 1 ? "" : "s"} · {p.lineCount} line{p.lineCount === 1 ? "" : "s"}
          </div>
        </Row>

        <div className="mt-8 mb-2 text-[11px] font-medium uppercase tracking-wide text-[#6B6561] dark:text-[#A39E98]">Data</div>
        <div className="flex flex-col items-start gap-0.5" data-testid="details-data">
          <DataButton icon={<Upload className="h-3.5 w-3.5" />} onClick={p.onImport} disabled={readOnly} testId="button-import-from-details">Import from Excel</DataButton>
          <DataButton icon={<Download className="h-3.5 w-3.5" />} onClick={p.onExport} testId="button-export-xlsx">Export to Excel</DataButton>
          <DataButton icon={<FileText className="h-3.5 w-3.5" />} onClick={p.onDownloadTemplate} testId="button-download-template">Download import template</DataButton>
          <DataButton icon={<LayoutTemplate className="h-3.5 w-3.5" />} onClick={p.onLoadTemplate} disabled={readOnly} testId="button-load-template">Load from template</DataButton>
          <DataButton icon={<Package className="h-3.5 w-3.5" />} onClick={p.onAddAssembly} disabled={readOnly} testId="button-open-catalog">Add assembly</DataButton>
          <DataButton
            icon={p.hideAddLines ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            onClick={p.onToggleHideAddLines}
            testId="button-toggle-add-lines"
          >
            {p.hideAddLines ? 'Show "Add line" rows' : 'Hide "Add line" rows'}
          </DataButton>
        </div>
      </div>
    </div>
  );
}
