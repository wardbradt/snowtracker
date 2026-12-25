import { useEffect, useState } from 'react';
import { describeAge, formatClock } from '../utils/weather.ts';

/** Shows when data was fetched from its sources, and stands out once it is old. */
export function DataAge({
  at,
  staleAfterMinutes = 120,
  className = '',
}: {
  at: string | null | undefined;
  staleAfterMinutes?: number;
  className?: string;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!at) return null;
  const minutes = (now - Date.parse(at)) / 60_000;
  const stale = minutes > staleAfterMinutes;
  return (
    <span className={`${className} ${stale ? 'text-amber-300 font-semibold' : ''}`}>
      Updated {formatClock(at)}
      {stale && ` · ${describeAge(minutes)} old`}
    </span>
  );
}
