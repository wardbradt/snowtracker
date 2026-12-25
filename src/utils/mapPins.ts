import type { ResortLeaderboardItem } from '../../shared/types.ts';

export type MapMetric = 'report24h' | 'report7d' | 'snow24h' | 'snow5d' | 'snow10d' | 'snow15d' | 'snotelDepth';

export function pinAmount(item: ResortLeaderboardItem, metric: MapMetric): number | null {
  switch (metric) {
    case 'report24h': return item.timeline.report?.totals[1] ?? null;
    case 'report7d': return item.timeline.report?.totals[7] ?? null;
    case 'snow24h': return item.snow24hIn;
    case 'snow5d': return item.snow5dIn;
    case 'snow10d': return item.snow10dIn;
    case 'snow15d': return item.snow15dIn;
    case 'snotelDepth': return item.snotelDepthIn;
  }
}

/** The order in which pins are drawn. Later ones cover earlier ones, so the most snow comes last. */
export const inDrawingOrder = (items: ResortLeaderboardItem[], metric: MapMetric) =>
  [...items].sort((a, b) => (pinAmount(a, metric) ?? -1) - (pinAmount(b, metric) ?? -1));

/** The area that a region button shows, as west, south, east and north. Alaska is not part of a region. */
export const MAP_REGIONS: { label: string; bounds: [number, number, number, number] }[] = [
  { label: 'US West', bounds: [-122.2, 36.3, -105, 49.2] },
  { label: 'NE', bounds: [-74.5, 42, -70, 45.3] },
  { label: 'Canada', bounds: [-123.3, 49.8, -115.4, 51.4] },
  { label: 'Europe', bounds: [1.3, 42.3, 12.7, 47.7] },
  { label: 'Japan', bounds: [137.5, 36.4, 143, 43.6] },
];
