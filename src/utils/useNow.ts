import { useEffect, useState } from 'react';

/** The time, updated every minute while a page stays open. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** How many bulletins have expired by now. It changes while a page stays open, so ratings can follow it. */
export function useExpiredCount(bulletins: { endDate: string | null }[]): number {
  const now = useNow();
  return bulletins.filter((b) => b.endDate && Date.parse(b.endDate) < now).length;
}
