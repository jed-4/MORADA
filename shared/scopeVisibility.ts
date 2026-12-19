// Which scope item types a role may see.
//
// One rule for the screen and the server. Each company sets, per item type
// (Proposal, Checklist, ...), which roles may see it in
// scope_item_type_definitions.visibleToRoles. An empty list = everyone.
// Admin-like roles see every type.
//
// Pure functions only, so the rule can be tested without a database.

import type { ScopeItemTypeDefinition } from "./schema";

type TypeDef = Pick<ScopeItemTypeDefinition, "name" | "visibleToRoles">;

/** Purchase order items. Built in: companies set up before it existed have no definition for it. */
export const PO_ITEM_TYPE = "po";

const hasPODef = (defs: TypeDef[]) => defs.some((d) => d.name.toLowerCase() === PO_ITEM_TYPE);

/** Same name test the Scope page has always used. */
export function isScopeAdminRoleName(roleName: string | null | undefined): boolean {
  const n = (roleName ?? "").toLowerCase();
  return n.includes("admin") || n.includes("owner") || n.includes("general manager");
}

/** Type definitions this role may see. No roles on a definition = everyone. */
export function visibleTypeDefsFor<T extends TypeDef>(defs: T[], roleId: string | null): T[] {
  return defs.filter((def) => {
    const roles = (def.visibleToRoles as string[] | null) ?? [];
    if (roles.length === 0) return true;
    return roleId != null && roles.includes(roleId);
  });
}

/**
 * Only active once the company has type definitions; then a type the role
 * can't see is hidden unless admin. PO is open to everyone until the company
 * adds its own PO type and picks the roles for it.
 */
export function isItemVisibleToRole(
  item: { itemType?: string | null },
  allDefs: TypeDef[],
  visibleDefs: TypeDef[],
  isAdmin: boolean,
): boolean {
  if (allDefs.length === 0) return true;
  const type = (item.itemType || "scope").toLowerCase();
  if (type === PO_ITEM_TYPE && !hasPODef(allDefs)) return true;
  const def = visibleDefs.find((d) => d.name.toLowerCase() === type);
  return !!def || isAdmin;
}

/** The items this role may see, in the same order. */
export function filterScopeItemsForRole<I extends { itemType?: string | null }>(
  items: I[],
  defs: TypeDef[],
  roleId: string | null,
  roleName: string | null | undefined,
): I[] {
  const isAdmin = isScopeAdminRoleName(roleName);
  if (isAdmin || defs.length === 0) return items;
  const visible = visibleTypeDefsFor(defs, roleId);
  return items.filter((i) => isItemVisibleToRole(i, defs, visible, false));
}
