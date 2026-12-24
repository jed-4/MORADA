/**
 * Where phone sign-in may send its result.
 *
 * The Google callback adds a live session id to this address, so it must only
 * ever reach the Morada app. A web address here would hand the session to
 * whoever wrote the link.
 */

/** `scheme` in expo-mobile/app.config.js. Every build so far has used it. */
const APP_SCHEME = 'buildpro:';
/** Expo Go, for running the app in development. */
const EXPO_DEV_SCHEME = 'exp:';

const DEFAULT_MOBILE_REDIRECT = 'buildpro://auth';

export function isAllowedMobileRedirect(
  uri: unknown,
  isProduction = process.env.NODE_ENV === 'production',
): uri is string {
  if (typeof uri !== 'string') return false;
  let scheme: string;
  try {
    scheme = new URL(uri).protocol;
  } catch {
    return false;
  }
  return scheme === APP_SCHEME || (!isProduction && scheme === EXPO_DEV_SCHEME);
}

/**
 * The app's address with `params` added. Checks the stored address again: a
 * session from before the check existed could hold anything.
 */
export function mobileRedirectWith(stored: unknown, params: string): string {
  const uri = isAllowedMobileRedirect(stored) ? stored : DEFAULT_MOBILE_REDIRECT;
  return `${uri}${uri.includes('?') ? '&' : '?'}${params}`;
}
