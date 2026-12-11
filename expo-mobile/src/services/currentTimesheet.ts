import { readActiveTimesheet } from './activeTimesheet';
import { getQueue } from './offlineQueue';
import { activeFromQueue, type QueuedClockIn } from './queueMerge';

/**
 * What this person is clocked in on now: what the server said (`undefined` =
 * it couldn't be asked, so what this phone remembers), then every clock-in and
 * clock-out still waiting to send.
 */
export async function currentTimesheet<T extends { id: string; clockInTime?: string | null }>(
  userId: string | undefined,
  fromServer: T | null | undefined,
): Promise<T | QueuedClockIn | null> {
  const base = fromServer === undefined ? await readActiveTimesheet<T>(userId) : fromServer;
  return activeFromQueue(await getQueue(), base);
}
