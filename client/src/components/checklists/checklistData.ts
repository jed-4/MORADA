/**
 * Reading and saving project checklists.
 *
 * Every change shows at once and saves behind. Saves that touch the same row
 * go one after another (a row typed under one that's still saving waits for
 * it); unrelated ones run together. Lists are refetched only when the last
 * save has landed, so a refetch can't undo a newer tick.
 */
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { toast } from "@/hooks/use-toast";
import type { ChecklistInstance, ChecklistInstanceGroup, ChecklistInstanceItem } from "@shared/schema";
import { isItemDone, isPastDue, itemProgress, statusFromProgress } from "@shared/checklists";
import { dayKey } from "@shared/auDate";
import { insertRow, type NewItem } from "./insertRow";

export { insertRow, type NewItem };

export type ChecklistRow = Omit<ChecklistInstanceGroup, "signatureData"> & {
  completedCount: number;
  totalCount: number;
  hasSignature: boolean;
  overdueCount: number;
  failedCount: number;
  itemAssigneeIds: string[];
};
export type GroupRow = ChecklistInstance & { groups: ChecklistRow[] };
export type ItemRow = ChecklistInstanceItem;
export type ItemPatch = Partial<Omit<ItemRow, "dueDate">> & { dueDate?: string | null };

const ROOT = "/api/checklist-instances";
const itemsKey = (instanceId: string) => [ROOT, instanceId, "items"];

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

export const useProjectChecklists = (projectId: string | undefined) => useQuery<GroupRow[]>({
  queryKey: [ROOT, { projectId, include: "groups" }],
  queryFn: () => getJson(`${ROOT}?projectId=${projectId}&include=groups&today=${dayKey(new Date())}`),
  enabled: !!projectId,
});

export const useGroupItems = (instanceId: string | undefined, enabled = true) => useQuery<ItemRow[]>({
  queryKey: itemsKey(instanceId ?? ""),
  queryFn: () => getJson(`${ROOT}/${instanceId}/items`),
  enabled: !!instanceId && enabled,
});

/** The items as saved, once anything still on its way has landed. */
export async function fetchGroupItems(instanceId: string) {
  await saved();
  return getJson<ItemRow[]>(`${ROOT}/${instanceId}/items`);
}

// ── Saving ──────────────────────────────────────────────────────────────────
const tails = new Map<string, Promise<unknown>>();
let saving = 0;
const toRefresh = new Set<() => unknown>();

/** Resolves when every save so far has landed. */
export const saved = () => Promise.allSettled(Array.from(tails.values()));

export function refreshChecklists() {
  return queryClient.invalidateQueries({
    predicate: ({ queryKey: [root] }) => root === ROOT || root === "/api/checklist-instance-groups" || root === "/api/checklist-items",
  });
}

/** Runs after every earlier save that shares one of `keys`. */
export function save<T>(keys: (string | null | undefined)[], run: () => Promise<T>, failed: string, refresh: () => unknown = refreshChecklists): Promise<T | undefined> {
  const mine = keys.filter((k): k is string => !!k);
  const before = mine.map((k) => tails.get(k));
  saving += 1;
  toRefresh.add(refresh);
  const done = Promise.allSettled(before)
    .then(run)
    .catch((e): undefined => {
      console.error(failed, e);
      toast({ title: failed, description: "It's been put back. Please try again.", variant: "destructive" });
      return undefined;
    })
    .finally(() => {
      for (const k of mine) if (tails.get(k) === done) tails.delete(k);
      saving -= 1;
      if (saving > 0) return;
      const due = Array.from(toRefresh);
      toRefresh.clear();
      due.forEach((r) => void r());
    });
  for (const k of mine) tails.set(k, done);
  return done;
}

export const orderKey = (groupId: string | null) => `order:${groupId}`;

// Only lists that carry their checklists: widgets cache groups without them.
const patchLists = (change: (rows: GroupRow[]) => GroupRow[]) => {
  const lists = { predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey[0] === ROOT && (queryKey[1] as { include?: string } | undefined)?.include === "groups" };
  void queryClient.cancelQueries(lists);
  queryClient.setQueriesData<GroupRow[]>(lists, (old) => (Array.isArray(old) ? change(old) : old));
};

const patchChecklist = (id: string, change: (c: ChecklistRow) => ChecklistRow) => patchLists((rows) => rows.map((g) =>
  (g.groups?.some((c) => c.id === id) ? { ...g, groups: g.groups.map((c) => (c.id === id ? change(c) : c)) } : g)));

/** Changes one checklist's items on screen, and its counts and status with them. */
function patchItems(instanceId: string, groupId: string | null, change: (items: ItemRow[]) => ItemRow[]) {
  void queryClient.cancelQueries({ queryKey: itemsKey(instanceId) });
  const before = queryClient.getQueryData<ItemRow[]>(itemsKey(instanceId));
  if (!before || !groupId) return;
  const after = change(before);
  queryClient.setQueryData(itemsKey(instanceId), after);
  const was = itemProgress(before.filter((i) => i.groupId === groupId));
  const items = after.filter((i) => i.groupId === groupId);
  const now = itemProgress(items);
  patchChecklist(groupId, (c) => {
    const moved = was.done !== now.done || was.total !== now.total;
    return {
      ...c,
      completedCount: now.done,
      totalCount: now.total,
      ...(moved ? { status: statusFromProgress(now.done, now.total) ?? c.status, statusManual: false } : {}),
      overdueCount: items.filter((i) => isPastDue(i.dueDate, isItemDone(i))).length,
      failedCount: items.filter((i) => i.qaResult === "fail" && i.status !== "na").length,
      itemAssigneeIds: Array.from(new Set(items.flatMap((i) => (i.assigneeId ? [i.assigneeId] : [])))),
    };
  });
}

