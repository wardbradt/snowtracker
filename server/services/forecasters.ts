import { getModelProfileForLocation } from './snowEngine.ts';
import type {
  AvalancheFeedId,
  AvalancheForecasterBrief,
  Confidence,
  DailyForecastPoint,
  DailySnowReport,
  FirstChairBrief,
  LiftZoneWindHold,
  LocalForecasterHub,
  MeteorologistPost,
  PowderQuality,
  Resort,
  ResortDetailResponse,
  SnotelData,
} from '../../shared/types.ts';
import { atMost, cache } from './cache.ts';
import { decodeEntities } from './entities.ts';
import { fetchDailySnowReports } from './nws.ts';
import { AVALANCHE_FEEDS, fetchAvalancheReport, findAvalancheZone } from './avalanche.ts';

const HEADERS = { 'User-Agent': 'SnowTracker/1.0 (open-source prototype)' };

const stripTags = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    // Only real tags, so that "winds <20 mph" stays.
    .replace(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, '');

function stripHtml(html: string | null | undefined): string {
  if (!html) return '';
  // Some feeds escape their HTML, so tags can appear only after decoding.
  return stripTags(decodeEntities(stripTags(html.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1].trim() : '';
}

function parseRssItems(
  xml: string,
  meta: { source: string; author: string; region: MeteorologistPost['region'] }
): MeteorologistPost[] {
  const items: MeteorologistPost[] = [];
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) ?? [];

  for (const rawItem of itemMatches.slice(0, 5)) {
    const title = stripHtml(extractTag(rawItem, 'title'));
    const link = stripHtml(extractTag(rawItem, 'link'));
    const pubDate = stripHtml(extractTag(rawItem, 'pubDate'));
    const desc = stripHtml(
      extractTag(rawItem, 'description') || extractTag(rawItem, 'content:encoded')
    );
    const authorTag = stripHtml(extractTag(rawItem, 'dc:creator'));

    if (!title || !link) continue;
    const excerpt =
      desc.length > 260 ? `${desc.slice(0, 257).trim()}...` : desc;

    items.push({
      source: meta.source,
      author: authorTag || meta.author,
      region: meta.region,
      title,
      link,
      publishedAt: Number.isNaN(Date.parse(pubDate)) ? null : new Date(pubDate).toISOString(),
      excerpt,
    });
  }
  return items;
}

const BLOG_FEEDS: { url: string; source: string; author: string; region: MeteorologistPost['region'] }[] = [
  {
    url: 'https://wasatchweatherweenies.blogspot.com/feeds/posts/default?alt=rss',
    source: 'Wasatch Weather Weenies',
    author: 'Prof. Jim Steenburgh (Univ. of Utah)',
    region: 'utah',
  },
  {
    url: 'https://weatherwest.com/feed',
    source: 'Weather West',
    author: 'Dr. Daniel Swain (UCLA / NCAR)',
    region: 'tahoe-sierra',
  },
];

/** Newest first. Throws when none of the blogs could be loaded. */
async function fetchBlogPosts(feeds: typeof BLOG_FEEDS): Promise<MeteorologistPost[]> {
  const results = await Promise.allSettled(
    feeds.map((f) =>
      cache.getOrSet(`forecasters:rss:${f.source}`, 30 * 60 * 1000, async () => {
        const res = await fetch(f.url, { headers: HEADERS, signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`${f.source} answered ${res.status}`);
        const posts = parseRssItems(await res.text(), f);
        if (posts.length === 0) throw new Error(`${f.source} answered without posts`);
        return posts;
      })
    )
  );
  const loaded = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  if (feeds.length > 0 && loaded.length === 0) throw new Error('No forecaster blog could be loaded');
  return loaded.flat().sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
}

export const fetchLocalMeteorologistBlogs = () => fetchBlogPosts(BLOG_FEEDS);

interface AvySingleProduct {
  author?: string | null;
  bottom_line?: string | null;
  hazard_discussion?: string | null;
  weather_discussion?: string | null;
  published_time?: string | null;
  expires_time?: string | null;
}

async function fetchAvalancheProduct(
  type: 'forecast' | 'weather',
  centerId: string,
  zoneId: string
): Promise<AvySingleProduct | null> {
  try {
    return await cache.getOrSet(`avy:${type}:${centerId}:${zoneId}`, 20 * 60 * 1000, async () => {
      const res = await fetch(
        `https://api.avalanche.org/v2/public/product?type=${type}&center_id=${centerId}&zone_id=${zoneId}`,
        { headers: HEADERS, signal: AbortSignal.timeout(3000) }
      );
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`api.avalanche.org answered ${res.status}`);
      return (await res.json()) as AvySingleProduct;
    });
  } catch {
    // These only add text. The rating comes from the zone.
    return null;
  }
}

/** The feeds that may cover a place, used to say so when one is down. */
function feedIdsFor(resort: Resort): AvalancheFeedId[] {
  if (resort.eawsRegionId) return [resort.eawsRegionId.startsWith('CH-') ? 'slf' : 'euregio'];
  if (resort.isCustom) {
    // The country of a map pin is not known.
    const profile = getModelProfileForLocation(resort);
    return profile === 'japan' ? [] : profile === 'europe' ? ['slf', 'euregio'] : ['us', 'canada'];
  }
  if (resort.country === 'US') return ['us'];
  return resort.country === 'CA' ? ['canada'] : [];
}

export async function fetchAvalancheForecasterBrief(
  resort: Resort
): Promise<AvalancheForecasterBrief | null> {
  const report = await atMost(OPTIONAL_MS, fetchAvalancheReport()).then(
    (s) => s.data,
    () => null
  );
  const located = report && findAvalancheZone(resort, report.zones);
  if (located) {
    const { zone, distanceKm } = located;
    const [lastForecast, weather] =
      zone.feed === 'us'
        ? await Promise.all([
            fetchAvalancheProduct('forecast', zone.centerId, zone.id),
            fetchAvalancheProduct('weather', zone.centerId, zone.id),
          ])
        : [null, null];
    // A center's last bulletin stays available after it expired. Without the zone's dates, nothing would say so.
    const outdated = !zone.endDate && Date.parse(lastForecast?.expires_time ?? '') < Date.now();
    const forecast = outdated ? null : lastForecast;
    const ownWeather = stripHtml(weather?.weather_discussion);
    return {
      centerName: zone.center,
      zoneName: zone.name,
      author: forecast?.author || weather?.author || null,
      danger: zone.danger,
      dangerLevel: zone.dangerLevel,
      color: zone.color,
      bottomLine: stripHtml(forecast?.bottom_line) || zone.travelAdvice || null,
      weatherDiscussion: ownWeather || stripHtml(forecast?.weather_discussion) || zone.weatherSummary || null,
      weatherIssuedAt: (ownWeather && weather?.published_time) || zone.startDate,
      publishedAt: zone.startDate,
      expiresAt: zone.endDate,
      outsideZoneKm: distanceKm !== null && distanceKm >= 1 ? Math.round(distanceKm) : null,
      link: zone.link,
    };
  }

  const mayCover = feedIdsFor(resort);
  const isLoaded = (id: string) => report?.feeds.find((state) => state.id === id)?.state === 'ok';
  const lacksShapes = (id: string) => report?.zones.some((z) => z.feed === id && !z.geometry);
  // A resort with a region is covered, also on days when the bulletin leaves its region out.
  const feed = AVALANCHE_FEEDS.find(
    (f) => mayCover.includes(f.id) && (!isLoaded(f.id) || lacksShapes(f.id) || resort.eawsRegionId)
  );
  if (feed) {
    const reason = !isLoaded(feed.id)
      ? `No rating could be loaded from ${feed.name}, so the danger is unknown.`
      : lacksShapes(feed.id)
        ? `The zone map of ${feed.name} could not be loaded, so the rating for this resort is unknown.`
        : `The current bulletin of ${feed.name} has no rating for this region, so the danger is unknown.`;
    return {
      centerName: feed.name,
      zoneName: resort.regionLabel,
      author: null,
      danger: 'unavailable',
      dangerLevel: -1,
      color: '#475569',
      bottomLine: `${reason} Read the official bulletin before leaving the resort boundary.`,
      weatherDiscussion: null,
      weatherIssuedAt: null,
      publishedAt: null,
      expiresAt: null,
      outsideZoneKm: null,
      link: feed.link,
    };
  }

  // Official National / Regional Avalanche Center Link Fallback (France BERA, Andorra, Japan)
  if (resort.avyFallback) {
    return {
      centerName: resort.avyFallback.centerName,
      zoneName: resort.avyFallback.zoneName,
      author: null,
      danger: 'Official Bulletin',
      dangerLevel: -1,
      color: '#475569',
      bottomLine: `Consult the official ${resort.avyFallback.centerName} daily snowpack & avalanche bulletin for ${resort.avyFallback.zoneName} before skiing off-piste.`,
      weatherDiscussion: null,
      weatherIssuedAt: null,
      publishedAt: null,
      expiresAt: null,
      outsideZoneKm: null,
      link: resort.avyFallback.link,
    };
  }

  return null;
}

const aboutFt = (feet: number) => `${(Math.round(feet / 100) * 100).toLocaleString()} ft`;

export function buildApexSynthesis(params: {
  resort: Resort;
  totals: ResortDetailResponse['totals'];
  firstChair: FirstChairBrief | null;
  powderQuality: PowderQuality | null;
  confidence: Confidence | null;
  daily: DailyForecastPoint[];
  windHolds: LiftZoneWindHold[];
  snotel: SnotelData | null;
  nwsDiscussion: DailySnowReport | null;
}): { headline: string; bullets: string[]; generatedBy: 'APEX Meteorologist Engine' } {
  const {
    resort,
    totals,
    firstChair,
    powderQuality,
    confidence,
    daily,
    windHolds,
    snotel,
    nwsDiscussion,
  } = params;

  const bestDay = [...daily.slice(0, 7)].sort((a, b) => b.snowIn - a.snowIn)[0];
  // The headline speaks about five days, and the best day of the week can come later.
  const peakOf5 = [...daily.slice(0, 5)].sort((a, b) => b.snowIn - a.snowIn)[0];
  const upperHold = windHolds[0];

  let headline: string;
  if (totals.next5dIn === null || !powderQuality) {
    headline = `A complete 5-day forecast for ${resort.name} is not available right now.`;
  } else if (totals.next5dIn >= 18) {
    headline = `Major storm cycle targeting ${resort.name}: ${totals.next5dIn}" projected over the next 5 days (${powderQuality.label}).`;
  } else if (totals.next5dIn >= 8 && powderQuality.label === 'Wet / Mixed') {
    headline = `Wet storm ahead for ${resort.name}: ${totals.next5dIn}" of heavy snow or a rain and snow mix over 5 days (most on ${peakOf5.dayName}).`;
  } else if (totals.next5dIn >= 8) {
    headline = `Active powder window ahead for ${resort.name} with ${totals.next5dIn}" expected over 5 days (peak on ${peakOf5.dayName}).`;
  } else if (totals.next5dIn >= 2) {
    headline = `Light refresher snowfall (${totals.next5dIn}" / 5d) for ${resort.name}; watch surface quality and wind transport.`;
  } else {
    const pattern = { 'Rain / No Snow': 'Rain instead of snow', 'Wet / Mixed': 'Rain or a little wet snow' }[powderQuality.label as string];
    headline = `${pattern ?? 'Mostly dry pattern'} for ${resort.name} over the next 5 days (${totals.next5dIn}"${pattern ? ' of snow' : ''}); ${
      totals.next10dIn !== null && totals.next10dIn >= 6
        ? `longer-range models hint at ${totals.next10dIn}" by Day 10.`
        : 'little new snow in sight.'
    }`;
  }

  const bullets: string[] = [];

  // 1. Storm Timing & Best Day
  if (bestDay && bestDay.snowIn >= 1) {
    bullets.push(
      `Snowiest of the next 7 days: ${bestDay.dayName} (${bestDay.date.slice(5)}) with ~${bestDay.snowIn}"${
        bestDay.snowMinIn === null ? '' : ` (${bestDay.snowMinIn}"–${bestDay.snowMaxIn}" across models)`
      } at ${bestDay.avgSlr}:1 SLR (${bestDay.powderQuality.label}).`
    );
  } else if (totals.next48hIn !== null && firstChair) {
    bullets.push(
      `Next 48h: ${totals.next48hIn}" of snow forecast. Overnight refill (4 PM → 8 AM): ${firstChair.overnightForecastSnowIn}".`
    );
  }

  // 2. Confidence & Snow Level
  const next5 = daily.slice(0, 5);
  const [wettest] = next5.filter((d) => d.rainIn >= 0.08).sort((a, b) => b.rainIn - a.rainIn);
  const rainNote = (d: DailyForecastPoint) => {
    const levelFt = d.rainLevelFt ?? d.snowLevelAvgFt;
    const level = aboutFt(levelFt);
    return levelFt <= resort.summitElevationFt
      ? `Rain or wet snow is likely below about ${level} on ${d.dayName}.`
      : `Rain is likely ${resort.isCustom ? '' : 'up to the summit '}on ${d.dayName}, with the snow level near ${level}.`;
  };
  const warmest = [...next5].sort((a, b) => b.snowLevelAvgFt - a.snowLevelAvgFt)[0];
  const middle = resort.isCustom ? 'the pin' : 'mid-mountain';
  bullets.push(
    `${
      confidence === null
        ? 'Too few models cover the next 5 days to compare them.'
        : `Model consensus is ${confidence} (${totals.next5dMinIn}"–${totals.next5dMaxIn}" 5-day spread).`
    } ${
      wettest
        ? rainNote(wettest)
        : !warmest
        ? ''
        : warmest.snowLevelAvgFt <= resort.midElevationFt
        ? `Snow levels stay below ${middle}.`
        : `Snow levels rise to about ${aboutFt(warmest.snowLevelAvgFt)} on ${warmest.dayName}, above ${middle}.`
    }`.trim()
  );

  // 3. Wind Hold & Ground Truth
  if (upperHold && upperHold.next24hRisk !== 'Low') {
    bullets.push(
      `Wind watch: ${
        upperHold.next24hRisk === 'Likely Hold'
          ? `wind holds are likely at ${upperHold.zoneName}`
          : `${upperHold.zoneName} faces elevated wind hold risk`
      } (peak gusts about ${upperHold.peakGust24hMph} mph${
        upperHold.strongestGust24hMph > upperHold.peakGust24hMph
          ? `, ${upperHold.strongestGust24hMph} mph in the windiest model`
          : ''
      }). ${upperHold.clearingWindow}.`
    );
  } else if (snotel?.currentSnowDepthIn !== null && snotel?.currentSnowDepthIn !== undefined) {
    bullets.push(
      `Ground truth (${snotel.station.name} SNOTEL): ${snotel.currentSnowDepthIn}" base depth${
        snotel.percentOfNormal ? ` (${snotel.percentOfNormal}% of 30-year median SWE)` : ''
      }${
        snotel.overnightGainIn !== null && snotel.overnightGainIn > 0
          ? `, up ${snotel.overnightGainIn}" since 4 PM.`
          : '.'
      }`
    );
  }

  // 4. Local NWS meteorologist note
  if (nwsDiscussion?.keyTakeaways[0]) {
    bullets.push(
      `NWS ${nwsDiscussion.issuingOffice} meteorologist note: "${nwsDiscussion.keyTakeaways[0].replace(/^[-•]\s*/, '')}"`
    );
  }

  return {
    headline,
    bullets: bullets.slice(0, 4),
    generatedBy: 'APEX Meteorologist Engine',
  };
}

/** How long a resort page waits for a part that it can do without. */
const OPTIONAL_MS = 5000;

export async function buildLocalForecasterHub(params: {
  resort: Resort;
  totals: ResortDetailResponse['totals'];
  firstChair: FirstChairBrief | null;
  powderQuality: PowderQuality | null;
  confidence: Confidence | null;
  daily: DailyForecastPoint[];
  windHolds: LiftZoneWindHold[];
  snotel: SnotelData | null;
  /** Called when a part is left out because it takes too long. It is probably there a moment later. */
  onLate?: () => void;
}): Promise<LocalForecasterHub> {
  const [dailySnowReports, avyBrief, localBlogPosts] = await Promise.all([
    atMost(OPTIONAL_MS, fetchDailySnowReports(), params.onLate).then((s) => s.data, () => []),
    fetchAvalancheForecasterBrief(params.resort),
    atMost(OPTIONAL_MS, fetchBlogPosts(BLOG_FEEDS.filter((f) => f.region === params.resort.region)), params.onLate).then(
      (posts) => posts.slice(0, 4),
      () => null
    ),
  ]);

  const nwsDiscussion = params.resort.nwsOffice
    ? dailySnowReports.find((r) => r.officeId === params.resort.nwsOffice) ?? null
    : null;
  const isRecent = nwsDiscussion && Date.now() - Date.parse(nwsDiscussion.issuedAt) < 24 * 60 * 60 * 1000;

  const apexSynthesis = buildApexSynthesis({
    ...params,
    // The briefing quotes it without its date. During an outage it can be two days old.
    nwsDiscussion: isRecent ? nwsDiscussion : null,
  });

  return {
    apexSynthesis,
    nwsDiscussion,
    avalancheBrief: avyBrief,
    localBlogPosts,
  };
}
