import type { AvalancheZone } from '../../shared/types.ts';
import { cache } from './cache.ts';
import { persistentCache, type Snapshot } from './persistentCache.ts';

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

interface EuregioRegionFeature {
  properties?: { id?: string; end_date?: string | null };
  geometry?: unknown;
}

async function fetchEuregioGeometries(): Promise<Map<string, unknown>> {
  return cache.getOrSet('eaws:euregio-geoms:v1', 24 * 60 * 60 * 1000, async () => {
    const map = new Map<string, unknown>();
    const urls = [
      'https://gitlab.com/eaws/eaws-regions/-/raw/master/public/micro-regions/AT-07_micro-regions.geojson.json',
      'https://gitlab.com/eaws/eaws-regions/-/raw/master/public/micro-regions/IT-32-BZ_micro-regions.geojson.json',
    ];
    await Promise.all(
      urls.map(async (url) => {
        try {
          const res = await fetch(url, { headers: USER_AGENT, signal: AbortSignal.timeout(10000) });
          if (!res.ok) return;
          const json = (await res.json()) as { features?: EuregioRegionFeature[] };
          for (const f of json.features ?? []) {
            const id = f.properties?.id;
            if (!id || !f.geometry) continue;
            // Prefer active (end_date === null) geometry if multiple versions exist
            if (!map.has(id) || f.properties?.end_date === null) {
              map.set(id, f.geometry);
            }
          }
        } catch {
          // Non-fatal
        }
      })
    );
    return map;
  });
}

async function fetchEuregioZones(): Promise<AvalancheZone[]> {
  try {
    const [res, geomMap] = await Promise.all([
      fetch('https://static.avalanche.report/bulletins/latest/EUREGIO_en_CAAMLv6.json', {
        headers: USER_AGENT,
        signal: AbortSignal.timeout(10000),
      }),
      fetchEuregioGeometries(),
    ]);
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
        geometry: geomMap.get(target.id) ?? null,
      });
    }
    return zones;
  } catch {
    return [];
  }
}

interface AvyCanadaProduct {
  id: string;
  url?: string;
  area?: { id?: string; name?: string };
  owner?: string;
  report?: {
    title?: string;
    dateIssued?: string;
    validUntil?: string;
    highlights?: string;
    dangerRatings?: {
      ratings?: {
        alp?: { rating?: { value?: string; display?: string } };
        tln?: { rating?: { value?: string; display?: string } };
        btl?: { rating?: { value?: string; display?: string } };
      };
    }[];
  };
}

interface AvyCanadaAreaCollection {
  features?: {
    id?: string;
    properties?: { id?: string; centroid?: [number, number] };
    geometry?: unknown;
  }[];
}

function mapCanadaDanger(
  ratingsObj?: NonNullable<NonNullable<AvyCanadaProduct['report']>['dangerRatings']>[number]['ratings']
): { danger: string; dangerLevel: number; color: string } {
  const rankMap: Record<string, { level: number; label: string; color: string }> = {
    low: { level: 1, label: 'low', color: '#22c55e' },
    moderate: { level: 2, label: 'moderate', color: '#facc15' },
    considerable: { level: 3, label: 'considerable', color: '#f97316' },
    high: { level: 4, label: 'high', color: '#ef4444' },
    extreme: { level: 5, label: 'extreme', color: '#111827' },
  };
  let best = { level: -1, label: 'no rating', color: '#94a3b8' };
  const vals = [
    ratingsObj?.alp?.rating?.value,
    ratingsObj?.tln?.rating?.value,
    ratingsObj?.btl?.rating?.value,
  ];
  for (const v of vals) {
    const mapped = v ? rankMap[v.toLowerCase()] : undefined;
    if (mapped && mapped.level > best.level) {
      best = mapped;
    }
  }
  return { danger: best.label, dangerLevel: best.level, color: best.color };
}

