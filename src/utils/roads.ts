import { MAX_ROAD_STATUS_AGE_MS } from '../../shared/roadStatus.ts';
import type { RoadAccessStatus } from '../../shared/types.ts';
import { formatClock } from './weather.ts';

/**
 * Road status as it can be shown now. The server never sends old readings, but a saved page keeps them.
 * `savedAt` is when a saved page was made, for estimates, which have no reading time.
 */
export function currentRoadStatus(road: RoadAccessStatus, now: number, savedAt: string | null): RoadAccessStatus {
  const madeAt = road.isLive ? road.observedAt : savedAt;
  if (!madeAt || now - Date.parse(madeAt) <= MAX_ROAD_STATUS_AGE_MS) return road;
  return {
    ...road,
    overallStatus: road.isLive ? 'Status unknown' : 'Risk unknown',
    severity: 'unknown',
    summary: `${road.isLive ? 'This status was read' : 'This estimate was made'} ${formatClock(madeAt)}, which is too long ago to rely on. Check the links below before you drive.`,
    forecast: null,
    checkpoints: road.checkpoints.map((c) =>
      c.severity === 'unknown' ? c : { ...c, status: 'Unknown', severity: 'unknown', description: `It was ${c.status} then.` }
    ),
  };
}
