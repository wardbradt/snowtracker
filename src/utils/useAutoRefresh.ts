import { useEffect, useRef } from 'react';

const MINUTE = 60 * 1000;
export const REFRESH_AFTER_MS = 30 * MINUTE;
const RETRY_AFTER_MS = 5 * MINUTE;

export function shouldRefresh(updatedAt: string | null, lastTryAt: number, now: number, online: boolean): boolean {
  if (!updatedAt || !online) return false;
  return now - Date.parse(updatedAt) >= REFRESH_AFTER_MS && now - lastTryAt >= RETRY_AFTER_MS;
}

/** Reloads data that grew old while the page stayed open, for example when a phone wakes up. */
export function useAutoRefresh(updatedAt: string | null, reload: () => void, whileHidden = false) {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const lastTryRef = useRef(Date.now());

  useEffect(() => {
    const check = () => {
      if (document.hidden && !whileHidden) return;
      if (!shouldRefresh(updatedAt, lastTryRef.current, Date.now(), navigator.onLine)) return;
      lastTryRef.current = Date.now();
      reloadRef.current();
    };
    check();
    const id = setInterval(check, MINUTE);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [updatedAt, whileHidden]);
}
