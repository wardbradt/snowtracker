import type {
  AvalancheForecasterBrief,
  DailyForecastPoint,
  DailySnowReport,
  FirstChairBrief,
  LiftZoneWindHold,
  LocalForecasterHub,
  MeteorologistPost,
  PowderQuality,
  Resort,
  SnotelData,
} from '../../shared/types.ts';
import { cache } from './cache.ts';
import { fetchDailySnowReports } from './nws.ts';
import { fetchAvalancheZones } from './avalanche.ts';

const HEADERS = { 'User-Agent': 'SnowTracker/1.0 (open-source prototype)' };

function stripHtml(html: string | null | undefined): string {
  if (!html) return '';
  return html
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&rsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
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
      publishedAt: pubDate ? new Date(pubDate).toISOString() : new Date().toISOString(),
      excerpt,
    });
  }
  return items;
}

export async function fetchLocalMeteorologistBlogs(): Promise<MeteorologistPost[]> {
  return cache.getOrSet('forecasters:rss-blogs', 30 * 60 * 1000, async () => {
    const feeds: {
      url: string;
      source: string;
      author: string;
      region: MeteorologistPost['region'];
    }[] = [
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

    const results = await Promise.all(
      feeds.map(async (f) => {
        try {
          const res = await fetch(f.url, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) return [];
          const xml = await res.text();
          return parseRssItems(xml, f);
        } catch {
          return [];
        }
      })
    );

    return results.flat().sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  });
}

interface AvySingleProduct {
  author?: string | null;
  bottom_line?: string | null;
  hazard_discussion?: string | null;
  weather_discussion?: string | null;
  published_time?: string | null;
}

export async function fetchAvalancheForecasterBrief(
  resort: Resort
): Promise<AvalancheForecasterBrief | null> {
  // 1. Live European EAWS (SLF Switzerland / Avalanche.report EUREGIO)
  if (resort.eawsRegionId) {
    const zones = await fetchAvalancheZones().then((s) => s.data, () => []);
    const zone = zones.find((z) => z.id === resort.eawsRegionId);
    if (zone) {
      return {
        centerName: zone.center,
        zoneName: zone.name,
        author: null,
        danger: zone.danger,
        dangerLevel: zone.dangerLevel,
        color: zone.color,
        bottomLine: zone.travelAdvice || null,
        weatherDiscussion: zone.weatherSummary || null,
        publishedAt: zone.startDate,
        link: zone.link,
      };
    }
  }

  // 2. US Avalanche.org (NAC)
  if (resort.avyCenterId && resort.avyZoneId) {
    const key = `avy:brief:${resort.avyCenterId}:${resort.avyZoneId}`;
    return cache.getOrSet(key, 20 * 60 * 1000, async () => {
      try {
        const [zones, forecastRes, weatherRes] = await Promise.all([
          fetchAvalancheZones().then((s) => s.data, () => []),
          fetch(
            `https://api.avalanche.org/v2/public/product?type=forecast&center_id=${resort.avyCenterId}&zone_id=${resort.avyZoneId}`,
            { headers: HEADERS, signal: AbortSignal.timeout(8000) }
          ).catch(() => null),
          fetch(
            `https://api.avalanche.org/v2/public/product?type=weather&center_id=${resort.avyCenterId}&zone_id=${resort.avyZoneId}`,
            { headers: HEADERS, signal: AbortSignal.timeout(8000) }
          ).catch(() => null),
        ]);

        const zone = zones.find(
          (z) =>
            z.centerId === resort.avyCenterId &&
            String(z.id) === String(resort.avyZoneId)
        );

        const forecastJson =
          forecastRes && forecastRes.ok
            ? ((await forecastRes.json()) as AvySingleProduct)
            : null;
        const weatherJson =
          weatherRes && weatherRes.ok
            ? ((await weatherRes.json()) as AvySingleProduct)
            : null;

        if (!zone && !forecastJson && !weatherJson) return null;

        const bottomLine =
          stripHtml(forecastJson?.bottom_line) ||
          zone?.travelAdvice ||
          null;
        const weatherDiscussion =
          stripHtml(weatherJson?.weather_discussion) ||
          stripHtml(forecastJson?.weather_discussion) ||
          null;

        return {
          centerName: zone?.center ?? resort.avyCenterId ?? 'Avalanche Center',
          zoneName: zone?.name ?? resort.regionLabel,
          author: forecastJson?.author || weatherJson?.author || null,
          danger: zone?.danger ?? 'see bulletin',
          dangerLevel: zone?.dangerLevel ?? -1,
          color: zone?.color ?? '#64748b',
          bottomLine,
          weatherDiscussion,
          publishedAt:
            weatherJson?.published_time ??
            forecastJson?.published_time ??
            zone?.startDate ??
            null,
          link: zone?.link ?? 'https://avalanche.org/',
        };
      } catch {
        return null;
      }
    });
  }

  // 3. Official National / Regional Avalanche Center Link Fallback (France BERA, Andorra, Japan)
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
      publishedAt: null,
      link: resort.avyFallback.link,
    };
  }

  return null;
}

