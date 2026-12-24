/** Reading and saving checklist templates, on the same save layer as project checklists. */
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { ChecklistTemplateGroup, ChecklistTemplateItem } from "@shared/schema";
import { compareNumberedNames } from "@shared/utils";
import { getJson, insertRow, orderKey, save, type NewItem, type Placed } from "./checklistData";

const TEMPLATES = "/api/checklist-templates";
const listsKey = (templateId: string) => [TEMPLATES, templateId, "groups"];
const itemsKey = (templateId: string) => ["/api/checklist-template-items", templateId];

/** Authored order, then the number at the front: old templates carry order 0 on every checklist. */
const inOrder = (rows: ChecklistTemplateGroup[]) => [...rows].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || compareNumberedNames(a.name, b.name));

export const useTemplateLists = (templateId: string) => useQuery<ChecklistTemplateGroup[]>({
  queryKey: listsKey(templateId),
  queryFn: async () => inOrder(await getJson(`${TEMPLATES}/${templateId}/groups`)),
  enabled: !!templateId,
});

export const useTemplateItems = (templateId: string, lists: ChecklistTemplateGroup[] | undefined) => useQuery<ChecklistTemplateItem[]>({
  queryKey: itemsKey(templateId),
  queryFn: async () => (await Promise.all((lists ?? []).map((l) => getJson<ChecklistTemplateItem[]>(`/api/checklist-template-groups/${l.id}/items`)))).flat(),
  enabled: !!lists,
});

export function templateActions(templateId: string) {
  // Lists first: which items to read depends on them.
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: listsKey(templateId) });
    await queryClient.invalidateQueries({ queryKey: itemsKey(templateId) });
  };
  const patchLists = (change: (rows: ChecklistTemplateGroup[]) => ChecklistTemplateGroup[]) => {
    void queryClient.cancelQueries({ queryKey: listsKey(templateId) });
    queryClient.setQueryData<ChecklistTemplateGroup[]>(listsKey(templateId), (old) => old && inOrder(change(old)));
  };
  const patchItems = (change: (rows: ChecklistTemplateItem[]) => ChecklistTemplateItem[]) => {
    void queryClient.cancelQueries({ queryKey: itemsKey(templateId) });
    queryClient.setQueryData<ChecklistTemplateItem[]>(itemsKey(templateId), (old) => old && change(old));
  };
  return {
    refresh,
    addList: (name: string): Promise<ChecklistTemplateGroup | undefined> =>
      save([orderKey(templateId)], () => apiRequest("/api/checklist-template-groups", "POST", { templateId, name }), "Couldn't add that checklist", refresh),
    renameList(id: string, name: string) {
      patchLists((rows) => rows.map((l) => (l.id === id ? { ...l, name } : l)));
      return save([id], () => apiRequest(`/api/checklist-template-groups/${id}`, "PATCH", { name }), "Couldn't rename that checklist", refresh);
    },
    deleteList(id: string) {
      patchLists((rows) => rows.filter((l) => l.id !== id));
      return save([id, orderKey(id), orderKey(templateId)], () => apiRequest(`/api/checklist-template-groups/${id}`, "DELETE"), "Couldn't delete that checklist", refresh);
    },
    placeLists(orderedGroupIds: string[]) {
      patchLists((rows) => rows.map((l) => ({ ...l, order: orderedGroupIds.indexOf(l.id) })));
      return save([orderKey(templateId)], () => apiRequest(`${TEMPLATES}/${templateId}/groups/reorder`, "POST", { orderedGroupIds }), "Couldn't move that checklist", refresh);
    },
    addItem(groupId: string, n: NewItem) {
      patchItems((rows) => insertRow(rows, groupId, n, {}));
      return save([n.id, n.afterItemId, n.parentItemId, groupId, orderKey(groupId)], () => apiRequest("/api/checklist-template-items", "POST", { ...n, groupId, responseType: "checkbox" }), "Couldn't add that item", refresh);
    },
    renameItem(id: string, description: string) {
      patchItems((rows) => rows.map((i) => (i.id === id ? { ...i, description } : i)));
      return save([id], () => apiRequest(`/api/checklist-template-items/${id}`, "PATCH", { description }), "Couldn't save that item", refresh);
    },
    deleteItem(item: ChecklistTemplateItem) {
      patchItems((rows) => rows.filter((i) => i.id !== item.id && i.parentItemId !== item.id));
      return save([item.id, orderKey(item.groupId)], () => apiRequest(`/api/checklist-template-items/${item.id}`, "DELETE"), "Couldn't delete that item", refresh);
    },
    placeItems(groupId: string, placed: Placed[]) {
      const at = new Map(placed.map((p, i) => [p.id, { ...p, i }]));
      patchItems((rows) => rows.map((r) => { const p = at.get(r.id); return p ? { ...r, order: p.i, parentItemId: p.parentItemId } : r; }));
      return save([orderKey(groupId), ...placed.map((p) => p.id)], () => apiRequest(`/api/checklist-template-groups/${groupId}/items/reorder`, "POST", { items: placed }), "Couldn't move that item", refresh);
    },
  };
}
