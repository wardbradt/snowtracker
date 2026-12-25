import { useEffect, useState } from 'react';
import { caltransRoadStatus, MAX_ROAD_STATUS_AGE_MS, readCaltransFeed } from '../../shared/roadStatus.ts';
import type { ResortDetailResponse, RoadAccessStatus } from '../../shared/types.ts';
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

const isOld = (madeAt: string | null) => !madeAt || Date.now() - Date.parse(madeAt) > MAX_ROAD_STATUS_AGE_MS;

/** Reads the chain controls in the browser. Null when it is not needed, or when this gives no reading either. */
export async function readMissingRoadStatus(page: ResortDetailResponse, signal: AbortSignal): Promise<RoadAccessStatus | null> {
  const road = page.roadAccess;
  if (!road?.isLive || !isOld(road.observedAt)) return null;
  const forecast = isOld(page.generatedAt) ? null : road.forecast;
  const own = await caltransRoadStatus(page.resort.id, forecast, (district) => readCaltransFeed(district, { signal }));
  return own?.observedAt ? own : null;
}

/**
 * The status that came with the page. Caltrans refuses many cloud servers but is open to browsers, so when
 * the server had no reading and the card is `visible`, this device reads the feed.
 */
export function useRoadStatus(page: ResortDetailResponse | null, visible: boolean, now: number, savedAt: string | null) {
  const [own, setOwn] = useState<{ resortId: string; road: RoadAccessStatus } | null>(null);
  const [isReading, setIsReading] = useState(false);

  useEffect(() => {
    if (!page || !visible) return;
    let isCurrent = true;
    const request = new AbortController();
    const limit = setTimeout(() => request.abort(), 30_000);
    setIsReading(Boolean(page.roadAccess?.isLive && isOld(page.roadAccess.observedAt)));
    readMissingRoadStatus(page, request.signal).then((road) => {
      if (!isCurrent) return;
      if (road) setOwn({ resortId: page.resort.id, road });
      setIsReading(false);
    });
    return () => {
      isCurrent = false;
      clearTimeout(limit);
      request.abort();
    };
  }, [page, visible]);

  const served = page?.roadAccess ?? null;
  const hasOwn = served?.isLive && isOld(served.observedAt) && own?.resortId === page?.resort.id;
  const road = hasOwn ? own!.road : served;
  return { roadAccess: road && currentRoadStatus(road, now, savedAt), isReadingRoads: isReading };
}
