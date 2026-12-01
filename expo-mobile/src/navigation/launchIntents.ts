import { Linking } from 'react-native';
import * as Notifications from 'expo-notifications';

/**
 * What the app was launched with: the notification tapped, or the link opened.
 *
 * Both stay readable for as long as the app runs, and the navigators mount
 * again on every sign-in, so signing out and in replayed the launch (or an
 * hours-old notification, "Approve" button included). Each is handed out once
 * per app process, whichever navigator asks first, and a handled response is
 * cleared.
 */
let responseTaken = false;
let urlTaken = false;

/** Forget the last response once it has been handled. */
export function clearHandledResponse() {
  try {
    Notifications.clearLastNotificationResponse();
  } catch {
    // Not on this platform (web, an old binary): the once-only flag covers it.
  }
}

/** The notification that launched the app, the first time it is asked for. */
export async function takeLaunchResponse(): Promise<Notifications.NotificationResponse | null> {
  if (responseTaken) return null;
  responseTaken = true;
  try {
    return Notifications.getLastNotificationResponse();
  } catch {
    return null;
  }
}

/** The link that launched the app, the first time it is asked for. */
export async function takeLaunchUrl(): Promise<string | null> {
  if (urlTaken) return null;
  urlTaken = true;
  try {
    return (await Linking.getInitialURL()) ?? null;
  } catch {
    return null;
  }
}
