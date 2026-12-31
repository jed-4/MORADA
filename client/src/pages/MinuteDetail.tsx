import { NumberText } from "@/components/documents/DocumentNumber";
import { documentFileName } from "@shared/documentFileName";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft, Download, Mail, MoreHorizontal, Sparkles, RefreshCw, Loader2, CalendarDays, MapPin, Users,
  Link2, UserRound, ExternalLink, FolderInput, Trash2, ChevronDown, ChevronUp,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProjectSelect } from "@/components/ProjectSelect";
import { SafeNotionEditor } from "@/components/SafeNotionEditor";
import { useToast } from "@/hooks/use-toast";
import { usePermission } from "@/hooks/use-permission";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { personName } from "@/lib/people";
import { cn } from "@/lib/utils";
import type { Minute } from "@shared/schema";
import { attendeeLabel, attendeeName, normaliseAttendees, type MinuteAttendee } from "@shared/minuteAttendees";
import { isDone } from "@shared/minuteActionItems";
import {
  cleanPersonName, firstName, formatAuDate, formatAuDateTime, formatFileSize,
  minuteAttachments, minuteSource,
} from "@shared/minuteDisplay";
import { MinuteDateTimeField } from "@/components/minutes/MinuteDateTimeField";
import { MinuteLocationPicker } from "@/components/minutes/MinuteLocationPicker";
import { MinuteAttendeesPicker } from "@/components/minutes/MinuteAttendeesPicker";
import { MinuteActionItems } from "@/components/minutes/MinuteActionItems";
import { MinuteAttachments } from "@/components/minutes/MinuteAttachments";
import { SendMinuteDialog } from "@/components/minutes/SendMinuteDialog";
import { useMinuteProject } from "@/components/minutes/useMinutesCrumbs";
import { MINUTES_FEATURE, scopeItemPath, scopeListPath, useFeatureScope, useScopeCrumbs } from "@/lib/featureScope";
import { linkifyHtml } from "@/components/minutes/linkify";
import { locationIcon, resolveLocation } from "@/components/minutes/minuteLocation";
import type { MinutePdfModel } from "@/components/minutes/MinutePdfDocument";

// The Notion-style editor: floating selection toolbar and "/" commands. Shared
// with Notes — used here as-is.


type Draft = {
  title: string;
  meetingDate: Date;
  location: string;
  attendees: MinuteAttendee[];
  contentHtml: string;
  contentText: string;
};

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

const AUTOSAVE_MS = 900;

function minuteToDraft(m: Minute): Draft {
  return {
    title: m.title || "",
    meetingDate: new Date(m.meetingDate),
    location: m.location || "",
    attendees: normaliseAttendees(m.attendees), // "A, B" typed in one box → two people (display; saved only on an edit)
    contentHtml: m.contentHtml || "",
    contentText: m.contentText || "",
  };
}

function relativeSaved(at: number | null, now: number): string {
  if (!at) return "Saved";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 10) return "Saved";
  if (s < 60) return "Saved just now";
  const m = Math.round(s / 60);
  if (m < 60) return `Saved ${m}m ago`;
  return `Saved ${Math.round(m / 60)}h ago`;
}

