import type { AvalancheZone } from '../../shared/types.ts';
import { cache } from './cache.ts';

interface AvyFeatureCollection {
  features?: {
    id: number | string;
    properties: {
      name: string;
      center: string;
      center_id: string;
      state: string;
      danger: string;
      danger_level: number;
      color: string;
      travel_advice: string;
      link: string;
      center_link: string;
      start_date?: string | null;
      end_date?: string | null;
      off_season?: boolean;
      warning?: { product?: unknown };
    };
    geometry: unknown;
  }[];
}

export async function fetchAvalancheZones(): Promise<AvalancheZone[]> {
  return cache.getOrSet('avy:map-layer', 20 * 60 * 1000, async () => {
    try {
      const res = await fetch(
        'https://api.avalanche.org/v2/public/products/map-layer',
        {
          headers: { 'User-Agent': 'SnowTracker/1.0 (open-source prototype)' },
          signal: AbortSignal.timeout(12000),
        }
      );
      if (!res.ok) return [];
      const data = (await res.json()) as AvyFeatureCollection;
      return (data.features ?? []).map((f) => ({
        id: String(f.id),
        name: f.properties.name,
        center: f.properties.center,
        centerId: f.properties.center_id,
        state: f.properties.state,
        danger: f.properties.danger ?? 'no rating',
        dangerLevel: f.properties.danger_level ?? -1,
        color: f.properties.color ?? '#94a3b8',
        travelAdvice: f.properties.travel_advice ?? '',
        link: f.properties.link ?? f.properties.center_link,
        centerLink: f.properties.center_link,
        startDate: f.properties.start_date ?? null,
        endDate: f.properties.end_date ?? null,
        offSeason: Boolean(f.properties.off_season),
        hasWarning: Boolean(f.properties.warning?.product),
        geometry: f.geometry,
      }));
    } catch {
      return [];
    }
  });
}
