/**
 * Make a saved navigation state safe to reopen on. Pure, so it can be tested
 * without the app (restoredState.test.ts).
 *
 * A saved state could trap you. Opening a form from another tab used to make
 * it the ONLY page in the Projects stack, so there was nothing to go back to,
 * and the next launch put you straight back in it (Jed, Dec 1: "I went into a
 * defect and I can't get out"). Three repairs:
 *
 * 1. Every tab's stack starts at its own root.
 * 2. Capture forms aren't reopened: their photos and text are gone, and
 *    DefectCapture would open the camera at launch.
 * 3. "Open this screen" params left on a tab are dropped. After a relaunch
 *    the navigator no longer knows they were used, and would follow them
 *    again instead of the saved screens.
 */

/** First page of each tab's stack. More has no real root (see AppNavigator). */
export const TAB_ROOTS: Record<string, string> = {
  Workspace: 'WorkspaceHome',
  Projects: 'ProjectsList',
  Messages: 'MessagesList',
};

const TRANSIENT = new Set(['DefectCapture', 'ReceiptCapture', 'DeliveryCheckIn']);

type AnyRoute = { name: string; key?: string; params?: any; state?: AnyState };
type AnyState = { index?: number; routes: AnyRoute[] } & Record<string, any>;

function withoutNestedTarget(params: any) {
  if (!params || typeof params !== 'object' || !('screen' in params || 'state' in params)) return params;
  const { screen, params: nested, initial, state, path, pop, merge, ...rest } = params;
  return Object.keys(rest).length ? rest : undefined;
}

function cleanStack(root: string, state: AnyState): AnyState {
  let routes = state.routes.filter((r) => !TRANSIENT.has(r.name));
  if (routes[0]?.name !== root) routes = [{ name: root }, ...routes.filter((r) => r.name !== root)];
  // Keep the same page in front when it survived; else the last one left.
  const open = state.routes[state.index ?? state.routes.length - 1];
  const at = routes.indexOf(open);
  return { ...state, routes, index: at >= 0 ? at : routes.length - 1 };
}

export function cleanRestoredState<T>(state: T): T {
  const walk = (s: AnyState): AnyState => ({
    ...s,
    routes: s.routes.map((r) => {
      const root = TAB_ROOTS[r.name];
      const params = r.state || root ? withoutNestedTarget(r.params) : r.params;
      // A tab still on the single page it was opened with has no saved stack.
      if (!r.state?.routes) return root ? { ...r, params } : r;
      const inner = root ? cleanStack(root, r.state) : r.state;
      return { ...r, params, state: walk(inner) };
    }),
  });
  const s = state as unknown as AnyState;
  return s?.routes ? (walk(s) as unknown as T) : state;
}
