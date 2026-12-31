/** Data, shapes and tree helpers for the Knowledge Base screens. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useSocket } from "@/lib/socket";
import { useToast } from "@/hooks/use-toast";
import { useViewPreferences } from "@/hooks/useViewPreferences";
import { KNOWLEDGE_ACTIONS, type KnowledgeAction, type RoleGroups } from "@shared/knowledgeBase";

export const KB_PATH = "/business/knowledge";
export const TREE_URL = "/api/knowledge/tree";
export const PAGES_URL = "/api/knowledge/pages";
export const pageHref = (id: string) => `${KB_PATH}/${id}`;

export interface TreePage {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  updatedAt: string;
  updatedByName: string | null;
  /** Some of the team can't see it (its own limit, or one above it). */
  restricted: boolean;
  /** "All staff", "Office only"… — what the limit comes to. */
  audienceLabel: string;
  /** Only for people who manage visibility. */
  ownAudience?: "site_office" | "office" | "custom" | null;
  viewRoleIds?: string[] | null;
  effectiveRoleIds?: string[] | null;
}

export interface FullPage extends TreePage {
  coverUrl: string | null;
  contentHtml: string;
  version: number;
}

export interface RoleInfo { id: string; name: string; pages?: number }
export type Can = Record<KnowledgeAction, boolean>;

export interface Tree {
  companyId: string;
  pages: TreePage[];
  can: Can;
  isAdmin: boolean;
  asRole: { id: string; name: string; hidden: Array<{ title: string; count: number }> } | null;
  roles?: RoleInfo[];
  groups?: RoleGroups;
}

const NOTHING = Object.fromEntries(KNOWLEDGE_ACTIONS.map((a) => [a, false])) as Can;

// ── View as a role ──────────────────────────────────────────────────────────
// Kept for the tab, outside React, so ⌘K shows the same preview as the page.

const VIEW_AS_KEY = "knowledge_view_as";
const listeners = new Set<() => void>();
const readViewAs = () => { try { return sessionStorage.getItem(VIEW_AS_KEY); } catch { return null; } };

export function setViewAs(roleId: string | null) {
  try { roleId ? sessionStorage.setItem(VIEW_AS_KEY, roleId) : sessionStorage.removeItem(VIEW_AS_KEY); } catch { /* preview only */ }
  listeners.forEach((l) => l());
}
export function useViewAs(): string | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, readViewAs, () => null);
}
/** Adds the previewed role to a read. */
export const asRole = (url: string, roleId: string | null) =>
  roleId ? `${url}${url.includes("?") ? "&" : "?"}asRole=${encodeURIComponent(roleId)}` : url;

// ── Reading ─────────────────────────────────────────────────────────────────

const isKnowledge = (q: { queryKey: readonly unknown[] }) => String(q.queryKey[0]).startsWith("/api/knowledge/");
export const refreshKnowledge = () => queryClient.invalidateQueries({ predicate: isKnowledge });
export const refreshTree = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(TREE_URL) });

export function useKnowledgeTree(enabled = true) {
  const viewAs = useViewAs();
  const query = useQuery<Tree>({ queryKey: [asRole(TREE_URL, viewAs)], refetchOnMount: "always", retry: false, enabled });
  // A role that was removed, or a sign-in that is no longer an admin.
  useEffect(() => { if (viewAs && (query.error as any)?.status === 403) setViewAs(null); }, [viewAs, query.error]);
  const tree = query.data;
  // Previewing shows what a role gets; it is never a way to act as them.
  const can = !tree || tree.asRole ? NOTHING : tree.can;
  return { ...query, tree, pages: tree?.pages ?? [], can };
}

/** Everyone's changes to the list, as they happen. */
export function useLiveTree() {
  const { socket } = useSocket();
  useEffect(() => {
    if (!socket) return;
    socket.on("knowledge:tree", refreshTree);
    socket.on("connect", refreshTree);
    return () => { socket.off("knowledge:tree", refreshTree); socket.off("connect", refreshTree); };
  }, [socket]);
}

// ── Tree helpers ────────────────────────────────────────────────────────────

/** In the order the server sent them. */
export const childrenOf = (pages: TreePage[], parentId: string | null) => pages.filter((p) => p.parentId === parentId);

