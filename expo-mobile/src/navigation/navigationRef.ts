import { createNavigationContainerRef } from '@react-navigation/native';
import { resolveNotificationTarget, tabNavigationParams } from './notificationRouting';
import { resolveClientNotificationTarget } from '../lib/clientPortal';
import { whenUnlocked } from '../lib/appLock';

export const navigationRef = createNavigationContainerRef<any>();

/**
 * Open something in the builder's tabs, once the app is unlocked.
 *
 * `pop` goes BACK to the tabs when Share into Morada is open over them;
 * without it a second copy of the whole app was stacked on top. It has to be
 * the third argument: inside the params it applies to the tab's stack instead.
 */
export function navigateMain(params: { screen: string; params?: any }) {
  whenUnlocked(() => {
    if (!navigationRef.isReady()) return;
    // The container ref's navigate is heavily overloaded; cast to a loose signature.
    const navigate = navigationRef.navigate as (name: string, params?: any, options?: { pop?: boolean }) => void;
    try {
      navigate('Main', params, { pop: true });
    } catch {
      // Navigation tree may not be fully ready on cold start; safe to ignore.
    }
  });
}

/**
 * Navigate to the relevant screen based on a push notification's data payload.
 * Uses the same resolver as the in-app notification list so a tap lands in the
 * exact same place whether it's opened from a system banner or in-app.
 */
export function navigateFromPush(data: Record<string, any> | undefined | null) {
  if (!navigationRef.isReady() || !data) return;

  const target = resolveNotificationTarget(data);
  navigateMain({ screen: target.tab, params: tabNavigationParams(target) });
}

/**
 * Client mode's version of navigateFromPush: a homeowner's navigator has its
 * own screens (ClientNavigator), so the builder targets above would point at
 * tabs they don't have. Resolved by resolveClientNotificationTarget.
 */
export function navigateClientFromPush(data: Record<string, any> | undefined | null) {
  if (!navigationRef.isReady() || !data) return;
  const target = resolveClientNotificationTarget(data);
  whenUnlocked(() => {
    if (!navigationRef.isReady()) return;
    const navigate = navigationRef.navigate as (name: string, params?: any) => void;
    try {
      // The home tabs are the bottom of the client's stack: go back to them
      // (`pop` here is for that inner stack) rather than stacking a copy.
      navigate('Client', { screen: target.screen, params: target.params, ...(target.screen === 'ClientRoot' ? { pop: true } : {}) });
    } catch {
      // Navigation tree may not be fully ready on cold start; safe to ignore.
    }
  });
}