function inferCanadaProvince(title: string, centroid?: [number, number]): string {
  if (/chic-chocs/i.test(title)) return 'QC';
  if (/newfoundland|gros morne/i.test(title)) return 'NL';
  if (/yukon/i.test(title)) return 'YT';
  if (/banff|yoho|kootenay|kananaskis|jasper|waterton|little yoho/i.test(title)) return 'AB / BC';
  if (centroid && centroid[0] > -75) return 'QC';
  if (centroid && centroid[1] > 60) return 'YT';
  return 'BC';
}

async function fetchCanadaAvalancheZones(): Promise<AvalancheZone[]> {
  try {
    const [prodRes, areasRes] = await Promise.all([
      fetch('https://api.avalanche.ca/forecasts/en/products', {
        headers: USER_AGENT,
        signal: AbortSignal.timeout(12000),
      }),
      fetch('https://api.avalanche.ca/forecasts/en/areas', {
        headers: USER_AGENT,
        signal: AbortSignal.timeout(12000),
      }),
    ]);
    if (!prodRes.ok) return [];
    const products = (await prodRes.json()) as AvyCanadaProduct[];
    const areasJson = areasRes.ok
      ? ((await areasRes.json()) as AvyCanadaAreaCollection)
      : { features: [] };

    const areaById = new Map<string, { geometry: unknown; centroid?: [number, number] }>();
    for (const f of areasJson.features ?? []) {
      const id = f.id ?? f.properties?.id;
      if (id && f.geometry) {
        areaById.set(id, { geometry: f.geometry, centroid: f.properties?.centroid });
      }
    }

    const zones: AvalancheZone[] = [];
    const seen = new Set<string>();

    for (const p of products) {
      const areaId = p.area?.id;
      const title = p.report?.title;
      if (!areaId || !title || seen.has(areaId)) continue;
      seen.add(areaId);

      const areaMeta = areaById.get(areaId);
      const { danger, dangerLevel, color } = mapCanadaDanger(
        p.report?.dangerRatings?.[0]?.ratings
      );
      const highlights = stripHtmlBasic(p.report?.highlights);

      zones.push({
        id: `ca-${areaId.slice(0, 12)}`,
        name: title,
        center: 'Avalanche Canada',
        centerId: 'AvCan',
        state: inferCanadaProvince(title, areaMeta?.centroid),
        continent: 'Canada',
        danger,
        dangerLevel,
        color,
        travelAdvice: highlights || 'Check official Avalanche Canada forecast before heading into backcountry terrain.',
        link: p.url ?? 'https://avalanche.ca/map',
        centerLink: 'https://avalanche.ca/',
        startDate: p.report?.dateIssued ?? null,
        endDate: p.report?.validUntil ?? null,
        offSeason: dangerLevel < 1,
        hasWarning: dangerLevel >= 4,
        geometry: areaMeta?.geometry ?? null,
      });
    }
    return zones;
  } catch {
    return [];
  }
}

export async function fetchAvalancheZones(force = false): Promise<Snapshot<AvalancheZone[]>> {
  const loader = async (): Promise<AvalancheZone[]> => {
    const [usZones, canadaZones, slfZones, euregioZones] = await Promise.all([
      fetchUsAvalancheZones(),
      fetchCanadaAvalancheZones(),
      fetchSlfSwitzerlandZones(),
      fetchEuregioZones(),
    ]);
    const combined = [...usZones, ...canadaZones, ...slfZones, ...euregioZones];
    if (combined.length === 0) {
      throw new Error('Failed to load avalanche zones from upstream feeds');
    }
    return combined;
  };

  if (force) return persistentCache.forceRefresh('avalanche-v3.json', loader);
  const minute = 60 * 1000;
  return persistentCache.getOrRefresh(
    'avalanche-v3.json',
    { freshMs: 25 * minute, maxStaleMs: 3 * 60 * minute, maxFallbackMs: 24 * 60 * minute },
    loader
  );
}
