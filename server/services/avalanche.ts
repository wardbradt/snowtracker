import type { AvalancheZone } from '../../shared/types.ts';
import { persistentCache } from './persistentCache.ts';

const USER_AGENT = { 'User-Agent': 'SnowTracker/1.0 (open-source prototype)' };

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

interface CaamlDangerRating {
  mainValue?: string;
  elevation?: { lowerBound?: string; upperBound?: string };
}

interface CaamlRegion {
  regionID: string;
  name: string;
}

interface SlfGeoJsonFeature {
  properties: {
    bulletinID?: string;
    validTime?: { startTime?: string; endTime?: string };
    publicationTime?: string;
    regions?: CaamlRegion[];
    dangerRatings?: CaamlDangerRating[];
    avalancheProblems?: { problemType?: string; comment?: string }[];
    weatherForecast?: { comment?: string };
    snowpackStructure?: { comment?: string };
  };
  geometry: unknown;
}

interface EuregioBulletin {
  bulletinID?: string;
  publicationTime?: string;
  validTime?: { startTime?: string; endTime?: string };
  regions?: CaamlRegion[];
  dangerRatings?: CaamlDangerRating[];
  avalancheActivity?: { highlights?: string; comment?: string };
  snowpackStructure?: { comment?: string };
}

function stripHtmlBasic(html: string | undefined | null): string {
  if (!html) return '';
  return html
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h2|h3|ul)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function mapEawsDanger(ratings: CaamlDangerRating[] | undefined): {
  danger: string;
  dangerLevel: number;
  color: string;
} {
  const rankMap: Record<string, { level: number; label: string; color: string }> = {
    low: { level: 1, label: 'low', color: '#22c55e' },
    moderate: { level: 2, label: 'moderate', color: '#facc15' },
    considerable: { level: 3, label: 'considerable', color: '#f97316' },
    high: { level: 4, label: 'high', color: '#ef4444' },
    very_high: { level: 5, label: 'extreme', color: '#111827' },
  };

  let best = { level: -1, label: 'no rating', color: '#94a3b8' };
  for (const r of ratings ?? []) {
    const key = (r.mainValue ?? '').toLowerCase();
    const mapped = rankMap[key];
    if (mapped && mapped.level > best.level) {
      best = mapped;
    }
  }
  return { danger: best.label, dangerLevel: best.level, color: best.color };
}

const FEATURED_SLF_REGION_IDS = new Set([
  'CH-4222', // Zermatt
  'CH-4115', // Martigny - Verbier
  'CH-7114', // St. Moritz
  'CH-2223', // Northern Urseren (Andermatt)
  'CH-2122', // Engelberg
  'CH-4221', // Saas-Fee
  'CH-7111', // Davos / Klosters
  'CH-2113', // Grindelwald / Jungfrau
  'CH-4111', // Chamonix Border / Trient
  'CH-6113', // Flims - Laax
]);

const FEATURED_EUREGIO_REGIONS: { id: string; labelOverride?: string }[] = [
  { id: 'AT-07-10', labelOverride: 'St. Anton / Verwall & Arlberg' },
  { id: 'AT-07-13', labelOverride: 'Ischgl / Samnaun Mountains' },
  { id: 'AT-07-17-02', labelOverride: 'Kitzbühel Alps (Brixental)' },
  { id: 'AT-07-21', labelOverride: 'Sölden / Ötztal (Gurgler Group)' },
  { id: 'AT-07-23-01', labelOverride: 'Zillertal Alps' },
  { id: 'IT-32-BZ-19', labelOverride: "Cortina / Prags Dolomites" },
  { id: 'IT-32-BZ-18-02', labelOverride: 'Val Gardena / Gröden Dolomites' },
];

