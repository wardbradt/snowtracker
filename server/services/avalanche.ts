import type {
  AvalancheFeedId,
  AvalancheFeedStatus,
  AvalancheReport,
  AvalancheZone,
} from '../../shared/types.ts';
import { RESORTS } from '../../shared/resorts.ts';
import { cache } from './cache.ts';
import { decodeEntities } from './entities.ts';
import { distanceToAreaKm } from './geo.ts';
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
      warning?: { product?: string | null };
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

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: USER_AGENT, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return (await res.json()) as T;
}

/** The US feed sends UTC times without saying so ("2026-12-24T13:55:00"). */
function asUtc(time: string | null | undefined): string | null {
  if (!time) return null;
  return /(Z|[+-]\d\d:?\d\d)$/.test(time) ? time : `${time}Z`;
}

function stripHtmlBasic(html: string | undefined | null): string {
  if (!html) return '';
  return decodeEntities(
    html
      .replace(/<li[^>]*>/gi, '• ')
      .replace(/<\/li>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|h2|h3|ul)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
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
  'CH-7111', // Corvatsch
  'CH-2113',
  ...RESORTS.flatMap((r) => r.eawsRegionId?.startsWith('CH-') ? [r.eawsRegionId] : []),
  'CH-4111', // Chamonix Border / Trient
  'CH-6113', // Val Blenio
]);

const FEATURED_EUREGIO_REGIONS: { id: string; labelOverride?: string }[] = [
  { id: 'AT-07-10', labelOverride: 'St. Anton / Verwall & Arlberg' },
  { id: 'AT-07-13', labelOverride: 'Ischgl / Samnaun Mountains' },
  { id: 'AT-07-16' },
  { id: 'AT-07-17-02', labelOverride: 'Kitzbühel Alps (Brixental)' },
  { id: 'AT-07-20', labelOverride: 'Sölden / Ötztal (Weißkugel Group)' },
  { id: 'AT-07-23-01', labelOverride: 'Zillertal Alps' },
  { id: 'IT-32-BZ-19', labelOverride: "Cortina / Prags Dolomites" },
  { id: 'IT-32-BZ-18-02', labelOverride: 'Val Gardena / Gröden Dolomites' },
];

/** Colorado's zones change from day to day and all carry the same name. The resorts in or near them tell them apart. */
function nameByResorts(zones: AvalancheZone[]): AvalancheZone[] {
  return zones.map((zone) => {
    if (!zones.some((other) => other !== zone && other.name === zone.name)) return zone;
    const resorts = RESORTS.filter((r) => r.country === 'US')
      .map((r) => ({ name: r.name, at: r.mountainPoint ?? r }))
      .map(({ name, at }) => ({ name, km: distanceToAreaKm(at.lat, at.lon, zone.geometry) ?? Infinity }))
      .sort((a, b) => a.km - b.km);
    const inside = resorts.filter((r) => r.km === 0).map((r) => r.name);
    const [nearest] = resorts;
    if (nearest.km === Infinity) return zone;
    const place = inside.join(', ') || `${Math.max(1, Math.round(nearest.km / 1.609))} mi from ${nearest.name}`;
    return { ...zone, name: `${zone.name}: ${place}` };
  });
}

async function fetchUsAvalancheZones(): Promise<AvalancheZone[]> {
  const data = await getJson<AvyFeatureCollection>(
    'https://api.avalanche.org/v2/public/products/map-layer'
  );
  if (!data.features?.length) throw new Error('api.avalanche.org sent no zones');
  return nameByResorts(data.features.map((f) => ({
    id: String(f.id),
    feed: 'us',
    name: f.properties.name,
    center: f.properties.center,
    centerId: f.properties.center_id,
    state: f.properties.state,
    continent: 'US',
    danger: f.properties.danger ?? 'no rating',
    dangerLevel: f.properties.danger_level ?? -1,
    color: f.properties.color ?? '#94a3b8',
    travelAdvice: f.properties.travel_advice ?? '',
    link: f.properties.link ?? f.properties.center_link,
    centerLink: f.properties.center_link,
    startDate: asUtc(f.properties.start_date),
    endDate: asUtc(f.properties.end_date),
    offSeason: Boolean(f.properties.off_season),
    warning: f.properties.warning?.product || null,
    geometry: f.geometry,
  })));
}

async function fetchSlfSwitzerlandZones(): Promise<AvalancheZone[]> {
  const data = await getJson<{ features?: SlfGeoJsonFeature[] }>(
    'https://aws.slf.ch/api/bulletin/caaml/en/geojson'
  );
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
      feed: 'slf',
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
      offSeason: false,
      warning: null,
      geometry: f.geometry,
    });
  }
  return zones;
}