export default function MinuteDetail() {
  const { id, projectId: routeProjectId } = useParams<{ id: string; projectId?: string }>();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const canEdit = usePermission("projects.minutes", "edit");
  const canDelete = usePermission("projects.minutes", "delete");

  const { data: minute, isLoading, isError } = useQuery<Minute>({
    queryKey: ["/api/minutes", id],
    queryFn: async () => {
      const r = await fetch(`/api/minutes/${id}`, { credentials: "include" });
      if (!r.ok) throw new Error(r.status === 404 ? "not-found" : "Failed to fetch minute");
      return r.json();
    },
    enabled: !!id,
    retry: (n, e: any) => e?.message !== "not-found" && n < 2,
  });

  // ── Local draft + autosave ────────────────────────────────────────────────
  // The draft is filled ONCE per minute. Refetches never overwrite what is
  // being typed, and nothing saves until the user actually changes something:
  // the editor normalises its HTML on load, which used to look like an edit.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editorHtml, setEditorHtml] = useState<string>("");
  const hydratedFor = useRef<string | null>(null);
  const pending = useRef<Partial<Draft>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorTouched = useRef(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  useEffect(() => {
    if (!minute || hydratedFor.current === minute.id) return;
    hydratedFor.current = minute.id;
    const d = minuteToDraft(minute);
    setDraft(d);
    setEditorHtml(linkifyHtml(d.contentHtml));
    editorTouched.current = false;
    pending.current = {};
    setSaveState("idle");
    setSavedAt(null);
  }, [minute]);

  const saveMutation = useMutation({
    mutationFn: async (patch: Partial<Draft> & { projectId?: string | null }) => {
      const body: Record<string, unknown> = { ...patch };
      if (patch.meetingDate) body.meetingDate = patch.meetingDate.toISOString();
      return apiRequest(`/api/minutes/${id}`, "PATCH", body) as Promise<Minute>;
    },
  });

  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const patch = pending.current;
    if (!Object.keys(patch).length || !id) return;
    pending.current = {};
    setSaveState("saving");
    try {
      const saved = await saveMutation.mutateAsync(patch);
      // Keep the cache current without refetching into the draft.
      queryClient.setQueryData(["/api/minutes", id], saved);
      queryClient.invalidateQueries({ queryKey: ["/api/minutes"], exact: false, predicate: (q) => q.queryKey.length === 2 && q.queryKey[1] !== id });
      setSavedAt(Date.now());
      setSaveState(Object.keys(pending.current).length ? "dirty" : "saved");
    } catch (e: any) {
      // Put it back so the next edit (or Retry) sends it again.
      pending.current = { ...patch, ...pending.current };
      setSaveState("error");
      toast({ title: "Could not save the minutes", description: e?.message, variant: "destructive" });
    }
  }, [id, saveMutation, toast]);

  const queue = useCallback((patch: Partial<Draft>) => {
    if (!canEdit) return;
    pending.current = { ...pending.current, ...patch };
    setSaveState("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, AUTOSAVE_MS);
  }, [canEdit, flush]);

  const edit = (patch: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    queue(patch);
  };

  // Leaving with an edit still waiting: send it rather than drop it.
  useEffect(() => () => { if (Object.keys(pending.current).length) void flush(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (Object.keys(pending.current).length) { void flush(); e.preventDefault(); }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [flush]);

  const onEditorChange = (html: string, text: string) => {
    setEditorHtml(html);
    // Only a change the user made counts. The editor reports its own
    // normalised copy of the stored HTML as it mounts; that is not an edit.
    if (!editorTouched.current) return;
    setDraft((d) => (d ? { ...d, contentHtml: html, contentText: text } : d));
    queue({ contentHtml: html, contentText: text });
  };

  // ── Context ───────────────────────────────────────────────────────────────
  const projectId = minute?.projectId ?? routeProjectId ?? null;
  const { project } = useMinuteProject(projectId);
  // Opened from All Items (/minutes/:id) it stays "All items › Minutes › …";
  // from a job or Business, that list. Same crumbs as every scope's list.
  const scope = useFeatureScope();
  // The title grows to fit its text (see the textarea below).
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const titleText = draft?.title ?? "";
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [titleText, isMobile]);
  useScopeCrumbs(scope, MINUTES_FEATURE, minute ? minute.minuteNumber || (draft?.title ?? minute.title) : undefined);

  const { data: settings } = useQuery<any>({ queryKey: ["/api/company-settings"] });
  const { data: users = [] } = useQuery<any[]>({
    queryKey: ["/api/users/assignable", projectId ?? "none"],
    queryFn: async () => {
      const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      const res = await fetch(`/api/users/assignable${qs}`, { credentials: "include" });
      return res.ok ? res.json() : [];
    },
  });
  const { data: projectsFull = [] } = useQuery<Array<{ id: string; clientId?: string | null; location?: string | null }>>({ queryKey: ["/api/projects"] });
  const projectRow = projectsFull.find((p) => p.id === projectId);

  const owner = users.find((u) => u.id === minute?.ownerId);
  const takenBy = cleanPersonName(owner ? personName(owner) : minute?.ownerName, settings?.companyName);

  const source = minuteSource({ recordingUrl: minute?.recordingUrl, contentText: draft?.contentText, contentHtml: draft?.contentHtml });
  const attachments = minuteAttachments((minute as any)?.attachments);
  const listHref = scopeListPath(scope, MINUTES_FEATURE);

  // ── AI summary ────────────────────────────────────────────────────────────
  const [summaryOpen, setSummaryOpen] = useState(false);
  const summarize = useMutation({
    mutationFn: async () => {
      await flush(); // the summary reads the saved notes
      return apiRequest(`/api/minutes/${id}/summarize`, "POST", {}) as Promise<{ summary: string; minute: Minute }>;
    },
    onSuccess: (res) => {
      if (res?.minute) queryClient.setQueryData(["/api/minutes", id], res.minute);
      else queryClient.invalidateQueries({ queryKey: ["/api/minutes", id] });
    },
    onError: (e: any) => toast({ title: "Could not generate a summary", description: e?.message, variant: "destructive" }),
  });

  // ── Move / delete ─────────────────────────────────────────────────────────
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTo, setMoveTo] = useState<string>("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const move = useMutation({
    mutationFn: async () => {
      await flush();
      return apiRequest(`/api/minutes/${id}`, "PATCH", { projectId: moveTo || null }) as Promise<Minute>;
    },
    onSuccess: (m) => {
      queryClient.setQueryData(["/api/minutes", id], m);
      queryClient.invalidateQueries({ queryKey: ["/api/minutes"] });
      setMoveOpen(false);
      navigate(scopeItemPath(scope, MINUTES_FEATURE, m));
    },
    onError: (e: any) => toast({ title: "Could not move the minutes", description: e?.message, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async () => apiRequest(`/api/minutes/${id}`, "DELETE"),
    onSuccess: () => {
      pending.current = {};
      queryClient.invalidateQueries({ queryKey: ["/api/minutes"] });
      navigate(listHref);
    },
    onError: (e: any) => toast({ title: "Could not delete the minutes", description: e?.message, variant: "destructive" }),
  });

  // ── PDF + email ───────────────────────────────────────────────────────────
  const [sendOpen, setSendOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const buildModel = useCallback((): MinutePdfModel => {
    const d = draft!;
    const actions = queryClient.getQueryData<{ items: any[] }>(["/api/minutes", id, "action-items"])?.items ?? [];
    const legacy: any[] = Array.isArray((minute as any)?.actionItems) ? (minute as any).actionItems : [];
    const nameOf = (t: any) => {
      const cached: string[] = Array.isArray(t.assigneeNames) ? t.assigneeNames : [];
      const ids: string[] = Array.isArray(t.assigneeIds) ? t.assigneeIds : [];
      const names = cached.length ? cached : ids.map((uid) => personName(users.find((u) => u.id === uid)));
      return names.filter(Boolean).map(firstName).join(", ") || null;
    };
    const logo = settings?.logoUrl ? (String(settings.logoUrl).startsWith("http") ? settings.logoUrl : `${window.location.origin}${settings.logoUrl}`) : null;
    // htmlToNoteBlocks lives with the document; imported lazily with it below.
    return {
      company: {
        name: settings?.companyName || "Morada",
        logoUrl: logo,
        brandColor: settings?.brandColor || "#87749A",
        variant: settings?.documentStyle === "style2" ? "brand" : "light",
        contactLines: [settings?.phone, settings?.email, settings?.address].filter(Boolean),
      },
      title: d.title || "Untitled meeting",
      projectName: project?.name ?? null,
      dateTime: formatAuDateTime(d.meetingDate),
      location: d.location || null,
      attendees: d.attendees.map(attendeeLabel).filter(Boolean),
      takenBy: takenBy || null,
      source: source.kind === "granola" ? { label: source.label, url: source.url } : null,
      aiSummary: minute?.aiSummary || null,
      notes: [], // filled by withNotes()
      actions: [
        ...actions.map((t) => ({ title: t.title, who: nameOf(t), due: t.dueDate ? formatAuDate(t.dueDate) : null, done: isDone(t) })),
        ...legacy.map((i) => ({ title: String(i?.description ?? ""), who: i?.assignee ? firstName(i.assignee) : null, due: i?.dueDate ? formatAuDate(i.dueDate) : null, done: i?.completed === true })),
      ],
      attachments: attachments.map((a) => ({ name: a.name, size: formatFileSize(a.size) || null })),
    };
  }, [draft, id, minute, settings, project, takenBy, source.kind, source.label, source.url, attachments, users]);

  const [noteBlocksFn, setNoteBlocksFn] = useState<null | ((html: string) => any[])>(null);
  useEffect(() => {
    // Small module; load it alongside the page so the model is complete
    // synchronously when the send dialog asks for it.
    let live = true;
    import("@/components/minutes/MinutePdfDocument").then((m) => { if (live) setNoteBlocksFn(() => m.htmlToNoteBlocks); });
    return () => { live = false; };
  }, []);
  const fullModel = useCallback((): MinutePdfModel => {
    const m = buildModel();
    return { ...m, notes: noteBlocksFn ? noteBlocksFn(editorHtml || draft?.contentHtml || "") : [] };
  }, [buildModel, noteBlocksFn, editorHtml, draft?.contentHtml]);

  const pdfFileName = documentFileName({ project: project?.name, number: minute?.minuteNumber || `Minutes-${(draft?.title || "Meeting").replace(/\s+/g, "-")}`, type: "MIN" });

  const exportPdf = async () => {
    if (!draft) return;
    setExporting(true);
    try {
      const { renderMinutePdf } = await import("@/components/minutes/renderMinutePdf");
      const blob = await renderMinutePdf(fullModel());
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = pdfFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e: any) {
      toast({ title: "Could not export the PDF", description: e?.message, variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────
  if (isError) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3" data-testid="minute-not-found">
        <p className="text-sm text-muted-foreground">These meeting minutes could not be found, or you don't have access to them.</p>
        <Link href={listHref} className="text-sm text-primary hover:underline">Back to Minutes</Link>
      </div>
    );
  }

  if (isLoading || !minute || !draft) {
    return (
      <div className="flex h-full flex-col" data-testid="minute-skeleton">
        <div className="h-[34px] flex-shrink-0 border-b border-[hsl(var(--sheet-border))]" />
        <div className="flex flex-1 min-h-0">
          <div className="flex-1 p-8 space-y-4">
            <div className="h-7 w-2/5 rounded bg-muted/70 animate-pulse" />
            <div className="h-16 rounded bg-muted/50 animate-pulse" />
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-4 rounded bg-muted/50 animate-pulse" style={{ width: `${85 - i * 12}%` }} />)}
          </div>
          {!isMobile && <div className="w-[330px] border-l border-[hsl(var(--sheet-border))] bg-[#FCFBF9] dark:bg-[hsl(var(--sheet))]" />}
        </div>
      </div>
    );
  }

  // Older free-text locations ("41 Boanyo Ave", "Onsite") show as the preset
  // they mean. Display only: nothing is saved until the user picks one.
  const place = resolveLocation(draft.location, projectRow?.location ?? null);
  const LocIcon = locationIcon(place.kind);
  const saveLabel =
    saveState === "saving" ? "Saving…" :
    saveState === "dirty" ? "Unsaved changes" :
    saveState === "error" ? "Not saved" :
    relativeSaved(savedAt, now);

  return (
    <div className="flex h-full flex-col min-h-0" data-testid="page-minute-detail">
      {/* 34px toolbar */}
      <div className="h-[34px] flex-shrink-0 flex items-center gap-2 px-2.5 border-b border-[hsl(var(--sheet-border))]" data-testid="toolbar-minute">
        <Link href={listHref} className="inline-flex items-center gap-1 h-6 px-1.5 -ml-1 rounded text-[13px] text-foreground/80 hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]" data-testid="link-back-minutes">
          <ArrowLeft className="h-3.5 w-3.5" />Minutes
        </Link>
        {/* Nothing until the user changes something: opening a minute is
            not an edit, so it never says "Saving…" or "Saved". */}
        {/* Always there, like Notes: "Saved" from the moment it opens (idle =
            nothing unsaved), "Saving…" while a change goes up. */}
        {canEdit && <span className="h-4 w-px bg-[hsl(var(--sheet-border))]" />}
        {canEdit && <button
          type="button"
          onClick={() => { if (saveState === "error" || saveState === "dirty") void flush(); }}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
          data-testid="text-save-status"
          data-state={saveState}
          aria-live="polite"
        >
          {saveState === "saving" ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <span className={cn("h-1.5 w-1.5 rounded-full",
              saveState === "error" ? "bg-destructive" : saveState === "dirty" ? "bg-amber-500" : "bg-[hsl(151_48%_40%)]")} />
          )}
          {saveLabel}{saveState === "error" ? " — retry" : ""}
        </button>}
        <div className="flex-1" />
        <button
          type="button"
          onClick={exportPdf}
          disabled={exporting}
          className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-[hsl(var(--sheet-border))] text-xs hover:bg-[hsl(var(--mdt-hover))] disabled:opacity-60"
          data-testid="button-export-pdf"
        >
          {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">Export PDF</span>
        </button>
        <button
          type="button"
          onClick={async () => { await flush(); setSendOpen(true); }}
          className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-[hsl(var(--primary)/0.35)] bg-[hsl(var(--primary)/0.10)] text-[hsl(var(--primary))] dark:text-[hsl(270_30%_80%)] text-xs font-medium hover:bg-[hsl(var(--primary)/0.16)]"
          data-testid="button-email-client"
        >
          <Mail className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Email to client</span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="h-6 w-6 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]" aria-label="More" data-testid="button-minute-menu">
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canEdit && (
              <DropdownMenuItem onClick={() => { setMoveTo(minute.projectId || ""); setMoveOpen(true); }} data-testid="menu-move-minute">
                <FolderInput className="h-4 w-4 mr-2" />Move to another project
              </DropdownMenuItem>
            )}
            {minute.recordingUrl && (
              <DropdownMenuItem asChild>
                <a href={minute.recordingUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4 mr-2" />Open recording</a>
              </DropdownMenuItem>
            )}
            {canDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setConfirmDelete(true)} data-testid="menu-delete-minute">
                  <Trash2 className="h-4 w-4 mr-2" />Delete
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Two columns: notes on the left, the meeting's facts on the right.
          Each scrolls on its own, so long notes never push the details away. */}
      <div className={cn("flex-1 min-h-0", isMobile ? "overflow-y-auto" : "flex")}>
        <main className={cn("min-w-0", isMobile ? "px-4 py-5" : "flex-1 overflow-y-auto px-9 py-7")} data-testid="minute-main">
          <div className="max-w-[820px]">
            {minute.minuteNumber && <NumberText className="mb-0.5 block text-xs font-medium text-muted-foreground" data-testid="text-minute-number">{minute.minuteNumber}</NumberText>}
            {/* A textarea so a long title wraps (a phone cut it off at the
                edge); one line of text all the same — Enter doesn't add one. */}
            <textarea
              ref={titleRef}
              rows={1}
              value={draft.title}
              onChange={(e) => edit({ title: e.target.value.replace(/\r?\n/g, " ") })}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
              placeholder="Untitled meeting"
              readOnly={!canEdit}
              aria-label="Meeting title"
              className="block w-full resize-none overflow-hidden bg-transparent border-0 outline-none p-0 text-[24px] leading-[32px] font-bold tracking-[-0.01em] placeholder:text-muted-foreground/60"
              data-testid="input-minute-title"
            />

            {/* AI summary strip */}
            <div className="mt-4 rounded-md border border-[hsl(var(--sheet-border))] bg-[#FAF8F5] dark:bg-[hsl(30_6%_14%)] px-3 py-2" data-testid="section-ai-summary">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
                <span className="text-[12px] font-semibold">AI Summary</span>
                <div className="flex-1" />
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => summarize.mutate()}
                    disabled={summarize.isPending || !draft.contentText.trim()}
                    title={!draft.contentText.trim() ? "Write some notes first" : undefined}
                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
                    data-testid="button-generate-summary"
                  >
                    {summarize.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                    {minute.aiSummary ? "Regenerate" : "Generate"}
                  </button>
                )}
              </div>
              {minute.aiSummary ? (
                <button type="button" onClick={() => setSummaryOpen((o) => !o)} className="block w-full text-left mt-1">
                  <p className={cn("text-[12.5px] leading-[20px] text-foreground/80 whitespace-pre-wrap", !summaryOpen && "line-clamp-2")} data-testid="text-ai-summary">
                    {minute.aiSummary}
                  </p>
                  <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground mt-0.5">
                    {summaryOpen ? <><ChevronUp className="h-3 w-3" />Less</> : <><ChevronDown className="h-3 w-3" />More</>}
                  </span>
                </button>
              ) : (
                <p className="text-[12px] text-muted-foreground mt-1">Write the notes, then generate a two-line summary of the decisions and actions.</p>
              )}
            </div>

            <h2 className="mt-6 mb-1 text-[15px] font-semibold">Notes</h2>
            <div
              className="minute-notes text-[14px] leading-[24px] [&_a]:text-[hsl(var(--primary))] [&_a]:underline [&_a]:underline-offset-2 [&_a]:cursor-pointer"
              onKeyDownCapture={() => { editorTouched.current = true; }}
              onPasteCapture={() => { editorTouched.current = true; }}
              onDropCapture={() => { editorTouched.current = true; }}
              onPointerDownCapture={() => { editorTouched.current = true; }}
              onClickCapture={(e) => {
                // Links open in a new tab, even while editing.
                const a = (e.target as HTMLElement).closest("a");
                if (a?.getAttribute("href")) { e.preventDefault(); window.open(a.getAttribute("href")!, "_blank", "noopener"); }
              }}
              data-testid="editor-notes"
            >
              <SafeNotionEditor
                recordId={minute.id}
                context="editor:minute"
                content={editorHtml}
                onChange={onEditorChange}
                editable={canEdit}
                placeholder="Discussion, decisions, who is doing what… type '/' for blocks"
                className="min-h-[320px]"
              />
            </div>
          </div>
        </main>

        <aside
          className={cn(
            "bg-[#FCFBF9] dark:bg-[hsl(30_5%_11%)]",
            isMobile
              ? "border-t border-[#EFECE7] dark:border-[hsl(var(--sheet-border))] px-4 py-4"
              : "w-[336px] flex-shrink-0 overflow-y-auto border-l border-[#EFECE7] dark:border-[hsl(var(--sheet-border))] px-5 py-4",
          )}
          data-testid="minute-side-panel"
        >
          <section data-testid="section-details">
            <h3 className="text-[13px] font-semibold h-7 flex items-center">Details</h3>
            <dl className="mt-1 grid grid-cols-[100px_1fr] gap-x-2 gap-y-2.5 text-[13px] items-start">
              <dt className="flex items-center gap-1.5 text-muted-foreground pt-0.5"><CalendarDays className="h-3.5 w-3.5" />Date & time</dt>
              <dd className="min-w-0"><MinuteDateTimeField value={draft.meetingDate} onChange={(d) => edit({ meetingDate: d })} disabled={!canEdit} /></dd>

              <dt className="flex items-center gap-1.5 text-muted-foreground pt-0.5"><LocIcon className="h-3.5 w-3.5" />Location</dt>
              <dd className="min-w-0">
                <MinuteLocationPicker
                  value={place.value}
                  onChange={(v) => edit({ location: v })}
                  siteAddress={projectId ? (projectRow?.location ?? null) : undefined}
                  siteLabel={project?.name ?? null}
                  disabled={!canEdit}
                />
              </dd>

              <dt className="flex items-center gap-1.5 text-muted-foreground pt-0.5"><Users className="h-3.5 w-3.5" />Attendees</dt>
              <dd className="min-w-0">
                <MinuteAttendeesPicker value={draft.attendees} onChange={(a) => edit({ attendees: a })} projectId={projectId} disabled={!canEdit} />
              </dd>

              <dt className="flex items-center gap-1.5 text-muted-foreground pt-0.5"><Link2 className="h-3.5 w-3.5" />Source</dt>
              <dd className="min-w-0" data-testid="field-source">
                {source.url ? (
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 h-[22px] px-1.5 rounded bg-[hsl(var(--primary)/0.10)] text-[12px] text-[hsl(var(--primary))] dark:text-[hsl(270_30%_80%)] underline underline-offset-2"
                    data-testid="link-source"
                  >
                    {source.label}<ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-foreground/80">{source.label}</span>
                )}
              </dd>

              <dt className="flex items-center gap-1.5 text-muted-foreground pt-0.5"><UserRound className="h-3.5 w-3.5" />Taken by</dt>
              <dd className="min-w-0 text-foreground" title={takenBy} data-testid="text-taken-by"><span className="block truncate">{takenBy || "—"}</span></dd>
            </dl>
          </section>

          <div className="my-4 h-px bg-[#EFECE7] dark:bg-[hsl(var(--sheet-border))]" />
          <MinuteActionItems
            minuteId={minute.id}
            projectId={projectId}
            legacy={Array.isArray((minute as any).actionItems) ? (minute as any).actionItems : []}
            canEdit={canEdit}
          />

          <div className="my-4 h-px bg-[#EFECE7] dark:bg-[hsl(var(--sheet-border))]" />
          <MinuteAttachments minuteId={minute.id} attachments={attachments} canEdit={canEdit} />
        </aside>
      </div>

      <SendMinuteDialog
        open={sendOpen}
        onOpenChange={setSendOpen}
        minuteId={minute.id}
        attendees={draft.attendees}
        clientContactId={projectRow?.clientId ?? null}
        buildModel={fullModel}
        fileName={pdfFileName}
      />

      <Dialog open={moveOpen} onOpenChange={setMoveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Move to another project</DialogTitle>
            <DialogDescription>The minutes and their action items move together.</DialogDescription>
          </DialogHeader>
          <ProjectSelect value={moveTo || undefined} onValueChange={(v) => setMoveTo(v || "")} placeholder="Business (no project)" allowNone className="h-9 text-sm" data-testid="select-move-project" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setMoveOpen(false)}>Cancel</Button>
            <Button onClick={() => move.mutate()} disabled={move.isPending || (moveTo || "") === (minute.projectId || "")} data-testid="button-confirm-move">
              {move.isPending ? "Moving…" : "Move"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete these meeting minutes?"
        description={`"${draft.title || "Untitled meeting"}" will be deleted. Its action items stay in To-Dos. This cannot be undone.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => { setConfirmDelete(false); remove.mutate(); }}
      />
    </div>
  );
}

// Re-exported for callers that only want the label without the picker.
export { attendeeName };