async function fetchUsAvalancheZones(): Promise<AvalancheZone[]> {
  try {
    const res = await fetch(
      'https://api.avalanche.org/v2/public/products/map-layer',
      { headers: USER_AGENT, signal: AbortSignal.timeout(12000) }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as AvyFeatureCollection;
    return (data.features ?? []).map((f) => ({
      id: String(f.id),
      name: f.properties.name,
      center: f.properties.center,
      centerId: f.properties.center_id,
      state: f.properties.state,
      continent: 'US' as const,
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
}

async function fetchSlfSwitzerlandZones(): Promise<AvalancheZone[]> {
  try {
    const res = await fetch('https://aws.slf.ch/api/bulletin/caaml/en/geojson', {
      headers: USER_AGENT,
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: SlfGeoJsonFeature[] };
    const zones: AvalancheZone[] = [];

    for (const f of data.features ?? []) {
      const reg = f.properties.regions?.[0];
      if (!reg || !FEATURED_SLF_REGION_IDS.has(reg.regionID)) continue;

      const { danger, dangerLevel, color } = mapEawsDanger(f.properties.dangerRatings);
      const problemNote = stripHtmlBasic(f.properties.avalancheProblems?.[0]?.comment);
      const snowpackNote = stripHtmlBasic(f.properties.snowpackStructure?.comment);
      const weatherNote = stripHtmlBasic(f.properties.weatherForecast?.comment);

      zones.push({
        id: reg.regionID,
        name: reg.name,
        center: 'SLF Switzerland (EAWS)',
        centerId: 'SLF',
        state: 'Switzerland',
        continent: 'Europe',
        danger,
        dangerLevel,
        color,
        travelAdvice: problemNote || snowpackNote || 'Check official SLF avalanche bulletin.',
        weatherSummary: weatherNote || snowpackNote || null,
        link: 'https://www.slf.ch/en/avalanche-bulletin-and-snow-situation.html',
        centerLink: 'https://www.slf.ch/en/',
        startDate: f.properties.validTime?.startTime ?? f.properties.publicationTime ?? null,
        endDate: f.properties.validTime?.endTime ?? null,
        offSeason: dangerLevel < 1,
        hasWarning: dangerLevel >= 4,
        geometry: f.geometry,
      });
    }
    return zones;
  } catch {
    return [];
  }
}

async function fetchEuregioZones(): Promise<AvalancheZone[]> {
  try {
    const res = await fetch(
      'https://static.avalanche.report/bulletins/latest/EUREGIO_en_CAAMLv6.json',
      { headers: USER_AGENT, signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { bulletins?: EuregioBulletin[] };
    const zones: AvalancheZone[] = [];
    const seen = new Set<string>();

    for (const target of FEATURED_EUREGIO_REGIONS) {
      const b = (data.bulletins ?? []).find((bul) =>
        bul.regions?.some((rg) => rg.regionID === target.id)
      );
      if (!b || seen.has(target.id)) continue;
      seen.add(target.id);

      const matchedRegion = b.regions?.find((rg) => rg.regionID === target.id);
      const { danger, dangerLevel, color } = mapEawsDanger(b.dangerRatings);
      const highlights = stripHtmlBasic(b.avalancheActivity?.highlights);
      const activityComment = stripHtmlBasic(b.avalancheActivity?.comment);
      const snowpack = stripHtmlBasic(b.snowpackStructure?.comment);
      const isAustria = target.id.startsWith('AT-');

      zones.push({
        id: target.id,
        name: target.labelOverride ?? matchedRegion?.name ?? target.id,
        center: 'Avalanche.report EUREGIO (EAWS)',
        centerId: 'EUREGIO',
        state: isAustria ? 'Austria' : 'Italy',
        continent: 'Europe',
        danger,
        dangerLevel,
        color,
        travelAdvice: [highlights, activityComment].filter(Boolean).join(' ') || 'Check official EUREGIO bulletin.',
        weatherSummary: snowpack || null,
        link: 'https://avalanche.report/bulletin/latest',
        centerLink: 'https://avalanche.report/',
        startDate: b.validTime?.startTime ?? b.publicationTime ?? null,
        endDate: b.validTime?.endTime ?? null,
        offSeason: dangerLevel < 1,
        hasWarning: dangerLevel >= 4,
        geometry: null,
      });
    }
    return zones;
  } catch {
    return [];
  }
}

export async function fetchAvalancheZones(force = false): Promise<AvalancheZone[]> {
  const loader = async (): Promise<AvalancheZone[]> => {
    const [usZones, slfZones, euregioZones] = await Promise.all([
      fetchUsAvalancheZones(),
      fetchSlfSwitzerlandZones(),
      fetchEuregioZones(),
    ]);
    const combined = [...usZones, ...slfZones, ...euregioZones];
    if (combined.length === 0) {
      throw new Error('Failed to load avalanche zones from upstream feeds');
    }
    return combined;
  };

  try {
    if (force) {
      return await persistentCache.forceRefresh('avalanche-v2.json', loader);
    }
    return await persistentCache.getOrRefresh(
      'avalanche-v2.json',
      25 * 60 * 1000,
      24 * 60 * 60 * 1000,
      loader
    );
  } catch {
    return [];
  }
}
