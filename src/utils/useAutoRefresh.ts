import { useEffect, useRef } from 'react';

const MINUTE = 60 * 1000;
export const REFRESH_AFTER_MS = 30 * MINUTE;
const RETRY_AFTER_MS = 5 * MINUTE;

/** `saved`: the page shows a saved copy, because the last request did not get through. */
export function shouldRefresh(updatedAt: string | null, lastTryAt: number, now: number, online: boolean, saved = false): boolean {
  if (!updatedAt || !online) return false;
  return (saved || now - Date.parse(updatedAt) >= REFRESH_AFTER_MS) && now - lastTryAt >= RETRY_AFTER_MS;
}

/** Reloads data that grew old while the page stayed open, for example when a phone wakes up or has a signal again. */
export function useAutoRefresh(updatedAt: string | null, reload: () => void, { saved = false, whileHidden = false } = {}) {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const lastTryRef = useRef(Date.now());

  useEffect(() => {
    const check = () => {
      if (document.hidden && !whileHidden) return;
      if (!shouldRefresh(updatedAt, lastTryRef.current, Date.now(), navigator.onLine, saved)) return;
      lastTryRef.current = Date.now();
      reloadRef.current();
    };
    const reconnected = () => {
      lastTryRef.current = 0;
      check();
    };
    check();
    const id = setInterval(check, MINUTE);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', reconnected);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', reconnected);
    };
  }, [updatedAt, saved, whileHidden]);
}
