/**
 * True when the given role is an admin-level role that bypasses per-permission
 * checks. Kept free of imports so pure policy code (and its tests) can use it
 * without loading the database. Re-exported from middleware/auth.
 */
export function isAdminRole(role: { name?: string | null; isBuiltIn?: boolean | null }): boolean {
  const n = (role.name ?? '').toLowerCase();
  return !!(role.isBuiltIn && (
    n.includes('admin') ||
    n.includes('owner') ||
    n.includes('general manage') ||
    n === 'general manager'
  ));
}
