import { useEffect, useState } from 'react';

/** The time, updated every minute while a page stays open, and at once when a phone wakes up. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const id = setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return now;
}

/** How many bulletins have expired by now. It changes while a page stays open, so ratings can follow it. */
export function useExpiredCount(bulletins: { endDate: string | null }[]): number {
  const now = useNow();
  return bulletins.filter((b) => b.endDate && Date.parse(b.endDate) < now).length;
}
