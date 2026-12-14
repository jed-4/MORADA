/**
 * Project → Notes (also Business → Notes, projectId null).
 *
 * Figma "Morada UI Review" 153:995. Inside the PageFrame sheet:
 *
 *   ┌ 276px list ─────────────┬ writing canvas ─────────────────────────────┐
 *   │ [Search] ⇅ ⏷ [+ New ⌄]  │ • Saved          [Team only ⌄] 📎 📌 ⋮      │ 34px
 *   │ PINNED                  │  Title (24px bold)                           │
 *   │  BUDGET            📌   │  Updated 17 Nov 2026 · Ailin Kianfar         │
 *   │ ALL NOTES · 12          │  body (selection toolbar, / commands,        │
 *   │ ▌Phone call…  (active)  │        → Create task on hover)               │
 *   │  Final Items   Client   │  [attachments strip, only when there are any]│
 *   └─────────────────────────┴──────────────────────────────────────────────┘
 *
 * Who sees which note is decided on the server (server/noteAccess.ts); the
 * visibility pill only asks it to change. Opening a note never saves it: the
 * editor reports only real edits (NotionEditor), so updated_at and the list
 * order stay put while someone reads.
 */
import { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  ArrowDownUp,
  ArrowLeft,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileText,
  Filter,
  Folder,
  FolderPlus,
  Globe,
  LayoutTemplate,
  Lock,
  MoreVertical,
  Paperclip,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  Users,
  X,
  Archive,
  ArchiveRestore,
  type LucideIcon,
} from "lucide-react";
import { usePageTitle } from "@/hooks/usePageTitle";
import { useToast } from "@/hooks/use-toast";
import { useUpload } from "@/hooks/use-upload";
import { useIsMobile } from "@/hooks/use-mobile";
import { queryClient, apiRequest, getApiBaseUrl } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { SafeNotionEditor } from "@/components/SafeNotionEditor";
import { ToolbarIconButton, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Note, NoteGroup, NoteAttachment, User as UserType } from "@shared/schema";

// InsertNote is unusable here (`notes` is declared `any` in the schema), so a
// PATCH/POST body is a plain record; the server validates it.
type NotePatch = Record<string, unknown>;
import {
  DEFAULT_NOTE_VISIBILITY,
  NOTE_VISIBILITIES,
  NOTE_VISIBILITY_HINTS,
  NOTE_VISIBILITY_LABELS,
  normaliseNoteVisibility,
  type NoteVisibility,
} from "@shared/noteVisibility";
import { hasRealTitle, htmlToPlainText, isBlankNote, noteBodyHtml, noteDisplayTitle, notePreviewText, noteRowPreview } from "@shared/notePreview";
import { cleanPersonName, formatAuDate } from "@shared/minuteDisplay";
import { ProjectChip } from "@/components/ProjectChip";
import {
  NOTES_FEATURE, inScope, scopeKey, scopeNewItemProjectId, scopeQuery, scopeShowsProject,
  useFeatureScope, useScopeCrumbs, useScopeProjects,
} from "@/lib/featureScope";

interface NotesProps {
  projectId?: string | null;
  embedded?: boolean;
}

interface NoteTemplate {
  id: string;
  name: string;
  description?: string;
  defaultTitle?: string;
  contentHtml?: string;
  contentText?: string;
}

// "newest" sorts by the date each row shows (last updated), newest first —
// the default in every scope.
type SortKey = "newest" | "oldest" | "created" | "alpha";

/** A fresh id for a note made here, so it opens before the server answers. */
function newNoteId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
type SaveState = "saved" | "saving" | "error";

const VISIBILITY_ICONS: Record<NoteVisibility, LucideIcon> = {
  private: Lock,
  office: Briefcase,
  team: Users,
  client: Globe,
};

const MAX_PINNED = 3;
const LIST_WIDTH = 276;

/** "17 Nov 2026" — AU order, year always shown. */
const auDate = (d: Date | string | null | undefined) => (d ? format(new Date(d), "d MMM yyyy") : "");
const firstName = (name: string | null | undefined) => (name || "").trim().split(/\s+/)[0] || "";

/** The server's { error } from an apiRequest failure ("403: {...}"), else a fallback. */
function serverMessage(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : "";
  const json = msg.slice(msg.indexOf("{"));
  try {
    const parsed = JSON.parse(json);
    return parsed.message || parsed.error || fallback;
  } catch {
    return fallback;
  }
}