export interface Placed { id: string; parentItemId: string | null }

export const checklistActions = {
  updateItem(item: ItemRow, patch: ItemPatch) {
    patchItems(item.instanceId, item.groupId, (items) => items.map((i) => (i.id === item.id
      ? { ...i, ...patch, dueDate: patch.dueDate === undefined ? i.dueDate : patch.dueDate ? new Date(patch.dueDate) : null } : i)));
    return save([item.id], () => apiRequest(`/api/checklist-instance-items/${item.id}`, "PATCH", patch), "Couldn't save that item");
  },

  addItem(checklist: Pick<ChecklistRow, "id" | "instanceId" | "name">, n: NewItem) {
    patchItems(checklist.instanceId, checklist.id, (items) => insertRow(items, checklist.id, n, {
      instanceId: checklist.instanceId, groupName: checklist.name, status: "pending", selectedResponses: [], attachmentIds: [],
    } as Partial<ItemRow>));
    return save([n.id, n.afterItemId, n.parentItemId, checklist.id, orderKey(checklist.id)], () => apiRequest(`${ROOT}/${checklist.instanceId}/items`, "POST", {
      ...n, groupId: checklist.id, responseType: "checkbox",
    }), "Couldn't add that item");
  },

  deleteItem(item: ItemRow) {
    patchItems(item.instanceId, item.groupId, (items) => items.filter((i) => i.id !== item.id && i.parentItemId !== item.id));
    return save([item.id, orderKey(item.groupId)], () => apiRequest(`/api/checklist-instance-items/${item.id}`, "DELETE"), "Couldn't delete that item");
  },

  placeItems(checklist: Pick<ChecklistRow, "id" | "instanceId">, placed: Placed[]) {
    const at = new Map(placed.map((p, i) => [p.id, { ...p, i }]));
    patchItems(checklist.instanceId, checklist.id, (items) => items.map((i) => {
      const p = at.get(i.id);
      return p ? { ...i, order: p.i, parentItemId: p.parentItemId } : i;
    }));
    return save([orderKey(checklist.id), ...placed.map((p) => p.id)], () => apiRequest(`/api/checklist-instance-groups/${checklist.id}/items/reorder`, "POST", { items: placed }), "Couldn't move that item");
  },

  updateChecklist(id: string, patch: Record<string, unknown>) {
    patchChecklist(id, (c) => ({ ...c, ...patch, ...(patch.status ? { statusManual: true } : {}) }) as ChecklistRow);
    return save([id], () => apiRequest(`/api/checklist-instance-groups/${id}`, "PATCH", patch), "Couldn't save that checklist");
  },

  addChecklist(instanceId: string, name: string): Promise<ChecklistRow | undefined> {
    return save([orderKey(instanceId)], () => apiRequest(`${ROOT}/${instanceId}/groups`, "POST", { name }), "Couldn't add that checklist");
  },

  duplicateChecklist(c: ChecklistRow): Promise<ChecklistRow | undefined> {
    return save([c.id, orderKey(c.id), orderKey(c.instanceId)], () => apiRequest(`/api/checklist-instance-groups/${c.id}/duplicate`, "POST"), "Couldn't duplicate that checklist");
  },

  deleteChecklist(c: ChecklistRow) {
    patchLists((rows) => rows.map((g) => (g.id === c.instanceId ? { ...g, groups: g.groups.filter((x) => x.id !== c.id) } : g)));
    return save([c.id, orderKey(c.instanceId)], () => apiRequest(`/api/checklist-instance-groups/${c.id}`, "DELETE"), "Couldn't delete that checklist");
  },

  placeChecklists(instanceId: string, orderedGroupIds: string[]) {
    const at = new Map(orderedGroupIds.map((id, i) => [id, i]));
    patchLists((rows) => rows.map((g) => (g.id === instanceId ? { ...g, groups: g.groups.map((c) => ({ ...c, order: at.get(c.id) ?? c.order })) } : g)));
    return save([orderKey(instanceId)], () => apiRequest(`${ROOT}/${instanceId}/groups/reorder`, "POST", { orderedGroupIds }), "Couldn't move that checklist");
  },

  updateGroup(id: string, patch: Partial<ChecklistInstance>) {
    patchLists((rows) => rows.map((g) => (g.id === id ? { ...g, ...patch } : g)));
    return save([id], () => apiRequest(`${ROOT}/${id}`, "PATCH", patch), "Couldn't save that group");
  },

  deleteGroup(id: string) {
    patchLists((rows) => rows.filter((g) => g.id !== id));
    return save([id, orderKey(id)], () => apiRequest(`${ROOT}/${id}`, "DELETE"), "Couldn't delete that group");
  },
};

