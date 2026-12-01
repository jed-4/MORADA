// Navigation side of the buildpro:// deep links. The URL → screen mapping
// (and the list of links) is in deepLinkRouting.ts.
import { navigateMain, navigationRef } from './navigationRef';
import { tabNavigationParams } from './notificationRouting';
import { resolveDeepLink } from './deepLinkRouting';

/**
 * Navigate for a buildpro:// URL. Returns true when it was one of ours.
 * Resolved now, opened once unlocked: the camera link is stamped with the
 * moment it was tapped, so one left behind the lock goes stale.
 */
export function navigateFromDeepLink(url: string | null | undefined): boolean {
  const target = resolveDeepLink(url);
  if (!target || !navigationRef.isReady()) return false;
  navigateMain({ screen: target.tab, params: tabNavigationParams(target) });
  return true;
}
