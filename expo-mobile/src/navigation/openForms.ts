import { useEffect } from 'react';
import { useRoute } from '@react-navigation/native';

/**
 * Pages with a form open right now. Opening another page in More normally
 * replaces the last one (moreStack.ts); a page holding something half-typed is
 * kept underneath instead, so a notification or widget tap never throws away
 * a diary entry or logged hours.
 */
const open = new Set<string>();

export const hasOpenForm = (routeKey: string): boolean => open.has(routeKey);

export function useOpenForm(isOpen: boolean) {
  const { key } = useRoute();
  useEffect(() => {
    if (!isOpen) return;
    open.add(key);
    return () => {
      open.delete(key);
    };
  }, [isOpen, key]);
}
