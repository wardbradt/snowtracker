import type {
  LiveResortReport,
  MountainWebcam,
  Resort,
  SnotelData,
  SnowTimeline30d,
} from '../../shared/types.ts';
import { atMost, cache } from './cache.ts';
import { decodeEntities } from './entities.ts';
import { persistentCache } from './persistentCache.ts';

const HEADERS = { 'User-Agent': 'WardSnow/1.0 (open-data snow forecast)' };

const SKI_UTAH_SLUGS: Record<string, string> = {
  alta: 'alta',
  snowbird: 'snowbird',
  brighton: 'brighton',
  'park-city': 'park-city-mountain',
  'powder-mountain': 'powder-mountain',
  solitude: 'solitude',
  'deer-valley': 'deer-valley',
  snowbasin: 'snowbasin',
  sundance: 'sundance',
  'brian-head': 'brian-head',
};

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function parseIntOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(String(val).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
}

function parseFloatOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(String(val).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

/** Neither feed documents its own status, so only the counts decide. */
function statusFromCounts(trailsOpen: number | null, liftsOpen: number | null): LiveResortReport['operatingStatus'] {
  if ((trailsOpen ?? 0) > 0 || (liftsOpen ?? 0) > 0) return 'Open';
  return trailsOpen === null && liftsOpen === null ? 'Unknown' : 'Closed';
}

const oneLine = (text: string) => decodeEntities(text).replace(/\s+/g, ' ').trim();

async function fetchSkiUtahReportAndCams(
  resortId: string
): Promise<{ report: LiveResortReport | null; webcams: MountainWebcam[] }> {
  const slug = SKI_UTAH_SLUGS[resortId];
  if (!slug) return { report: null, webcams: [] };

  return cache.getOrSet(`ops:skiutah:${slug}`, 20 * 60 * 1000, async () => {
    const res = await fetch(`https://www.skiutah.com/members/${slug}/snowreport`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Ski Utah answered ${res.status}`);
    const html = await res.text();

    // Extract embedded live webcams (including snow stake cams)
    const webcams: MountainWebcam[] = [];
    const seenUrl = new Set<string>();
    const imgRegex = /<img[^>]+src="(https:\/\/www\.skiutah\.com\/files\/blob\/webcam\/[^"]+)"[^>]*alt="([^"]*)"[^>]*>/gi;
    let m: RegExpExecArray | null;
    while ((m = imgRegex.exec(html)) !== null) {
      const imageUrl = m[1];
      const baseKey = imageUrl.split('?')[0];
      if (seenUrl.has(baseKey)) continue;
      seenUrl.add(baseKey);
      const name = oneLine(m[2] || 'Mountain Cam');
      webcams.push({
        id: `skiutah-${webcams.length}`,
        name,
        imageUrl,
        source: 'SkiUtah Live Cam',
        category: /stake/i.test(name) ? 'snow-stake' : 'mountain',
      });
    }
    // Also catch reversed attribute order (alt before src)
    const imgRegexRev = /<img[^>]+alt="([^"]*)"[^>]*src="(https:\/\/www\.skiutah\.com\/files\/blob\/webcam\/[^"]+)"[^>]*>/gi;
    while ((m = imgRegexRev.exec(html)) !== null) {
      const name = oneLine(m[1] || 'Mountain Cam');
      const imageUrl = m[2];
      const baseKey = imageUrl.split('?')[0];
      if (seenUrl.has(baseKey)) continue;
      seenUrl.add(baseKey);
      webcams.push({
        id: `skiutah-${webcams.length}`,
        name,
        imageUrl,
        source: 'SkiUtah Live Cam',
        category: /stake/i.test(name) ? 'snow-stake' : 'mountain',
      });
    }

    // Extract snow report numbers from the top snowreport block
    const idx = html.indexOf('snowreport-resort-top-page');
    if (idx < 0) return { report: null, webcams: webcams.slice(0, 6) };

    const section = html
      .slice(idx, idx + 20000)
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '');
    const plain = oneLine(section.replace(/<[^>]+>/g, ' | '));

    const grabNum = (pattern: RegExp): number | null => {
      const hit = plain.match(pattern);
      return hit ? parseFloatOrNull(hit[1]) : null;
    };

    const overnightIn = grabNum(/Overnight[\s|]+([0-9.]+)\s*"/i);
    const snow24hIn = grabNum(/Past 24 HR[\s|]+([0-9.]+)\s*"/i);
    const snow48hIn = grabNum(/Past 48 HR[\s|]+([0-9.]+)\s*"/i);
    const baseDepthIn = grabNum(/base depth[\s|]+([0-9.]+)\s*"/i);
    const seasonTotalIn = grabNum(/year to date[\s|]+([0-9.]+)\s*"/i);

    const runsMatch = plain.match(/(\d+)\s*\/\s*(\d+)\s*runs/i);
    const liftsMatch = plain.match(/(\d+)\s*\/\s*(\d+)\s*lifts/i);
    const updatedMatch = plain.match(/(20\d{2}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})[\d.]*(\+00:00)?/);
    const commentMatch = plain.match(/comments:[\s|]*(?![\s|]*Anticipated Operations)([^|]{20,420})/i);

    const trailsOpen = runsMatch ? Number(runsMatch[1]) : null;
    const trailsTotal = runsMatch ? Number(runsMatch[2]) : null;
    const liftsOpen = liftsMatch ? Number(liftsMatch[1]) : null;
    const liftsTotal = liftsMatch ? Number(liftsMatch[2]) : null;
    const openPct =
      trailsOpen !== null && trailsTotal && trailsTotal > 0
        ? Math.round((trailsOpen / trailsTotal) * 100)
        : null;

    const hasAnyOfficialMetric =
      snow24hIn !== null || baseDepthIn !== null || trailsOpen !== null;

    const report: LiveResortReport | null = hasAnyOfficialMetric
      ? {
          source: 'SkiUtah',
          isOfficial: true,
          operatingStatus: statusFromCounts(trailsOpen, liftsOpen),
          updatedAt: updatedMatch ? `${updatedMatch[1]}T${updatedMatch[2]}${updatedMatch[3] ? 'Z' : ''}` : null,
          overnightIn,
          snow24hIn,
          snow48hIn,
          baseDepthIn,
          seasonTotalIn,
          liftsOpen,
          liftsTotal,
          trailsOpen,
          trailsTotal,
          acresOpen: null,
          acresTotal: null,
          openPct,
          surfaceCondition: null,
          resortComments: commentMatch ? commentMatch[1].trim() : null,
        }
      : null;

    // Sort snow stake cam first
    webcams.sort((a, b) =>
      a.category === 'snow-stake' && b.category !== 'snow-stake' ? -1 : 0
    );

    return { report, webcams: webcams.slice(0, 6) };
  });
}

interface SnoCountryItem {
  resortName?: string;
  state?: string;
  reportDateTime?: string;
  primarySurfaceCondition?: string;
  newSnowMin?: string;
  newSnowMax?: string;
  snowLast48Hours?: string;
  snowComments?: string;
  avgBaseDepthMin?: string;
  avgBaseDepthMax?: string;
  openDownHillTrails?: string;
  maxOpenDownHillTrails?: string;
  openDownHillLifts?: string;
  maxOpenDownHillLifts?: string;
  openDownHillAcres?: string;
  maxOpenDownHillAcres?: string;
  openDownHillPercent?: string;
}

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b(ski|resort|mountain|valley|area|basin)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

async function fetchSnoCountryReport(resort: Resort): Promise<LiveResortReport | null> {
  if (resort.country !== 'US' && resort.country !== 'CA') return null;
  if (!resort.state || resort.state.length > 3) return null;

  const apiKey = process.env.SNOCOUNTRY_API_KEY || 'SnoCountry.example';
  const items = await cache.getOrSet<SnoCountryItem[]>(
    `ops:snocountry:${resort.state}`,
    30 * 60 * 1000,
    async () => {
      const url = `https://feeds.snocountry.net/getSnowReport.php?apiKey=${encodeURIComponent(
        apiKey
      )}&states=${encodeURIComponent(resort.state)}`;
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`SnoCountry answered ${res.status}`);
      const json = (await res.json()) as { items?: SnoCountryItem[] };
      return json.items ?? [];
    }
  );

  if (items.length === 0) return null;
  // Similar names can be other mountains: "Aspen Mountain" is not "Aspen Snowmass".
  const found = items.find((i) => normalizeName(i.resortName ?? '') === normalizeName(resort.name));

  if (!found) return null;

  const liftsOpen = parseIntOrNull(found.openDownHillLifts);
  const liftsTotal = parseIntOrNull(found.maxOpenDownHillLifts);
  const trailsOpen = parseIntOrNull(found.openDownHillTrails);
  const trailsTotal = parseIntOrNull(found.maxOpenDownHillTrails);
  const acresOpen = parseIntOrNull(found.openDownHillAcres);
  const acresTotal = parseIntOrNull(found.maxOpenDownHillAcres);
  const openPct =
    parseIntOrNull(found.openDownHillPercent) ??
    (trailsOpen !== null && trailsTotal && trailsTotal > 0
      ? Math.round((trailsOpen / trailsTotal) * 100)
      : null);

  const snow24hIn =
    parseFloatOrNull(found.newSnowMax) ?? parseFloatOrNull(found.newSnowMin);
  const snow48hIn = parseFloatOrNull(found.snowLast48Hours);
  const depths = [parseIntOrNull(found.avgBaseDepthMin), parseIntOrNull(found.avgBaseDepthMax)].filter((d) => d !== null);
  const baseDepthIn = depths.length ? Math.min(...depths) : null;
  const deepestIn = depths.length ? Math.max(...depths) : null;

  return {
    source: 'SnoCountry',
    isOfficial: true,
    operatingStatus: statusFromCounts(trailsOpen, liftsOpen),
    updatedAt: found.reportDateTime?.replace(' ', 'T') ?? null,
    overnightIn: null,
    snow24hIn,
    snow48hIn,
    baseDepthIn,
    baseDepthMaxIn: deepestIn !== baseDepthIn ? deepestIn : null,
    seasonTotalIn: null,
    liftsOpen,
    liftsTotal,
    trailsOpen,
    trailsTotal,
    acresOpen,
    acresTotal,
    openPct,
    surfaceCondition: found.primarySurfaceCondition?.trim() || null,
    resortComments: found.snowComments ? oneLine(found.snowComments).slice(0, 320) : null,
  };
}

interface CaltransCctvEntry {
  cctv?: {
    inService?: string;
    location?: {
      route?: string;
      locationName?: string;
      latitude?: string;
      longitude?: string;
    };
    imageData?: {
      static?: { currentImageURL?: string };
    };
  };
}

// The list changes every few weeks. Caltrans refuses connections from many cloud addresses, so a server that
// gets through saves it for the others. The pictures load in the browser.
const CAMERA_LIST_LIMITS = { freshMs: 6 * 3_600_000, maxStaleMs: 30 * 86_400_000, maxFallbackMs: 30 * 86_400_000 };

async function fetchCaltransDistrictCams(
  district: 'd3' | 'd9' | 'd10'
): Promise<
  { name: string; route: string; lat: number; lon: number; imageUrl: string }[]
> {
  const num = district.slice(1).padStart(2, '0');
  const list = persistentCache.getOrRefresh(`caltrans-cams-${district}-v1.json`, CAMERA_LIST_LIMITS, async () => {
    const url = `https://cwwp2.dot.ca.gov/data/${district}/cctv/cctvStatusD${num}.json`;
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Caltrans cameras answered ${res.status}`);
    const json = (await res.json()) as { data?: CaltransCctvEntry[] };
    const out: {
      name: string;
      route: string;
      lat: number;
      lon: number;
      imageUrl: string;
    }[] = [];
    for (const item of json.data ?? []) {
      const c = item.cctv;
      if (!c || c.inService === 'false') continue;
      const img = c.imageData?.static?.currentImageURL;
      const lat = Number(c.location?.latitude);
      const lon = Number(c.location?.longitude);
      if (!img || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      out.push({
        name: c.location?.locationName ?? 'Caltrans Mountain Cam',
        route: c.location?.route ?? '',
        lat,
        lon,
        imageUrl: img,
      });
    }
    if (out.length === 0) throw new Error('The Caltrans camera list is empty');
    return out;
  });
  return (await atMost(2500, list)).data;
}

/** Adds the road unless the name has it: "SR-203 : Mammoth Mountain", "Hwy 80 at Soda Springs EB". */
function cameraName(route: string, name: string): string {
  const number = route.match(/\d+/)?.[0];
  const clean = name.replace(/\s+:\s+/, ': ');
  return !number || new RegExp(`\\b${number}\\b`).test(name) ? clean : `${route} · ${clean}`;
}

/**
 * Adds the time each picture was taken, as the image server reports it. The Caltrans feed only has
 * the date a camera was set up, and a camera that froze keeps serving its last picture.
 */
async function withImageTimes(webcams: MountainWebcam[]): Promise<MountainWebcam[]> {
  return Promise.all(
    webcams.map(async (cam) => {
      const modified = await cache
        .getOrSet(`ops:image-time:${cam.imageUrl}`, 5 * 60 * 1000, async () => {
          const res = await fetch(cam.imageUrl, { method: 'HEAD', headers: HEADERS, signal: AbortSignal.timeout(2500) });
          if (!res.ok) throw new Error(`Camera image answered ${res.status}`);
          return res.headers.get('last-modified');
        }, 0)
        .catch(() => null);
      const at = Date.parse(modified ?? '');
      return Number.isNaN(at) ? cam : { ...cam, updatedAt: new Date(at).toISOString() };
    })
  );
}

async function fetchNearbyCaltransWebcams(resort: Resort): Promise<MountainWebcam[]> {
  if (resort.region !== 'tahoe-sierra') return [];
  const districts: ('d3' | 'd9' | 'd10')[] =
    resort.id === 'mammoth' || resort.id === 'june-mountain' ? ['d9'] : ['d3', 'd10'];

  const lists = await Promise.all(districts.map((d) => fetchCaltransDistrictCams(d).catch(() => [])));
  const all = lists.flat();

  return all
    .map((c) => ({ ...c, dist: haversineMiles(resort.lat, resort.lon, c.lat, c.lon) }))
    .filter((c) => c.dist <= 30)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 6)
    .map((c, idx) => ({
      id: `caltrans-${idx}-${c.route}`,
      name: `${cameraName(c.route, c.name)} (${c.dist.toFixed(1)} mi)`,
      imageUrl: c.imageUrl,
      source: 'Caltrans Live CCTV',
      category: 'highway' as const,
    }));
}

export async function fetchLiveResortOpsAndWebcams(params: {
  resort: Resort;
  snotel: SnotelData | null;
  timeline: SnowTimeline30d;
}): Promise<{ liveReport: LiveResortReport; webcams: MountainWebcam[] }> {
  const { resort, snotel, timeline } = params;

  const [skiUtah, snoCountry, caltransCams] = await Promise.all([
    // Without a resort report the page falls back to an estimate that is labeled as one.
    fetchSkiUtahReportAndCams(resort.id).catch(() => ({ report: null, webcams: [] })),
    fetchSnoCountryReport(resort).catch(() => null),
    fetchNearbyCaltransWebcams(resort),
  ]);

  const webcams = await withImageTimes([...skiUtah.webcams, ...caltransCams].slice(0, 6));

  // Merge official SkiUtah + SnoCountry if both exist (e.g., Alta has both!)
  let officialReport = skiUtah.report ?? snoCountry;
  if (skiUtah.report && snoCountry) {
    officialReport = {
      ...skiUtah.report,
      liftsOpen: skiUtah.report.liftsOpen ?? snoCountry.liftsOpen,
      liftsTotal: skiUtah.report.liftsTotal ?? snoCountry.liftsTotal,
      trailsOpen: skiUtah.report.trailsOpen ?? snoCountry.trailsOpen,
      trailsTotal: skiUtah.report.trailsTotal ?? snoCountry.trailsTotal,
      acresOpen: snoCountry.acresOpen,
      acresTotal: snoCountry.acresTotal,
      openPct: skiUtah.report.openPct ?? snoCountry.openPct,
      surfaceCondition: snoCountry.surfaceCondition,
    };
  }

  if (officialReport) {
    return { liveReport: officialReport, webcams };
  }

  // Transparent OpenSnow-style "Estimated / SNOTEL" fallback report
  const isSnotel = timeline.report.source === 'SNOTEL';
  const estimatedReport: LiveResortReport = {
    source: isSnotel ? 'SNOTEL' : 'Modeled',
    isOfficial: false,
    operatingStatus: 'Unknown',
    updatedAt: timeline.last24hTimestamp,
    overnightIn: null, // A station measures depth, and new snow settles.
    snow24hIn: timeline.last24hIn,
    snow48hIn: timeline.report.totals[2],
    baseDepthIn: snotel?.currentSnowDepthIn ?? null,
    seasonTotalIn: snotel?.seasonSnowIn ?? null,
    liftsOpen: null,
    liftsTotal: null,
    trailsOpen: null,
    trailsTotal: null,
    acresOpen: null,
    acresTotal: null,
    openPct: null,
    surfaceCondition: null,
    resortComments: null,
  };

  return { liveReport: estimatedReport, webcams };
}