interface EuregioRegionFeature {
  properties?: { id?: string; end_date?: string | null };
  geometry?: unknown;
}

async function fetchEuregioGeometries(): Promise<Map<string, unknown>> {
  const files = ['AT-07', 'IT-32-BZ'].map((region) =>
    cache.getOrSet(`eaws:regions:${region}`, 24 * 60 * 60 * 1000, () =>
      getJson<{ features?: EuregioRegionFeature[] }>(
        `https://gitlab.com/eaws/eaws-regions/-/raw/master/public/micro-regions/${region}_micro-regions.geojson.json`
      )
    )
  );
  const map = new Map<string, unknown>();
  // Without a shape a zone is still listed. It is only missing from the map.
  for (const file of await Promise.allSettled(files)) {
    if (file.status === 'rejected') continue;
    for (const f of file.value.features ?? []) {
      const id = f.properties?.id;
      if (!id || !f.geometry) continue;
      // Prefer active (end_date === null) geometry if multiple versions exist
      if (!map.has(id) || f.properties?.end_date === null) map.set(id, f.geometry);
    }
  }
  return map;
}

async function fetchEuregioZones(): Promise<AvalancheZone[]> {
  const [data, geomMap] = await Promise.all([
    getJson<{ bulletins?: EuregioBulletin[] }>(
      'https://static.avalanche.report/bulletins/latest/EUREGIO_en_CAAMLv6.json'
    ),
    fetchEuregioGeometries(),
  ]);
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
      feed: 'euregio',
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
      offSeason: false,
      warning: null,
      geometry: geomMap.get(target.id) ?? null,
    });
  }
  return zones;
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
    timezone?: string;
    highlights?: string;
    dangerRatings?: {
      date?: { value?: string };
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

type CanadaRatingDay = NonNullable<NonNullable<AvyCanadaProduct['report']>['dangerRatings']>[number];

/** Bulletins list one rating per day, and one issued days ago starts with days already past. */
function canadaRatingsForToday(report: AvyCanadaProduct['report'], now: number): CanadaRatingDay['ratings'] {
  const days = report?.dangerRatings ?? [];
  // Swedish short dates are ISO dates, so they compare as text.
  const localDay = new Intl.DateTimeFormat('sv-SE', {
    timeZone: report?.timezone || 'America/Vancouver',
    dateStyle: 'short',
  });
  const today = localDay.format(now);
  const started = days.filter((d) => d.date?.value && localDay.format(new Date(d.date.value)) <= today);
  return (started.at(-1) ?? days[0])?.ratings;
}

function mapCanadaDanger(
  ratingsObj: CanadaRatingDay['ratings']
): { danger: string; dangerLevel: number; color: string } {
  const rankMap: Record<string, { level: number; label: string; color: string }> = {
    low: { level: 1, label: 'low', color: '#22c55e' },
    moderate: { level: 2, label: 'moderate', color: '#facc15' },
    considerable: { level: 3, label: 'considerable', color: '#f97316' },
    high: { level: 4, label: 'high', color: '#ef4444' },
    extreme: { level: 5, label: 'extreme', color: '#111827' },
  };
  // Unrated bulletins carry their own wording, such as "Early Season" or "No Rating".
  let best = {
    level: -1,
    label: ratingsObj?.alp?.rating?.display?.toLowerCase() || 'no rating',
    color: '#94a3b8',
  };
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
  const [products, areas] = await Promise.all([
    getJson<AvyCanadaProduct[]>('https://api.avalanche.ca/forecasts/en/products'),
    cache
      .getOrSet('avcan:areas', 24 * 60 * 60 * 1000, () =>
        getJson<AvyCanadaAreaCollection>('https://api.avalanche.ca/forecasts/en/areas')
      )
      // Without a shape a zone is still listed. The map and the resort pages say that it is missing there.
      .catch((): AvyCanadaAreaCollection => ({ features: [] })),
  ]);

  const areaById = new Map<string, { geometry: unknown; centroid?: [number, number] }>();
  for (const f of areas.features ?? []) {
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
    const { danger, dangerLevel, color } = mapCanadaDanger(canadaRatingsForToday(p.report, Date.now()));
    const highlights = stripHtmlBasic(p.report?.highlights);

    zones.push({
      id: `ca-${areaId.slice(0, 12)}`,
      feed: 'canada',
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
      offSeason: false,
      warning: null,
      geometry: areaMeta?.geometry ?? null,
    });
  }
  return zones;
}

export const AVALANCHE_FEEDS: {
  id: AvalancheFeedId;
  name: string;
  link: string;
  load: () => Promise<AvalancheZone[]>;
}[] = [
  { id: 'us', name: 'Avalanche.org (US)', link: 'https://avalanche.org/', load: fetchUsAvalancheZones },
  { id: 'canada', name: 'Avalanche Canada', link: 'https://avalanche.ca/map', load: fetchCanadaAvalancheZones },
  { id: 'slf', name: 'SLF (Switzerland)', link: 'https://www.slf.ch/en/avalanche-bulletin-and-snow-situation.html', load: fetchSlfSwitzerlandZones },
  { id: 'euregio', name: 'Avalanche.report (Tyrol)', link: 'https://avalanche.report/bulletin/latest', load: fetchEuregioZones },
];

const MAX_REUSE_MS = 48 * 60 * 60 * 1000;

/**
 * Each feed succeeds or fails alone. A failed one keeps its last zones, marked with their age.
 * An answer without any zone counts as failed. Otherwise a rating could disappear without a word.
 * Shapes come from separate files and hardly ever change, so a missing one is taken from the last report.
 */
export async function loadAvalancheReport(previous: AvalancheReport | null): Promise<AvalancheReport> {
  const now = Date.now();
  const results = await Promise.allSettled(
    AVALANCHE_FEEDS.map(async (feed) => {
      const loaded = await feed.load();
      if (loaded.length === 0) throw new Error('It answered without zones');
      return loaded;
    })
  );
  if (results.every((r) => r.status === 'rejected')) throw new Error('No avalanche feed could be loaded');

  const zones: AvalancheZone[] = [];
  const lastShapes = new Map(previous?.zones.map((z) => [z.id, z.geometry]));
  const feeds = AVALANCHE_FEEDS.map(({ id, name, link }, i): AvalancheFeedStatus => {
    const result = results[i];
    if (result.status === 'fulfilled') {
      zones.push(...result.value.map((z) => (z.geometry ? z : { ...z, geometry: lastShapes.get(z.id) ?? null })));
      return { id, name, link, state: 'ok', updatedAt: new Date(now).toISOString() };
    }
    console.warn(`Avalanche feed ${id} failed:`, result.reason instanceof Error ? result.reason.message : result.reason);
    const updatedAt = previous?.feeds.find((f) => f.id === id)?.updatedAt ?? null;
    const kept = previous?.zones.filter((z) => z.feed === id) ?? [];
    if (!updatedAt || kept.length === 0 || now - Date.parse(updatedAt) > MAX_REUSE_MS) {
      return { id, name, link, state: 'failed', updatedAt: null };
    }
    zones.push(...kept);
    return { id, name, link, state: 'stale', updatedAt };
  });
  return { zones, feeds };
}

export async function fetchAvalancheReport(force = false): Promise<Snapshot<AvalancheReport>> {
  const name = 'avalanche-v6.json';
  if (force) return persistentCache.forceRefresh(name, loadAvalancheReport);
  const minute = 60 * 1000;
  return persistentCache.getOrRefresh(
    name,
    { freshMs: 25 * minute, maxStaleMs: 3 * 60 * minute, maxFallbackMs: 24 * 60 * minute },
    loadAvalancheReport
  );
}

/** Beyond this a neighboring forecast zone says little about the resort. */
const MAX_NEAREST_ZONE_KM = 35;

/**
 * Finds a resort's zone by position. Ids can't be stored, because some centers (Colorado's CAIC)
 * redraw and renumber their zones every day.
 */
export function findAvalancheZone(
  place: { lat: number; lon: number; mountainPoint?: { lat: number; lon: number }; eawsRegionId?: string },
  zones: AvalancheZone[]
): { zone: AvalancheZone; distanceKm: number | null } | null {
  const { lat, lon } = place.mountainPoint ?? place;
  if (place.eawsRegionId) {
    const zone = zones.find((z) => z.id === place.eawsRegionId);
    return zone ? { zone, distanceKm: distanceToAreaKm(lat, lon, zone.geometry) } : null;
  }
  let best: { zone: AvalancheZone; distanceKm: number } | null = null;
  for (const zone of zones) {
    const distanceKm = distanceToAreaKm(lat, lon, zone.geometry);
    if (distanceKm === null) continue;
    // Only a few European zones are loaded, so the nearest of those may not be the right neighbor.
    if (distanceKm > (zone.continent === 'Europe' ? 0 : MAX_NEAREST_ZONE_KM)) continue;
    if (!best || distanceKm < best.distanceKm) best = { zone, distanceKm };
  }
  return best;
}
