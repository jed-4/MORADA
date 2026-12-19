import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ScopeItemTypeDefinition } from "@shared/schema";
import { isItemVisibleToRole, isScopeAdminRoleName, visibleTypeDefsFor } from "@shared/scopeVisibility";
import { useAuth } from "@/hooks/use-auth";
import { SCOPE_TYPES } from "./types";
import { typeGroupsFor } from "./scopeView";

/** Older templates used these names for the same things. */
const LEGACY: Record<string, string> = { labour: "scope", equipment: "tool", subcontractor: "scope", other: "scope" };
export const normaliseType = (type: string | null | undefined): string => {
  const t = (type || "scope").toLowerCase();
  return LEGACY[t] ?? t;
};

/** Which item types this person may see, and what to call them. One rule for every Scope screen. */
export function useScopeVisibility() {
  const { user } = useAuth();
  const { data: defs = [] } = useQuery<ScopeItemTypeDefinition[]>({
    queryKey: ["/api/scope-item-types"],
    enabled: !!user,
  });
  const roleId = user?.roleId ?? null;
  const isAdmin = isScopeAdminRoleName(user?.roleName);
  return useMemo(() => {
    const visible = isAdmin ? defs : visibleTypeDefsFor(defs, roleId);
    const types = defs.length > 0 ? visible.map((d) => d.name.toLowerCase()) : [...SCOPE_TYPES];
    const label = (type: string | null | undefined) => {
      const t = normaliseType(type);
      const name = defs.find((d) => d.name.toLowerCase() === t)?.name ?? t;
      return name.charAt(0).toUpperCase() + name.slice(1);
    };
    return {
      isAdmin,
      canSee: (item: { itemType?: string | null }) =>
        isItemVisibleToRole({ itemType: normaliseType(item.itemType) }, defs, visible, isAdmin),
      typeLabel: label,
      typeOptions: types.map((t) => ({ value: t, label: label(t) })),
      // An admin also sees items of types the company has since removed.
      typeGroups: typeGroupsFor(isAdmin ? [...types, ...SCOPE_TYPES] : types),
    };
  }, [defs, roleId, isAdmin]);
}