/** Section first, the page itself last. */
export function trail(pages: TreePage[], id: string | null): TreePage[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const out: TreePage[] = [];
  let cur = id ? byId.get(id) : undefined;
  while (cur && !out.includes(cur)) {
    out.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

/** Every page inside `id`, at any depth, not counting itself. */
export function insideOf(pages: TreePage[], id: string): TreePage[] {
  return childrenOf(pages, id).flatMap((p) => [p, ...insideOf(pages, p.id)]);
}

/** The list with `id` moved: under `parentId`, at `index` among the others there (none = last). */
export function moved(pages: TreePage[], id: string, parentId: string | null, index?: number): TreePage[] {
  const page = pages.find((p) => p.id === id);
  if (!page) return pages;
  const rest = pages.filter((p) => p.id !== id);
  const before = index === undefined ? undefined : childrenOf(rest, parentId)[index];
  const at = before ? rest.indexOf(before) : rest.length;
  return [...rest.slice(0, at), { ...page, parentId }, ...rest.slice(at)];
}

export const auDate = (d: string | Date) =>
  new Date(d).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
export const updatedLine = (p: { updatedAt: string; updatedByName: string | null }, joiner = " by ") =>
  `Updated ${auDate(p.updatedAt)}${p.updatedByName ? `${joiner}${p.updatedByName}` : ""}`;
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ── Changing ────────────────────────────────────────────────────────────────

export const errorText = (e: any): string => e?.payload?.error ?? e?.message ?? "Try again.";

export function usePageActions() {
  const { toast } = useToast();
  const fail = (title: string) => (e: any) => toast({ title, description: errorText(e), variant: "destructive" });

  const move = useMutation({
    mutationFn: ({ id, parentId, index }: { id: string; parentId: string | null; index?: number }) =>
      apiRequest(`${PAGES_URL}/${id}/move`, "POST", { parentId, index }),
    // Shown straight away, put back if the server says no.
    onMutate: async ({ id, parentId, index }) => {
      await queryClient.cancelQueries({ queryKey: [TREE_URL] });
      const before = queryClient.getQueryData<Tree>([TREE_URL]);
      queryClient.setQueryData<Tree>([TREE_URL], (t) => t && { ...t, pages: moved(t.pages, id, parentId, index) });
      return { before };
    },
    onError: (e, _to, ctx) => {
      if (ctx?.before) queryClient.setQueryData([TREE_URL], ctx.before);
      fail("Couldn't move the page")(e);
    },
    onSettled: refreshKnowledge,
  });

  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => apiRequest(`${PAGES_URL}/${id}`, "PATCH", { title }),
    onSuccess: refreshKnowledge,
    onError: fail("Couldn't rename the page"),
  });

  const duplicate = useMutation({
    mutationFn: (id: string) => apiRequest(`${PAGES_URL}/${id}/duplicate`, "POST") as Promise<{ id: string }>,
    onSuccess: async () => { await refreshTree(); toast({ title: "Page copied" }); },
    onError: fail("Couldn't copy the page"),
  });

  const restore = useMutation({
    mutationFn: (id: string) => apiRequest(`${PAGES_URL}/${id}/restore`, "POST"),
    onSuccess: refreshKnowledge,
    onError: fail("Couldn't bring the page back"),
  });

  const copyLink = useCallback((id: string) => {
    navigator.clipboard.writeText(`${window.location.origin}${pageHref(id)}`).then(
      () => toast({ title: "Link copied" }),
      () => toast({ title: "Couldn't copy the link", variant: "destructive" }),
    );
  }, [toast]);

  return { move, rename, duplicate, restore, copyLink, fail };
}

/** Which pages are folded up, remembered for each person on every device. */
export function useClosedPages() {
  const [closed, setClosed] = useState<string[]>([]);
  const current = useMemo(() => ({ closed }), [closed]);
  useViewPreferences({
    viewKey: "knowledge-tree",
    current,
    apply: (saved) => { if (Array.isArray(saved?.closed)) setClosed(saved.closed); },
  });
  const toggle = useCallback((id: string) => setClosed((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])), []);
  const reveal = useCallback((ids: string[]) => setClosed((c) => (c.some((x) => ids.includes(x)) ? c.filter((x) => !ids.includes(x)) : c)), []);
  return { closed, toggle, reveal };
}

export interface UploadedFile { url: string; name: string; contentType: string; size: number }

/** Files on a page: only people who can see the page can open them. */
export async function uploadKnowledgeFile(file: File): Promise<UploadedFile> {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch("/api/knowledge/files", { method: "POST", credentials: "include", body });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(res.status === 413 ? "That file is too big (50 MB at most)." : data?.error ?? "Upload failed");
  return data;
}

export const fileSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