const formatBytes = (n: number | null | undefined) => {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

// ─── Page ────────────────────────────────────────────────────────────────────

export default function Notes(_props: NotesProps = {}) {
  // One page for a job's notes, the business's own notes, and All Items →
  // Notes. Which one comes from the URL only (shared/featureScope.ts) — never
  // from the project the sidebar last had open.
  const scope = useFeatureScope();
  const effectiveProjectId = scopeNewItemProjectId(scope);
  const showProject = scopeShowsProject(scope);
  useScopeCrumbs(scope, NOTES_FEATURE);
  const { byId: projectsById } = useScopeProjects();
  // Who made each note, by their current display name (ownerName is a
  // cached copy and is sometimes just an email address).
  const { data: companyUsers = [] } = useQuery<UserType[]>({ queryKey: ["/api/users"] });
  const usersById = useMemo(() => new Map(companyUsers.map((u: any) => [String(u.id), u])), [companyUsers]);
  const isMobile = useIsMobile();
  const { toast } = useToast();
  const { uploadFile } = useUpload();
  usePageTitle({ pageName: "Notes" });

  // ── selection + edit state ────────────────────────────────────────────────
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  // What the editor starts from. Captured when a note is opened, NOT the live
  // list row: a refetch after each save would otherwise reset the editor (and
  // the cursor) to the server's copy mid-sentence.
  const [editorContent, setEditorContent] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const syncedNoteIdRef = useRef<string | null>(null);
  // ── new notes ─────────────────────────────────────────────────────────────
  // A new note opens at once, before the server answers: it is shown from
  // `pendingNotes` until the POST lands, and saves to it wait for that POST.
  const [pendingNotes, setPendingNotes] = useState<Note[]>([]);
  const pendingCreatesRef = useRef(new Map<string, Promise<boolean>>());
  // Notes made on this page that are thrown away if left blank.
  const freshNoteIdsRef = useRef(new Set<string>());
  const discardedIdsRef = useRef(new Set<string>());
  const focusTitleForRef = useRef<string | null>(null);
  // What the open note holds right now (for "is it still blank?").
  const liveTitleRef = useRef("");
  const liveBodyRef = useRef<{ html: string; text: string }>({ html: "", text: "" });
  const canvasRef = useRef<HTMLDivElement>(null);

  // ── list state ────────────────────────────────────────────────────────────
  const [searchTerm, setSearchTerm] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("newest");
  const [projectFilter, setProjectFilter] = useState<string>("any");
  const noteTitleRef = useRef<HTMLTextAreaElement>(null);
  // The title grows to fit its text.
  useLayoutEffect(() => {
    const el = noteTitleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [editTitle, selectedNoteId, isMobile]);
  const [visFilter, setVisFilter] = useState<"all" | NoteVisibility>("all");
  const [showArchived, setShowArchived] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  // ── dialogs ───────────────────────────────────────────────────────────────
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [templateSearch, setTemplateSearch] = useState("");
  const [uploading, setUploading] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── queries ───────────────────────────────────────────────────────────────
  const notesUrl = `/api/notes?${scopeQuery(scope)}`;
  const groupsUrl = `/api/note-groups?${scopeQuery(scope)}`;
  // Groups belong to one project (or the business), so All Items lists notes
  // without them.
  const useGroups = scope.kind !== "all";

  const { data: currentUser } = useQuery<UserType>({ queryKey: ["/api/auth/user"] });

  const notesKey = ["/api/notes", scopeKey(scope)];
  const { data: serverNotes, isLoading } = useQuery<Note[]>({
    queryKey: notesKey,
    queryFn: () => apiRequest(notesUrl, "GET"),
  });
  // The server's list plus any new note still on its way there.
  const notes = useMemo(() => {
    const list = serverNotes ?? [];
    const extra = pendingNotes.filter((p) => inScope(scope, p.projectId) && !list.some((n) => n.id === p.id));
    return extra.length ? [...extra, ...list] : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverNotes, pendingNotes, scopeKey(scope)]);

  const { data: noteGroups = [] } = useQuery<NoteGroup[]>({
    queryKey: ["/api/note-groups", scopeKey(scope)],
    queryFn: () => apiRequest(groupsUrl, "GET"),
    enabled: useGroups,
  });

  const { data: noteTemplates = [] } = useQuery<NoteTemplate[]>({
    queryKey: ["/api/note-templates", { activeOnly: "true" }],
    queryFn: () => apiRequest("/api/note-templates?activeOnly=true", "GET").catch(() => []),
    enabled: templateDialogOpen,
  });

  const { data: attachments = [] } = useQuery<NoteAttachment[]>({
    queryKey: ["/api/notes", selectedNoteId, "attachments"],
    queryFn: () => apiRequest(`/api/notes/${selectedNoteId}/attachments`, "GET"),
    // A new note has none — and doesn't exist on the server until its POST lands.
    enabled: !!selectedNoteId && !pendingNotes.some((p) => p.id === selectedNoteId),
  });

  const currentUserName = currentUser
    ? `${currentUser.firstName || ""} ${currentUser.lastName || ""}`.trim() || currentUser.email || "Unknown User"
    : "Unknown User";

  // ── mutations ─────────────────────────────────────────────────────────────
  // `goneId`: a note just deleted — its own queries are left alone.
  const invalidateNotes = useCallback((goneId?: string) => {
    queryClient.invalidateQueries({
      predicate: (q) => Array.isArray(q.queryKey) && q.queryKey[0] === "/api/notes" && (!goneId || q.queryKey[1] !== goneId),
    });
    if (effectiveProjectId) queryClient.invalidateQueries({ queryKey: ["/api/activities", effectiveProjectId] });
  }, [effectiveProjectId]);
  const invalidateGroups = () => queryClient.invalidateQueries({ queryKey: ["/api/note-groups"] });

  const saveMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: NotePatch }) => {
      // A brand-new note: wait for it to exist on the server first.
      const created = pendingCreatesRef.current.get(id);
      if (created && !(await created)) return null;
      if (discardedIdsRef.current.has(id)) return null;
      return apiRequest(`/api/notes/${id}`, "PATCH", data);
    },
    onSuccess: () => {
      invalidateNotes();
      setSaveState((s) => (pendingSaveRef.current ? s : "saved"));
    },
    onError: (err, { id }) => {
      if (discardedIdsRef.current.has(id)) return;
      setSaveState("error");
      toast({ title: "Couldn't save", description: serverMessage(err, "Your last change wasn't saved."), variant: "destructive" });
    },
  });

  const patchNote = useMutation({
    mutationFn: ({ id, data }: { id: string; data: NotePatch }) => apiRequest(`/api/notes/${id}`, "PATCH", data),
    onSuccess: () => invalidateNotes(),
    onError: (err) => toast({ title: "Couldn't update note", description: serverMessage(err, "Try again."), variant: "destructive" }),
  });

  const deleteNoteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/notes/${id}`, "DELETE"),
    onSuccess: async (_, id) => {
      // The note is gone: forget it before anything refetches, so nothing asks
      // the server for it (its files, a queued save) and gets a 404.
      freshNoteIdsRef.current.delete(id);
      discardedIdsRef.current.add(id);
      if (pendingSaveRef.current?.noteId === id) { clearTimeout(saveTimerRef.current); pendingSaveRef.current = null; }
      if (syncedNoteIdRef.current === id) syncedNoteIdRef.current = null;
      if (selectedNoteId === id) setSelectedNoteId(null);
      const attachmentsKey = ["/api/notes", id, "attachments"];
      await queryClient.cancelQueries({ queryKey: attachmentsKey });
      queryClient.removeQueries({ queryKey: attachmentsKey });
      queryClient.setQueryData<Note[]>(notesKey, (old) => old?.filter((n) => n.id !== id));
      invalidateNotes(id);
      toast({ title: "Note deleted" });
    },
    onError: (err) => toast({ title: "Couldn't delete note", description: serverMessage(err, "Try again."), variant: "destructive" }),
  });

  const archiveMutation = useMutation({
    mutationFn: ({ id, archive }: { id: string; archive: boolean }) =>
      apiRequest(`/api/notes/${id}/${archive ? "archive" : "unarchive"}`, "POST"),
    onSuccess: (_, { id, archive }) => {
      invalidateNotes();
      if (archive && selectedNoteId === id && !showArchived) closeNote();
      toast({ title: archive ? "Note archived" : "Note restored" });
    },
    onError: (err) => toast({ title: "Couldn't archive note", description: serverMessage(err, "Try again."), variant: "destructive" }),
  });

  const createGroupMutation = useMutation({
    mutationFn: (data: { name: string; projectId?: string | null }) => apiRequest("/api/note-groups", "POST", data),
    onSuccess: () => {
      invalidateGroups();
      setIsCreateGroupOpen(false);
      setNewGroupName("");
      toast({ title: "Group created" });
    },
    onError: () => toast({ title: "Couldn't create group", variant: "destructive" }),
  });

  const deleteGroupMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/note-groups/${id}`, "DELETE"),
    onSuccess: () => { invalidateGroups(); invalidateNotes(); },
    onError: () => toast({ title: "Couldn't delete group", variant: "destructive" }),
  });

  const createTaskMutation = useMutation({
    mutationFn: (title: string) =>
      apiRequest("/api/tasks", "POST", { title, ...(effectiveProjectId ? { projectId: effectiveProjectId } : {}) }),
    onSuccess: (_, title) => {
      queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      toast({ title: "Task created", description: title.length > 60 ? `${title.slice(0, 60)}…` : title });
    },
    onError: (err) => toast({ title: "Couldn't create task", description: serverMessage(err, "Try again."), variant: "destructive" }),
  });

  const removeAttachment = useMutation({
    mutationFn: (attachmentId: string) => apiRequest(`/api/notes/${selectedNoteId}/attachments/${attachmentId}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/notes", selectedNoteId, "attachments"] }),
    onError: (err) => toast({ title: "Couldn't remove file", description: serverMessage(err, "Try again."), variant: "destructive" }),
  });

  // ── list: filter, sort, sections ──────────────────────────────────────────
  const { activeNotes, archivedNotes } = useMemo(() => {
    const active: Note[] = [];
    const archived: Note[] = [];
    notes.forEach((n) => (n.archivedAt ? archived.push(n) : active.push(n)));
    return { activeNotes: active, archivedNotes: archived };
  }, [notes]);

  const listNotes = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const pool = showArchived ? archivedNotes : activeNotes;
    const filtered = pool.filter((n) => {
      if (!inScope(scope, n.projectId)) return false; // a just-moved note, before the refetch
      if (visFilter !== "all" && normaliseNoteVisibility(n.visibility) !== visFilter) return false;
      if (projectFilter !== "any" && (n.projectId || "business") !== projectFilter) return false;
      if (!term) return true;
      return `${n.title} ${notePreviewText(n, 100000)} ${n.ownerName || ""}`.toLowerCase().includes(term);
    });
    const time = (d: any) => (d ? new Date(d).getTime() : 0);
    const sorters: Record<SortKey, (a: Note, b: Note) => number> = {
      newest: (a, b) => time(b.updatedAt) - time(a.updatedAt),
      oldest: (a, b) => time(a.updatedAt) - time(b.updatedAt),
      created: (a, b) => time(b.createdAt) - time(a.createdAt),
      alpha: (a, b) => noteDisplayTitle(a).localeCompare(noteDisplayTitle(b)),
    };
    return [...filtered].sort(sorters[sortBy]);
  }, [activeNotes, archivedNotes, showArchived, searchTerm, visFilter, sortBy, scope, projectFilter]);

  // Projects that have notes here, for the All Items project filter.
  const projectOptions = useMemo(() => {
    if (!showProject) return [];
    const ids = Array.from(new Set(notes.map((n) => n.projectId || "business")));
    return ids
      .map((id) => ({ id, name: id === "business" ? "Business" : projectsById.get(id)?.name ?? "Other project" }))
      .sort((a, b) => (a.id === "business" ? -1 : b.id === "business" ? 1 : a.name.localeCompare(b.name)));
  }, [showProject, notes, projectsById]);

  const sections = useMemo(() => {
    const out: { key: string; label: string; notes: Note[]; group?: NoteGroup }[] = [];
    if (showArchived) return [{ key: "archived", label: "Archived", notes: listNotes }];
    const pinned = listNotes.filter((n) => n.pinned);
    const rest = listNotes.filter((n) => !n.pinned);
    if (pinned.length) out.push({ key: "pinned", label: "Pinned", notes: pinned });
    const groups = useGroups ? noteGroups : [];
    const groupIds = new Set(groups.map((g) => g.id));
    for (const g of groups) {
      out.push({ key: `group:${g.id}`, label: g.name, notes: rest.filter((n) => n.groupId === g.id), group: g });
    }
    const loose = rest.filter((n) => !n.groupId || !groupIds.has(n.groupId));
    out.push({ key: "all", label: groups.length ? "Other notes" : "All notes", notes: loose });
    return out;
  }, [listNotes, noteGroups, showArchived, useGroups]);

  const orderedVisible = useMemo(
    () => sections.flatMap((s) => (collapsed.has(s.key) ? [] : s.notes)),
    [sections, collapsed],
  );

  const selectedNote = useMemo(() => notes.find((n) => n.id === selectedNoteId) ?? null, [notes, selectedNoteId]);
  const pinnedCount = activeNotes.filter((n) => n.pinned).length;

  // ── open / close ──────────────────────────────────────────────────────────
  // Opening a note only loads it into the editor. Nothing here saves.
  function openNote(note: Note) {
    if (syncedNoteIdRef.current && syncedNoteIdRef.current !== note.id) discardIfBlank(syncedNoteIdRef.current);
    flushPendingSave();
    setSelectedNoteId(note.id);
    syncedNoteIdRef.current = note.id;
    const title = note.title === "Untitled" ? "" : note.title || "";
    const body = noteBodyHtml(note);
    setEditTitle(title);
    setEditorContent(body);
    liveTitleRef.current = title;
    liveBodyRef.current = { html: body, text: notePreviewText(note, 100000) };
    setSaveState("saved");
  }
  function closeNote() {
    discardIfBlank(syncedNoteIdRef.current);
    flushPendingSave();
    setSelectedNoteId(null);
    syncedNoteIdRef.current = null;
  }

  /**
   * Leaving a note made here without writing anything throws it away, so
   * blank "Untitled" notes don't pile up. The server checks again (owner,
   * still blank, no files) before deleting.
   */
  function discardIfBlank(id: string | null, onUnload = false) {
    if (!id || !freshNoteIdsRef.current.has(id) || id !== syncedNoteIdRef.current) return;
    const { html, text } = liveBodyRef.current;
    if (!isBlankNote({ title: liveTitleRef.current, contentHtml: html, contentText: text })) return;
    if (queryClient.getQueryData<NoteAttachment[]>(["/api/notes", id, "attachments"])?.length) return;
    freshNoteIdsRef.current.delete(id);
    discardedIdsRef.current.add(id);
    if (pendingSaveRef.current?.noteId === id) {
      clearTimeout(saveTimerRef.current);
      pendingSaveRef.current = null;
    }
    const url = `/api/notes/${id}/discard-empty`;
    if (onUnload) {
      // The page is going away: no time to wait for anything.
      if (!pendingCreatesRef.current.has(id)) {
        fetch(`${getApiBaseUrl()}${url}`, { method: "POST", credentials: "include", keepalive: true }).catch(() => {});
      }
      return;
    }
    setPendingNotes((list) => list.filter((n) => n.id !== id));
    queryClient.setQueryData<Note[]>(notesKey, (old) => old?.filter((n) => n.id !== id));
    const created = pendingCreatesRef.current.get(id) ?? Promise.resolve(true);
    created
      .then((ok) => (ok ? apiRequest(url, "POST") : null))
      .then(() => invalidateNotes())
      .catch(() => {});
  }

  // Land on the top note (pinned first) instead of a blank "select a note"
  // screen. Phones start on the list.
  useEffect(() => {
    if (isLoading || isMobile) return;
    if (selectedNote && (showArchived ? selectedNote.archivedAt : !selectedNote.archivedAt)) return;
    const first = orderedVisible[0] ?? listNotes[0];
    if (first) openNote(first);
    else if (selectedNoteId && !selectedNote) setSelectedNoteId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, isMobile, orderedVisible, listNotes, selectedNote, showArchived]);

  // A note picked before the list finished loading still gets its fields once it arrives.
  useEffect(() => {
    if (selectedNote && syncedNoteIdRef.current !== selectedNote.id) openNote(selectedNote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNote]);

  // ── autosave (only on real edits) ─────────────────────────────────────────
  // Bound to the note id it was scheduled for, so switching notes mid-debounce
  // still saves to the right one; fields accumulate so title + body both land.
  const pendingSaveRef = useRef<{ noteId: string; data: NotePatch } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const flushPendingSave = useCallback(() => {
    clearTimeout(saveTimerRef.current);
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) saveMutation.mutate({ id: pending.noteId, data: pending.data });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scheduleAutoSave = useCallback(
    (data: NotePatch) => {
      const noteId = syncedNoteIdRef.current;
      if (!noteId) return;
      if (pendingSaveRef.current && pendingSaveRef.current.noteId !== noteId) flushPendingSave();
      pendingSaveRef.current = { noteId, data: { ...(pendingSaveRef.current?.data ?? {}), ...data } };
      setSaveState("saving");
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(flushPendingSave, 800);
    },
    [flushPendingSave],
  );

  const handleTitleChange = (value: string) => {
    setEditTitle(value);
    liveTitleRef.current = value;
    const stored = selectedNote?.title === "Untitled" ? "" : selectedNote?.title || "";
    if (value === stored && !pendingSaveRef.current) return;
    scheduleAutoSave({ title: value.trim() ? value : "Untitled" });
  };

  const handleContentChange = useCallback(
    (html: string, text: string) => {
      // NotionEditor reports only real edits; text comes from the editor, so no
      // tags or entities ever reach contentText (the server recomputes it too).
      const plain = text?.trim() ? text.replace(/\s+/g, " ").trim() : htmlToPlainText(html);
      liveBodyRef.current = { html, text: plain };
      scheduleAutoSave({ contentHtml: html, contentText: plain, content: plain });
    },
    [scheduleAutoSave],
  );

  // Leaving the page (or closing the tab) counts as leaving the open note.
  useEffect(() => {
    const onHide = () => discardIfBlank(syncedNoteIdRef.current, true);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      discardIfBlank(syncedNoteIdRef.current);
      flushPendingSave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flushPendingSave]);

  // A new note opens with the cursor in its title.
  useEffect(() => {
    if (!selectedNoteId || focusTitleForRef.current !== selectedNoteId) return;
    focusTitleForRef.current = null;
    const el = noteTitleRef.current;
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, [selectedNoteId, isMobile]);

  const focusBody = () => {
    const body = canvasRef.current?.querySelector<HTMLElement>(".ProseMirror, [contenteditable='true']");
    body?.focus();
  };

  // ── actions ───────────────────────────────────────────────────────────────
  const newNotePayload = (overrides: NotePatch = {}): NotePatch => ({
    title: "Untitled",
    content: "",
    contentHtml: "",
    contentText: "",
    author: currentUserName,
    ownerName: currentUserName,
    visibility: DEFAULT_NOTE_VISIBILITY,
    projectId: effectiveProjectId ?? undefined,
    category: "General",
    customFields: {},
    ...overrides,
  });

  // Opens the new note straight away (no waiting on the server), at the top of
  // the list, cursor in the title. The POST runs behind it; if it fails the
  // note goes away again and a toast says so.
  const createNote = (overrides: NotePatch = {}) => {
    const id = newNoteId();
    const payload = { ...newNotePayload(overrides), id };
    const now = new Date().toISOString();
    const draft = {
      ...payload,
      type: "note",
      status: "todo",
      projectId: effectiveProjectId ?? null,
      ownerId: currentUser?.id ?? null,
      companyId: (currentUser as any)?.companyId ?? null,
      pinned: false,
      archivedAt: null,
      groupId: null,
      createdAt: now,
      updatedAt: now,
    } as unknown as Note;
    // Nothing may hide it: drop search/filters, open its section.
    setShowArchived(false);
    setSearchTerm("");
    setVisFilter("all");
    setProjectFilter("any");
    setCollapsed((prev) => (prev.has("all") ? new Set(Array.from(prev).filter((k) => k !== "all")) : prev));

    setPendingNotes((list) => [draft, ...list]);
    freshNoteIdsRef.current.add(id);
    focusTitleForRef.current = id;
    openNote(draft);

    const created = apiRequest("/api/notes", "POST", payload).then(
      (saved: Note) => {
        queryClient.setQueryData<Note[]>(notesKey, (old) => (old ? [saved, ...old.filter((n) => n.id !== id)] : old));
        setPendingNotes((list) => list.filter((n) => n.id !== id));
        invalidateNotes();
        return true;
      },
      (err) => {
        setPendingNotes((list) => list.filter((n) => n.id !== id));
        freshNoteIdsRef.current.delete(id);
        discardedIdsRef.current.add(id);
        if (syncedNoteIdRef.current === id) {
          if (pendingSaveRef.current?.noteId === id) { clearTimeout(saveTimerRef.current); pendingSaveRef.current = null; }
          setSelectedNoteId(null);
          syncedNoteIdRef.current = null;
        }
        toast({ title: "Couldn't create note", description: serverMessage(err, "Try again."), variant: "destructive" });
        return false;
      },
    );
    pendingCreatesRef.current.set(id, created);
    created.finally(() => pendingCreatesRef.current.delete(id));
  };

  const handleNewNote = () => createNote();

  const handleCreateFromTemplate = (template: NoteTemplate) => {
    setTemplateDialogOpen(false);
    setTemplateSearch("");
    const html =
      template.contentHtml ||
      (template.contentText || "").split("\n").map((line) => `<p>${line || "<br>"}</p>`).join("");
    createNote({ title: template.defaultTitle || "Untitled", contentHtml: html, contentText: template.contentText || "", content: template.contentText || "" });
  };

  const handleTogglePin = (note: Note) => {
    if (!note.pinned && pinnedCount >= MAX_PINNED) {
      toast({ title: `Up to ${MAX_PINNED} pinned notes`, description: "Unpin one first.", variant: "destructive" });
      return;
    }
    patchNote.mutate({ id: note.id, data: { pinned: !note.pinned } });
  };

  const handleVisibility = (note: Note, visibility: NoteVisibility) => {
    if (normaliseNoteVisibility(note.visibility) === visibility) return;
    patchNote.mutate({ id: note.id, data: { visibility } });
  };

  const handleCreateTask = useCallback(
    (text: string) => {
      const title = text.replace(/\s+/g, " ").trim().slice(0, 200);
      if (title) createTaskMutation.mutate(title);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [effectiveProjectId],
  );

  const attachFiles = async (files: File[]) => {
    const note = selectedNote;
    if (!note || files.length === 0) return;
    setUploading((n) => n + files.length);
    for (const file of files) {
      try {
        const result: any = await uploadFile(file);
        if (!result?.objectPath) throw new Error("Upload failed");
        await apiRequest(`/api/notes/${note.id}/attachments`, "POST", {
          fileName: file.name,
          objectPath: result.objectPath,
          uploadGrant: result.uploadGrant,
          fileSize: file.size,
          mimeType: file.type || undefined,
        });
      } catch (err) {
        toast({ title: `Couldn't attach ${file.name}`, description: serverMessage(err, "Try again."), variant: "destructive" });
      } finally {
        setUploading((n) => n - 1);
      }
    }
    queryClient.invalidateQueries({ queryKey: ["/api/notes", note.id, "attachments"] });
  };

  const exportPdf = (note: Note) => {
    const w = window.open("", "_blank");
    if (!w) {
      toast({ title: "Allow pop-ups to export", variant: "destructive" });
      return;
    }
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    w.document.write(`<!doctype html><html><head><title>${esc(note.title || "Note")}</title>
      <style>body{font-family:Inter,system-ui,sans-serif;color:#2C2825;max-width:720px;margin:40px auto;padding:0 24px;line-height:1.6}
      h1.t{font-size:24px;margin:0 0 4px}p.m{color:#6B6561;font-size:12px;margin:0 0 24px}img{max-width:100%}</style></head>
      <body><h1 class="t">${esc(noteDisplayTitle(note))}</h1>
      <p class="m">Updated ${esc(auDate(note.updatedAt))}${note.ownerName ? ` · ${esc(note.ownerName)}` : ""}</p>
      ${noteBodyHtml(note)}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
  };

  const toggleSection = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  const filteredTemplates = templateSearch.trim()
    ? noteTemplates.filter((t) => `${t.name} ${t.description || ""}`.toLowerCase().includes(templateSearch.toLowerCase()))
    : noteTemplates;

  const showList = !isMobile || !selectedNote;
  const showCanvas = !isMobile || !!selectedNote;
  const filtersOn = visFilter !== "all" || showArchived || projectFilter !== "any";

  // ── render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-full min-h-0" data-testid="notes-page">
      {/* ── LEFT: note list ─────────────────────────────────────────────── */}
      {showList && (
        <aside
          className={cn(
            "flex flex-col min-h-0 flex-shrink-0 bg-[#FCFBF9] dark:bg-[hsl(36_7%_13%)]",
            isMobile ? "w-full" : "border-r border-[#EFECE7] dark:border-[hsl(var(--sheet-border))]",
          )}
          style={isMobile ? undefined : { width: LIST_WIDTH }}
          data-testid="notes-list-pane"
        >
          <div className="h-[34px] flex-shrink-0 flex items-center gap-1 px-2 border-b border-[hsl(var(--sheet-border))]">
            <ToolbarSearchInput value={searchTerm} onChange={setSearchTerm} placeholder="Search notes..." className="md:w-auto flex-1 min-w-0" testId="input-search-notes" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <ToolbarIconButton icon={ArrowDownUp} label="Sort" active={sortBy !== "newest"} data-testid="button-sort-notes" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuRadioGroup value={sortBy} onValueChange={(v) => setSortBy(v as SortKey)}>
                  <DropdownMenuRadioItem value="newest" data-testid="sort-newest">Newest first</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="oldest">Oldest first</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="created">Date created</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="alpha">A–Z</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <ToolbarIconButton icon={Filter} label="Filter" active={filtersOn} data-testid="button-filter-notes" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-48">
                <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Who can see</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={visFilter} onValueChange={(v) => setVisFilter(v as any)}>
                  <DropdownMenuRadioItem value="all">Any</DropdownMenuRadioItem>
                  {NOTE_VISIBILITIES.map((v) => (
                    <DropdownMenuRadioItem key={v} value={v}>{NOTE_VISIBILITY_LABELS[v]}</DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                {projectOptions.length > 1 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Project</DropdownMenuLabel>
                    <DropdownMenuRadioGroup value={projectFilter} onValueChange={setProjectFilter}>
                      <DropdownMenuRadioItem value="any" data-testid="filter-project-any">Any project</DropdownMenuRadioItem>
                      {projectOptions.map((p) => (
                        <DropdownMenuRadioItem key={p.id} value={p.id} data-testid={`filter-project-${p.id}`}>
                          <span className="truncate">{p.name}</span>
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setShowArchived((s) => !s)} data-testid="toggle-archived-notes">
                  {showArchived ? <Check className="h-3.5 w-3.5 mr-2" /> : <Archive className="h-3.5 w-3.5 mr-2" />}
                  Show archived{archivedNotes.length ? ` (${archivedNotes.length})` : ""}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <NewSplitButton
              onNew={handleNewNote}
              onTemplate={() => setTemplateDialogOpen(true)}
              onGroup={useGroups ? () => setIsCreateGroupOpen(true) : undefined}
            />
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-1.5 pb-3" data-testid="notes-list">
            {isLoading ? (
              <div className="space-y-1 px-1.5 pt-2" data-testid="notes-skeleton" aria-busy="true">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="rounded-md px-2.5 py-2 space-y-1.5">
                    <div className="h-3.5 w-3/4 rounded bg-muted/70 animate-pulse" />
                    <div className="h-3 w-full rounded bg-muted/50 animate-pulse" />
                    <div className="h-2.5 w-1/2 rounded bg-muted/40 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : listNotes.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-10 px-4" data-testid="notes-list-empty">
                {searchTerm || visFilter !== "all" || projectFilter !== "any" ? "No notes match" : showArchived ? "No archived notes" : "No notes yet"}
              </p>
            ) : (
              sections.map((section) =>
                section.notes.length === 0 && !section.group ? null : (
                  <div key={section.key} className="pt-2" data-testid={`notes-section-${section.key}`}>
                    <div className="group/sec flex items-center gap-1 h-6 px-1.5">
                      <button
                        type="button"
                        onClick={() => toggleSection(section.key)}
                        className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[hsl(var(--mdt-faint))] hover:text-foreground"
                        aria-expanded={!collapsed.has(section.key)}
                      >
                        {collapsed.has(section.key) ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                        {section.group && <Folder className="h-3 w-3" />}
                        <span className="truncate max-w-[170px]">{section.label}</span>
                        {section.key !== "pinned" && <span className="font-normal">· {section.notes.length}</span>}
                      </button>
                      {section.group && (
                        <button
                          type="button"
                          title="Delete group (its notes stay)"
                          onClick={() => deleteGroupMutation.mutate(section.group!.id)}
                          className="ml-auto opacity-0 group-hover/sec:opacity-100 text-[hsl(var(--mdt-faint))] hover:text-destructive"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    {!collapsed.has(section.key) &&
                      section.notes.map((note) => (
                        <NoteRow
                          key={note.id}
                          note={note}
                          author={noteAuthorName(note, usersById)}
                          project={showProject
                            ? (note.projectId
                                ? { name: projectsById.get(note.projectId)?.name ?? "Project", color: (projectsById.get(note.projectId) as any)?.color ?? null }
                                : { name: "Business", business: true })
                            : undefined}
                          selected={note.id === selectedNoteId}
                          onSelect={() => openNote(note)}
                        />
                      ))}
                  </div>
                ),
              )
            )}
          </div>
        </aside>
      )}

      {/* ── RIGHT: writing canvas ──────────────────────────────────────── */}
      {showCanvas && (
        <section className="flex-1 min-w-0 flex flex-col min-h-0 bg-[hsl(var(--sheet))]" data-testid="notes-canvas-pane">
          <div className="h-[34px] flex-shrink-0 flex items-center gap-1 px-2.5 min-w-0 overflow-hidden border-b border-[hsl(var(--sheet-border))]">
            {isMobile && (
              <ToolbarIconButton icon={ArrowLeft} label="All notes" onClick={closeNote} data-testid="button-back-to-list" />
            )}
            {selectedNote && <SaveIndicator state={saveState} />}
            <div className="flex-1" />
            {selectedNote && (
              <>
                <VisibilityPill
                  value={normaliseNoteVisibility(selectedNote.visibility)}
                  onChange={(v) => handleVisibility(selectedNote, v)}
                />
                <ToolbarIconButton icon={Paperclip} label="Attach file" onClick={() => fileInputRef.current?.click()} data-testid="button-attach-file" />
                <ToolbarIconButton
                  icon={selectedNote.pinned ? PinOff : Pin}
                  label={selectedNote.pinned ? "Unpin" : "Pin to top"}
                  active={!!selectedNote.pinned}
                  onClick={() => handleTogglePin(selectedNote)}
                  data-testid="button-pin-note"
                />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <ToolbarIconButton icon={MoreVertical} label="More" data-testid="button-note-menu" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    {useGroups && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger><Folder className="h-3.5 w-3.5 mr-2" />Move to group</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-44">
                        <DropdownMenuItem onClick={() => patchNote.mutate({ id: selectedNote.id, data: { groupId: null } })}>
                          {!selectedNote.groupId && <Check className="h-3.5 w-3.5 mr-2" />}No group
                        </DropdownMenuItem>
                        {noteGroups.map((g) => (
                          <DropdownMenuItem key={g.id} onClick={() => patchNote.mutate({ id: selectedNote.id, data: { groupId: g.id } })}>
                            {selectedNote.groupId === g.id && <Check className="h-3.5 w-3.5 mr-2" />}{g.name}
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => setIsCreateGroupOpen(true)}><FolderPlus className="h-3.5 w-3.5 mr-2" />New group…</DropdownMenuItem>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    )}
                    <DropdownMenuItem onClick={() => exportPdf(selectedNote)}><Download className="h-3.5 w-3.5 mr-2" />Export PDF</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => archiveMutation.mutate({ id: selectedNote.id, archive: !selectedNote.archivedAt })}>
                      {selectedNote.archivedAt ? <ArchiveRestore className="h-3.5 w-3.5 mr-2" /> : <Archive className="h-3.5 w-3.5 mr-2" />}
                      {selectedNote.archivedAt ? "Restore" : "Archive"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setConfirmDeleteId(selectedNote.id)}>
                      <Trash2 className="h-3.5 w-3.5 mr-2" />Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>

          {selectedNote ? (
            <div
              className={cn("note-scroll flex-1 min-h-0 overflow-y-auto relative", dragOver && "ring-2 ring-inset ring-primary/40")}
              onDragOver={(e) => {
                if (Array.from(e.dataTransfer.types).includes("Files")) { e.preventDefault(); setDragOver(true); }
              }}
              onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
              onDrop={(e) => {
                setDragOver(false);
                if (e.defaultPrevented) return; // an image the editor already put in the body
                const files = Array.from(e.dataTransfer.files ?? []);
                if (files.length) { e.preventDefault(); attachFiles(files); }
              }}
              data-testid="note-canvas"
              ref={canvasRef}
            >
              <div className={cn("max-w-[880px] px-6 md:px-14 pt-8 pb-16", isMobile && "px-4 pt-5")}>
                {/* Wraps instead of running off a phone screen; still one line of
                    text — Enter doesn't add one. */}
                <textarea
                  ref={noteTitleRef}
                  rows={1}
                  value={editTitle}
                  onChange={(e) => handleTitleChange(e.target.value.replace(/\r?\n/g, " "))}
                  onKeyDown={(e) => {
                    // Enter goes on to the body, like starting a new line.
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); focusBody(); }
                  }}
                  placeholder={noteDisplayTitle(selectedNote) === "New note" ? "Untitled" : noteDisplayTitle(selectedNote)}
                  className="block w-full resize-none overflow-hidden text-2xl font-bold leading-tight bg-transparent border-none outline-none p-0 text-foreground placeholder:text-muted-foreground/40"
                  data-testid="input-note-title"
                />
                <p className="mt-1 mb-4 text-xs text-[hsl(var(--mdt-faint))]" data-testid="text-note-subtitle">
                  Updated {auDate(selectedNote.updatedAt)}
                  {selectedNote.ownerName ? ` · ${selectedNote.ownerName}` : ""}
                  {selectedNote.archivedAt ? " · Archived" : ""}
                </p>
                <SafeNotionEditor
                  recordId={selectedNote.id}
                  context="editor:note"
                  content={editorContent}
                  onChange={handleContentChange}
                  onCreateTask={handleCreateTask}
                  showBlockMenu={false}
                  className="note-canvas text-[15px] text-foreground"
                  placeholder="Start writing, or press '/' for commands…"
                />

                {(attachments.length > 0 || uploading > 0) && (
                  <div className="mt-8 pt-3 border-t border-[#EFECE7] dark:border-[hsl(var(--sheet-border))]" data-testid="note-attachments">
                    <div className="flex flex-wrap gap-1.5">
                      {attachments.map((a) => (
                        <div
                          key={a.id}
                          className="group/att inline-flex items-center gap-1.5 h-7 pl-2 pr-1 rounded-md border border-[hsl(var(--sheet-border))] text-xs max-w-[260px]"
                        >
                          <Paperclip className="h-3 w-3 text-[hsl(var(--mdt-faint))] flex-shrink-0" />
                          <a href={a.objectPath} target="_blank" rel="noreferrer" className="truncate hover:underline" title={a.fileName}>
                            {a.fileName}
                          </a>
                          {a.fileSize ? <span className="text-[hsl(var(--mdt-faint))] flex-shrink-0">{formatBytes(a.fileSize)}</span> : null}
                          <button
                            type="button"
                            aria-label={`Remove ${a.fileName}`}
                            onClick={() => removeAttachment.mutate(a.id)}
                            className="h-5 w-5 inline-flex items-center justify-center rounded text-[hsl(var(--mdt-faint))] opacity-0 group-hover/att:opacity-100 hover:text-destructive"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                      {uploading > 0 && (
                        <span className="inline-flex items-center h-7 px-2 text-xs text-muted-foreground">Uploading {uploading}…</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => { attachFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }}
              />
            </div>
          ) : isLoading ? (
            <div className="flex-1" data-testid="notes-detail-loading" aria-busy="true" />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-8" data-testid="notes-empty">
              <FileText className="h-8 w-8 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">
                {notes.length === 0 ? "No notes yet" : "No notes match"}
              </p>
              {notes.length === 0 && (
                <Button size="sm" onClick={handleNewNote} data-testid="button-first-note">
                  <Plus className="h-4 w-4 mr-1" />New note
                </Button>
              )}
            </div>
          )}
        </section>
      )}

      {/* ── dialogs ────────────────────────────────────────────────────── */}
      <Dialog open={isCreateGroupOpen} onOpenChange={setIsCreateGroupOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>New group</DialogTitle></DialogHeader>
          <form
            className="flex gap-2 mt-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (newGroupName.trim()) createGroupMutation.mutate({ name: newGroupName.trim(), projectId: effectiveProjectId });
            }}
          >
            <Input placeholder="Group name…" value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} autoFocus />
            <Button type="submit" disabled={!newGroupName.trim() || createGroupMutation.isPending}>Create</Button>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirmDeleteId} onOpenChange={(open) => !open && setConfirmDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete note?</AlertDialogTitle>
            <AlertDialogDescription>This can't be undone. Archive it instead to keep it out of the way.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmDeleteId) deleteNoteMutation.mutate(confirmDeleteId);
                setConfirmDeleteId(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={templateDialogOpen} onOpenChange={(open) => { setTemplateDialogOpen(open); if (!open) setTemplateSearch(""); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>New note from template</DialogTitle></DialogHeader>
          <div className="relative mb-3">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input placeholder="Search templates..." value={templateSearch} onChange={(e) => setTemplateSearch(e.target.value)} className="pl-8" />
          </div>
          <div className="max-h-72 overflow-y-auto -mx-1 px-1 space-y-0.5">
            {filteredTemplates.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                {noteTemplates.length === 0 ? "No templates yet" : "No matching templates"}
              </p>
            ) : (
              filteredTemplates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleCreateFromTemplate(t)}
                  className="w-full text-left rounded-md px-3 py-2 hover:bg-[hsl(var(--mdt-hover))]"
                >
                  <div className="text-sm font-medium">{t.name}</div>
                  {t.description && <div className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{t.description}</div>}
                </button>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Pieces ──────────────────────────────────────────────────────────────────

/** The creator's display name: their name today, else the cached one (never an email). */
function noteAuthorName(note: Note, usersById: Map<string, any>): string {
  const u = note.ownerId ? usersById.get(String(note.ownerId)) : null;
  const live = u ? [u.firstName, u.lastName].filter(Boolean).join(" ").trim() : "";
  return live || cleanPersonName(note.ownerName);
}

function NoteRow({ note, selected, onSelect, author, project }: {
  note: Note;
  selected: boolean;
  onSelect: () => void;
  author: string;
  /** Lists that span jobs (All Items): the note's project, or the business. Omitted inside one project. */
  project?: { name: string; color?: string | null; business?: boolean };
}) {
  const preview = noteRowPreview(note);
  const visibility = normaliseNoteVisibility(note.visibility);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "relative w-full text-left rounded-md px-2.5 py-2 mt-0.5 transition-colors",
        selected
          ? "bg-[#EFECE7] text-[#2C2825] dark:bg-[hsl(34_7%_22%)] dark:text-[hsl(40_20%_94%)]"
          : "hover:bg-[hsl(var(--mdt-hover))] text-foreground",
      )}
      data-testid={`note-row-${note.id}`}
      data-selected={selected ? "true" : undefined}
    >
      {selected && <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-primary" aria-hidden />}
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="text-[13px] font-semibold truncate flex-1" data-testid="note-row-title">{noteDisplayTitle(note)}</span>
        {visibility === "client" && (
          <span className="flex-shrink-0 h-4 px-1.5 rounded text-[10px] leading-4 font-medium bg-[hsl(var(--primary-light))] text-primary dark:bg-primary/20" data-testid="pill-client">
            Client
          </span>
        )}
        {visibility === "private" && <Lock className="h-3 w-3 flex-shrink-0 opacity-50" aria-label="Only me" />}
        {note.pinned && <Pin className="h-3 w-3 flex-shrink-0 opacity-50" aria-label="Pinned" />}
      </div>
      {preview && (
        <p className={cn("text-xs truncate mt-0.5", selected ? "text-[#4A4540] dark:text-[hsl(40_10%_78%)]" : "text-muted-foreground")} data-testid="note-row-preview">
          {preview}
        </p>
      )}
      {/* Date · who made it · project (the project only where the list spans jobs) */}
      <div
        className={cn("flex items-center gap-1 min-w-0 text-[11px] mt-0.5", selected ? "text-[#6B6561] dark:text-[hsl(40_6%_65%)]" : "text-[hsl(var(--mdt-faint))]")}
        data-testid="note-row-meta"
      >
        <span className="shrink-0">{formatAuDate(note.updatedAt)}</span>
        {/* Out of room, the author's name gives way first (it shrinks far
            faster); the chip only truncates once the author is down to a few
            letters. */}
        {author && <span className="min-w-[2.5rem] shrink-[1000] truncate">· {author}</span>}
        {project && (
          <>
            <span className="shrink-0">·</span>
            {/* At most 160px; longer names end in "…", full name on hover. */}
            <ProjectChip name={project.name} color={project.color} business={project.business} className="shrink max-w-[160px]" />
          </>
        )}
      </div>
    </button>
  );
}

/** One purple split button: "+ New" makes a note; ⌄ offers template / group. */
function NewSplitButton({ onNew, onTemplate, onGroup, disabled }: {
  onNew: () => void;
  onTemplate: () => void;
  onGroup?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex-shrink-0 inline-flex h-6 rounded-md bg-primary text-primary-foreground text-xs font-medium overflow-hidden">
      <button type="button" onClick={onNew} disabled={disabled} className="inline-flex items-center gap-1 pl-2 pr-1.5 hover:bg-white/10 disabled:opacity-60" data-testid="button-new-note">
        <Plus className="h-3.5 w-3.5" />New
      </button>
      <span className="w-px my-1 bg-white/30" aria-hidden />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="More ways to add" className="px-1 hover:bg-white/10 data-[state=open]:bg-white/10" data-testid="button-new-note-menu">
            <ChevronDown className="h-3 w-3" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={onTemplate} data-testid="menu-note-from-template"><LayoutTemplate className="h-3.5 w-3.5 mr-2" />From template</DropdownMenuItem>
          {onGroup && <DropdownMenuItem onClick={onGroup} data-testid="menu-new-group"><FolderPlus className="h-3.5 w-3.5 mr-2" />New group</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  const tone = state === "saved" ? "bg-[hsl(var(--sage))]" : state === "saving" ? "bg-[hsl(var(--amber))]" : "bg-[hsl(var(--coral))]";
  const label = state === "saved" ? "Saved" : state === "saving" ? "Saving…" : "Not saved";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-[hsl(var(--mdt-faint))]" data-testid="note-save-state" data-state={state}>
      <span className={cn("h-[6px] w-[6px] rounded-full", tone)} aria-hidden />
      {label}
    </span>
  );
}

/** "Team only ⌄" — change who can see the note without opening anything. */
function VisibilityPill({ value, onChange }: { value: NoteVisibility; onChange: (v: NoteVisibility) => void }) {
  const Icon = VISIBILITY_ICONS[value];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 h-6 px-2 mr-1 rounded-full border border-[hsl(var(--sheet-border))] text-xs text-foreground hover:bg-[hsl(var(--mdt-hover))] data-[state=open]:bg-[hsl(var(--mdt-hover))]"
          data-testid="button-note-visibility"
        >
          <Icon className="h-3 w-3 text-muted-foreground" />
          {NOTE_VISIBILITY_LABELS[value]}
          <ChevronDown className="h-3 w-3 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs text-muted-foreground font-normal flex items-center gap-1.5">
          <Eye className="h-3 w-3" />Who can see this note
        </DropdownMenuLabel>
        {NOTE_VISIBILITIES.map((v) => {
          const ItemIcon = VISIBILITY_ICONS[v];
          return (
            <DropdownMenuItem key={v} onClick={() => onChange(v)} className="items-start gap-2 py-1.5" data-testid={`visibility-${v}`}>
              <ItemIcon className="h-3.5 w-3.5 mt-0.5 text-muted-foreground" />
              <span className="flex-1">
                <span className="block text-sm">{NOTE_VISIBILITY_LABELS[v]}</span>
                <span className="block text-xs text-muted-foreground">{NOTE_VISIBILITY_HINTS[v]}</span>
              </span>
              {v === value && <Check className="h-3.5 w-3.5 mt-0.5 text-primary" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