function buildApexSynthesis(params: {
  resort: Resort;
  totals: { next24hIn: number; next48hIn: number; next5dIn: number; next10dIn: number; next5dMinIn: number; next5dMaxIn: number };
  firstChair: FirstChairBrief;
  powderQuality: PowderQuality;
  confidence: 'High' | 'Medium' | 'Low';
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
  const upperHold = windHolds[0];

  let headline: string;
  if (totals.next5dIn >= 18) {
    headline = `Major storm cycle targeting ${resort.name}: ${totals.next5dIn}" projected over the next 5 days (${powderQuality.label}).`;
  } else if (totals.next5dIn >= 8) {
    headline = `Active powder window ahead for ${resort.name} with ${totals.next5dIn}" expected over 5 days (peak on ${bestDay?.dayName ?? 'mid-week'}).`;
  } else if (totals.next5dIn >= 2) {
    headline = `Light refresher snowfall (${totals.next5dIn}" / 5d) for ${resort.name}; watch surface quality and wind transport.`;
  } else {
    headline = `Mostly dry pattern for ${resort.name} over the next 5 days (${totals.next5dIn}"); ${
      totals.next10dIn >= 6
        ? `longer-range models hint at ${totals.next10dIn}" by Day 10.`
        : 'expect sunny cruiser & groomer conditions.'
    }`;
  }

  const bullets: string[] = [];

  // 1. Storm Timing & Best Day
  if (bestDay && bestDay.snowIn >= 1) {
    bullets.push(
      `Best ski window: ${bestDay.dayName} (${bestDay.date.slice(5)}) leads the week with ~${bestDay.snowIn}" (${bestDay.snowMinIn}"–${bestDay.snowMaxIn}" across models) at ${bestDay.avgSlr}:1 SLR (${bestDay.powderQuality.label}).`
    );
  } else {
    bullets.push(
      `Next 48h stays mostly quiet (${totals.next48hIn}" forecast). Overnight refill (4 PM → 8 AM): ${firstChair.overnightForecastSnowIn}".`
    );
  }

  // 2. Confidence & Snow Level
  const rainDays = daily.slice(0, 5).filter((d) => d.rainIn >= 0.08);
  bullets.push(
    `Model consensus is ${confidence} (${totals.next5dMinIn}"–${totals.next5dMaxIn}" 5-day spread). ${
      rainDays.length > 0
        ? `Watch wet-bulb snow levels near ${rainDays[0].snowLevelAvgFt.toLocaleString()} ft on ${rainDays[0].dayName} — lower elevations may see wet mix.`
        : `Wet-bulb snow levels stay comfortably cold for all-snow accumulation at upper/mid terrain.`
    }`
  );

  // 3. Wind Hold & Ground Truth
  if (upperHold && upperHold.next12hRisk !== 'Low') {
    bullets.push(
      `Wind watch: ${upperHold.zoneName} faces ${upperHold.next12hRisk.toLowerCase()} wind hold risk (peak gusts ${upperHold.peakGust24hMph} mph). ${upperHold.clearingWindow}.`
    );
  } else if (snotel?.currentSnowDepthIn !== null && snotel?.currentSnowDepthIn !== undefined) {
    bullets.push(
      `Ground truth (${snotel.station.name} SNOTEL): ${snotel.currentSnowDepthIn}" base depth${
        snotel.percentOfNormal ? ` (${snotel.percentOfNormal}% of 30-year median SWE)` : ''
      }${
        snotel.overnightGainIn !== null && snotel.overnightGainIn > 0
          ? `, with +${snotel.overnightGainIn}" recorded since 4 PM.`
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

export async function buildLocalForecasterHub(params: {
  resort: Resort;
  totals: { next24hIn: number; next48hIn: number; next5dIn: number; next10dIn: number; next5dMinIn: number; next5dMaxIn: number };
  firstChair: FirstChairBrief;
  powderQuality: PowderQuality;
  confidence: 'High' | 'Medium' | 'Low';
  daily: DailyForecastPoint[];
  windHolds: LiftZoneWindHold[];
  snotel: SnotelData | null;
}): Promise<LocalForecasterHub> {
  const [dailySnowReports, avyBrief, allBlogs] = await Promise.all([
    fetchDailySnowReports().then((s) => s.data, () => []),
    fetchAvalancheForecasterBrief(params.resort),
    fetchLocalMeteorologistBlogs(),
  ]);

  const nwsDiscussion = params.resort.nwsOffice
    ? dailySnowReports.find((r) => r.officeId === params.resort.nwsOffice) ?? null
    : null;

  const localBlogPosts = allBlogs
    .filter(
      (p) =>
        p.region === params.resort.region ||
        p.region === 'north-america'
    )
    .slice(0, 4);

  const apexSynthesis = buildApexSynthesis({
    ...params,
    nwsDiscussion,
  });

  return {
    apexSynthesis,
    nwsDiscussion,
    avalancheBrief: avyBrief,
    localBlogPosts,
  };
}
