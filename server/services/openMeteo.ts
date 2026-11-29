import type {
  CustomLocationResult,
  DailyForecastPoint,
  ElevationBand,
  RadarFrame,
  Resort,
  ResortDetailResponse,
  ResortLeaderboardItem,
  SnowTimeline30d,
  SnowTimelineDay,
  SpotlightResponse,
} from '../../shared/types.ts';
import { RESORT_BY_ID, RESORTS } from '../../shared/resorts.ts';
import { cache } from './cache.ts';
import {
  buildApexForecast,
  computeConfidence,
  computeDynamicSLR,
  computePowderQuality,
  computeSnowFraction,
  findLocalNowIndex,
  round1,
  WEATHER_MODELS,
} from './snowEngine.ts';
import {
  fetchAllSnotelSummaries,
  fetchMultiStationSnapshots,
  fetchSnotelForStation,
} from './snotel.ts';
import { fetchNwsAlertsForPoint, fetchWinterAlertsByState } from './nws.ts';
import { buildLocalForecasterHub } from './forecasters.ts';
import {
  computeAspectGuidance,
  computeFirstChairBrief,
  computeLiftWindHolds,
  fetchRoadAccessForResort,
} from './mountainOps.ts';

const FT_TO_M = 0.3048;
const M_TO_FT = 3.28084;

const MODELS_PARAM = WEATHER_MODELS.map((m) => m.id).join(',');
const EXTENDED_MODELS_PARAM = 'best_match,gfs_seamless,ecmwf_ifs025';

async function fetchOpenMeteoWithRetry(url: string, timeoutMs = 20000): Promise<Response> {
  const delays = [0, 800, 2000];
  let lastRes: Response | null = null;
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt] > 0) {
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok || (res.status !== 429 && res.status < 500)) {
      return res;
    }
    lastRes = res;
  }
  return lastRes!;
}

export function getElevationForBand(resort: Resort, band: ElevationBand): number {
  if (band === 'base') return resort.baseElevationFt;
  if (band === 'summit') return resort.summitElevationFt;
  return resort.midElevationFt;
}

interface OpenMeteoResponse {
  latitude: number;
  longitude: number;
  elevation: number;
  timezone: string;
  utc_offset_seconds: number;
  hourly: {
    time: string[];
    [key: string]: (number | null)[] | string[];
  };
}

interface OpenMeteoDailyExtendedResponse {
  utc_offset_seconds?: number;
  daily?: {
    time: string[];
    [key: string]: (number | null)[] | string[];
  };
}

function extractDailySnowBlend(
  daily: OpenMeteoDailyExtendedResponse['daily'],
  idx: number,
  elevationDeltaFt = 0
): number {
  if (!daily) return 0;
  const models = ['best_match', 'ecmwf_ifs025', 'gfs_seamless'];
  const weights = [0.4, 0.35, 0.25];
  let sum = 0;
  let wSum = 0;

  // Lapse rate cooling (~3.3°F per 1,000 ft rise) + modest orographic lift (+6% per 1,000 ft, capped at +18%)
  const deltaKft = elevationDeltaFt / 1000;
  const tempShiftF = -deltaKft * 3.3;
  const orographicMult = Math.max(0.85, Math.min(1.18, 1 + deltaKft * 0.06));
  const windProxyMph = 12 * (1 + Math.max(0, deltaKft) * 0.12);

  for (let m = 0; m < models.length; m++) {
    const key = models[m];
    const sfArr = (daily[`snowfall_sum_${key}`] ?? daily.snowfall_sum) as (number | null)[] | undefined;
    const prArr = (daily[`precipitation_sum_${key}`] ?? daily.precipitation_sum) as (number | null)[] | undefined;
    const tMaxArr = (daily[`temperature_2m_max_${key}`] ?? daily.temperature_2m_max) as (number | null)[] | undefined;
    const tMinArr = (daily[`temperature_2m_min_${key}`] ?? daily.temperature_2m_min) as (number | null)[] | undefined;

    const sf = sfArr?.[idx];
    const pr = prArr?.[idx];
    const tMax = tMaxArr?.[idx];
    const tMin = tMinArr?.[idx];

    if (pr !== null && pr !== undefined && tMax !== null && tMax !== undefined && tMin !== null && tMin !== undefined) {
      const avgT = (tMax + tMin) / 2 + tempShiftF;
      const adjPrecip = pr * orographicMult;
      const slr = computeDynamicSLR(avgT, windProxyMph);
      const frac = computeSnowFraction(avgT);
      const slrSnow = adjPrecip * frac * slr;
      const nativeSnow =
        sf !== null && sf !== undefined && elevationDeltaFt === 0 ? sf : slrSnow;
      const blended =
        adjPrecip > 0.01 ? Math.max(0, slrSnow * 0.65 + nativeSnow * 0.35) : 0;
      sum += blended * weights[m];
      wSum += weights[m];
    } else if (sf !== null && sf !== undefined) {
      sum += Math.max(0, sf * orographicMult) * weights[m];
      wSum += weights[m];
    }
  }

  return wSum > 0 ? round1(sum / wSum) : 0;
}

/**
 * Computes elevation-adjusted daily snowfall from mid-mountain APEX daily points
 * to summit elevation using moist lapse rate + orographic precipitation enhancement.
 */
function estimateSummitFromDailyPoint(
  d: DailyForecastPoint,
  deltaFt: number
): number {
  if (deltaFt <= 50) return d.snowIn;
  const deltaKft = deltaFt / 1000;
  const avgMidTemp = (d.tempHighF + d.tempLowF) / 2;
  const summitTemp = avgMidTemp - deltaKft * 3.3;
  const summitWind = d.windMaxMph * (1 + deltaKft * 0.12);
  const orographicMult = Math.min(1.18, 1 + deltaKft * 0.06);
  const summitPrecip = d.precipIn * orographicMult;

  if (summitPrecip <= 0.005) return d.snowIn;
  const slr = computeDynamicSLR(summitTemp, summitWind);
  const frac = computeSnowFraction(summitTemp);
  const summitSnow = round1(summitPrecip * frac * slr);
  // Blend gently with scaled mid-mtn snow to stay smooth and never dip below mid in colder air
  const scaled = round1(d.snowIn * (1 + Math.min(0.25, deltaKft * 0.12)));
  return round1(Math.max(d.snowIn, summitSnow * 0.65 + scaled * 0.35));
}

function formatLocalTimestampLabel(localTimeIso: string): string {
  const [datePart, timePart] = localTimeIso.split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const hr = Number((timePart ?? '07:00').slice(0, 2));
  const hr12 = hr === 0 ? '12a' : hr === 12 ? '12p' : hr > 12 ? `${hr - 12}p` : `${hr}a`;
  return `${wd} ${d} ${hr12}`;
}

function buildTimeline30d(params: {
  resort: Resort;
  queriedElevationFt: number;
  extendedDaily: OpenMeteoDailyExtendedResponse['daily'];
  apexDaily: DailyForecastPoint[];
  localTimeIso: string;
  snotelChange24hIn: number | null;
}): SnowTimeline30d {
  const {
    resort,
    queriedElevationFt,
    extendedDaily,
    apexDaily,
    localTimeIso,
    snotelChange24hIn,
  } = params;
  const times = extendedDaily?.time ?? [];
  const todayStr = localTimeIso.slice(0, 10);

  const midDeltaFromQueried = resort.midElevationFt - queriedElevationFt;
  const summitDeltaFromQueried = resort.summitElevationFt - queriedElevationFt;
  const summitDeltaFromMid = Math.max(0, resort.summitElevationFt - resort.midElevationFt);

  let todayIdx = times.indexOf(todayStr);
  if (todayIdx < 0) todayIdx = Math.min(14, Math.max(0, times.length - 15));

  const apexByDate = new Map(apexDaily.map((d) => [d.date, d]));

  // Past 15 days: today-14 through today (15 bars)
  const past15: SnowTimelineDay[] = [];
  const startPast = Math.max(0, todayIdx - 14);
  for (let i = startPast; i <= todayIdx && i < times.length; i++) {
    const midVal = extractDailySnowBlend(extendedDaily, i, midDeltaFromQueried);
    const sumVal = Math.max(
      midVal,
      extractDailySnowBlend(extendedDaily, i, summitDeltaFromQueried)
    );
    past15.push({
      date: times[i],
      snowIn: midVal,
      summitSnowIn: sumVal,
    });
  }

  const modeledYesterday =
    past15.length >= 2 ? past15[past15.length - 2].snowIn : 0;
  const modeledTodaySoFar =
    past15.length >= 1 ? past15[past15.length - 1].snowIn : 0;
  const modeledLast24h = round1(Math.max(modeledYesterday, modeledTodaySoFar));

  let last24hIn = modeledLast24h;
  let last24hSource: 'SNOTEL' | 'Modeled' = 'Modeled';

  if (snotelChange24hIn !== null) {
    if (snotelChange24hIn >= 0) {
      last24hIn = round1(snotelChange24hIn);
      last24hSource = 'SNOTEL';
    } else if (modeledLast24h < 1.5) {
      last24hIn = 0;
      last24hSource = 'SNOTEL';
    }
  }

  if (past15.length > 0) {
    const prevSummit = past15[past15.length - 1].summitSnowIn;
    past15[past15.length - 1] = {
      date: past15[past15.length - 1].date,
      snowIn: last24hIn,
      summitSnowIn: Math.max(last24hIn, prevSummit),
    };
  }

  // Next 15 days: today through today+14
  const next15: SnowTimelineDay[] = [];
  for (let i = todayIdx; i < todayIdx + 15 && i < times.length; i++) {
    const date = times[i];
    const apexPt = apexByDate.get(date);
    if (apexPt) {
      const midSnow =
        Math.abs(midDeltaFromQueried) < 100
          ? apexPt.snowIn
          : extractDailySnowBlend(extendedDaily, i, midDeltaFromQueried);
      const summitSnow =
        Math.abs(summitDeltaFromQueried) < 100
          ? Math.max(midSnow, apexPt.snowIn)
          : Math.max(midSnow, estimateSummitFromDailyPoint(apexPt, summitDeltaFromMid));
      next15.push({
        date,
        snowIn: midSnow,
        summitSnowIn: summitSnow,
      });
    } else {
      const midVal = extractDailySnowBlend(extendedDaily, i, midDeltaFromQueried);
      const sumVal = Math.max(
        midVal,
        extractDailySnowBlend(extendedDaily, i, summitDeltaFromQueried)
      );
      next15.push({
        date,
        snowIn: midVal,
        summitSnowIn: sumVal,
      });
    }
  }

  const addDaysIso = (baseIso: string, delta: number): string => {
    const [y, m, d] = baseIso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return dt.toISOString().slice(0, 10);
  };

  if (past15.length < 15) {
    past15.length = 0;
    for (let offset = -14; offset <= 0; offset++) {
      const v = offset === 0 ? last24hIn : 0;
      past15.push({
        date: addDaysIso(todayStr, offset),
        snowIn: v,
        summitSnowIn: v,
      });
    }
  }

  if (next15.length < 15) {
    const existing = new Map(next15.map((d) => [d.date, d]));
    next15.length = 0;
    for (let offset = 0; offset < 15; offset++) {
      const date = addDaysIso(todayStr, offset);
      const ex = existing.get(date);
      if (ex) {
        next15.push(ex);
      } else {
        const apexPt = apexByDate.get(date);
        const midSnow = apexPt?.snowIn ?? 0;
        const summitSnow = apexPt
          ? estimateSummitFromDailyPoint(apexPt, summitDeltaFromMid)
          : 0;
        next15.push({ date, snowIn: midSnow, summitSnowIn: summitSnow });
      }
    }
  }

  return {
    past15,
    next15,
    last24hIn,
    last24hSource,
    last24hTimestamp: formatLocalTimestampLabel(localTimeIso),
    midElevationFt: resort.midElevationFt,
    summitElevationFt: resort.summitElevationFt,
  };
}

/**
 * Fetch detailed 10-day multi-model hourly forecast + 30-day timeline + hourly SNOTEL
 * + multi-station stack + zone wind holds + road access + local meteorologist hub.
 */
export async function fetchResortDetail(
  resort: Resort,
  elevationBand: ElevationBand = 'mid'
): Promise<ResortDetailResponse> {
  const queriedElevationFt = getElevationForBand(resort, elevationBand);
  const elevM = Math.round(queriedElevationFt * FT_TO_M);
  const cacheKey = `resort-detail:v3:${resort.id}:${elevationBand}:${resort.lat.toFixed(3)},${resort.lon.toFixed(3)}:${elevM}`;

  return cache.getOrSet(cacheKey, 15 * 60 * 1000, async () => {
    const hourlyUrl =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${resort.lat}&longitude=${resort.lon}&elevation=${elevM}` +
      `&hourly=temperature_2m,precipitation,snowfall,wind_speed_10m,wind_gusts_10m,wind_direction_10m,freezing_level_height,cloud_cover,relative_humidity_2m,weather_code` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
      `&timezone=auto&forecast_days=10&models=${MODELS_PARAM}`;

    const extendedUrl =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${resort.lat}&longitude=${resort.lon}&elevation=${elevM}` +
      `&daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min` +
      `&temperature_unit=fahrenheit&precipitation_unit=inch` +
      `&timezone=auto&past_days=14&forecast_days=15&models=${EXTENDED_MODELS_PARAM}`;

    const allStations = [
      ...(resort.snotel ? [resort.snotel] : []),
      ...(resort.secondarySnotels ?? []),
    ];

    const [weatherRes, extendedRes, snotel, multiStations, alerts] = await Promise.all([
      fetchOpenMeteoWithRetry(hourlyUrl, 15000),
      fetchOpenMeteoWithRetry(extendedUrl, 12000).catch(() => null),
      resort.snotel ? fetchSnotelForStation(resort.snotel, 30) : Promise.resolve(null),
      allStations.length > 1
        ? fetchMultiStationSnapshots(allStations)
        : Promise.resolve([]),
      resort.country === 'US'
        ? fetchNwsAlertsForPoint(resort.lat, resort.lon)
        : Promise.resolve([]),
    ]);

    if (!weatherRes.ok) {
      throw new Error(`Open-Meteo request failed (${weatherRes.status})`);
    }
    const payload = (await weatherRes.json()) as OpenMeteoResponse;
    const extendedPayload =
      extendedRes && extendedRes.ok
        ? ((await extendedRes.json()) as OpenMeteoDailyExtendedResponse)
        : null;

    const { index: nowIdx, localTimeIso } = findLocalNowIndex(
      payload.hourly.time,
      payload.utc_offset_seconds ?? 0
    );

    const { hourlyPoints, dailyPoints, modelSummaries } = buildApexForecast({
      hourly: payload.hourly,
      queriedElevationFt,
      nowIndex: nowIdx,
    });

    const timeline = buildTimeline30d({
      resort,
      queriedElevationFt,
      extendedDaily: extendedPayload?.daily,
      apexDaily: dailyPoints,
      localTimeIso,
      snotelChange24hIn: snotel?.change24hIn ?? null,
    });

    const currentPt = hourlyPoints[nowIdx] ?? hourlyPoints[0];

    const sumHours = (start: number, count: number) =>
      round1(
        hourlyPoints
          .slice(start, start + count)
          .reduce((acc, h) => acc + h.snowIn, 0)
      );

    const next24hIn = sumHours(nowIdx, 24);
    const next48hIn = sumHours(nowIdx, 48);
    const next72hIn = sumHours(nowIdx, 72);
    const next5dIn = round1(
      dailyPoints.slice(0, 5).reduce((a, d) => a + d.snowIn, 0)
    );
    const next10dIn = round1(
      dailyPoints.slice(0, 10).reduce((a, d) => a + d.snowIn, 0)
    );

    const model5dTotals = modelSummaries
      .filter((m) => m.id !== 'apex')
      .map((m) => m.total5dIn);

    const next5dMinIn =
      model5dTotals.length > 0 ? Math.min(...model5dTotals) : round1(next5dIn * 0.75);
    const next5dMaxIn =
      model5dTotals.length > 0 ? Math.max(...model5dTotals) : round1(next5dIn * 1.25);

    const first5Days = dailyPoints.slice(0, 5);
    const totalRain5d = first5Days.reduce((a, d) => a + d.rainIn, 0);
    const maxWind5d = Math.max(...first5Days.map((d) => d.windMaxMph), 0);
    const weightedSlrNum = first5Days.reduce(
      (a, d) => a + d.avgSlr * Math.max(0.05, d.snowIn),
      0
    );
    const weightedSlrDen = first5Days.reduce(
      (a, d) => a + Math.max(0.05, d.snowIn),
      0
    );
    const avgSlr5d = weightedSlrDen > 0 ? weightedSlrNum / weightedSlrDen : 10;
    const avgTemp5d =
      first5Days.reduce((a, d) => a + (d.tempHighF + d.tempLowF) / 2, 0) /
      Math.max(1, first5Days.length);

    const powderQuality5d = computePowderQuality({
      snowIn: next5dIn,
      rainIn: totalRain5d,
      avgSlr: avgSlr5d,
      maxWindMph: maxWind5d,
      avgTempF: avgTemp5d,
    });
    const confidence5d = computeConfidence(model5dTotals);

    const firstChair = computeFirstChairBrief({
      hourly: hourlyPoints,
      nowIndex: nowIdx,
      resort,
      snotel,
    });

    const windHolds = computeLiftWindHolds({
      resort,
      hourly: hourlyPoints,
      nowIndex: nowIdx,
      queriedElevationFt,
    });

    const aspectGuidance = computeAspectGuidance({
      resort,
      hourly: hourlyPoints,
      nowIndex: nowIdx,
    });

    const totals = {
      next24hIn,
      next48hIn,
      next72hIn,
      next5dIn,
      next10dIn,
      next5dMinIn,
      next5dMaxIn,
    };

    const localForecasters = await buildLocalForecasterHub({
      resort,
      totals,
      firstChair,
      powderQuality: powderQuality5d,
      confidence: confidence5d,
      daily: dailyPoints,
      windHolds,
      snotel,
    });

    const roadAccess = await fetchRoadAccessForResort({
      resort,
      hourly: hourlyPoints,
      nowIndex: nowIdx,
      alerts,
      avyBrief: localForecasters.avalancheBrief,
    });

    return {
      resort,
      elevationBand,
      queriedElevationFt,
      localTimeIso,
      generatedAt: new Date().toISOString(),
      current: {
        tempF: currentPt.tempF,
        wetBulbF: currentPt.wetBulbF,
        windMph: currentPt.windMph,
        windGustMph: currentPt.windGustMph,
        windDirDeg: currentPt.windDirDeg,
        freezingLevelFt: currentPt.freezingLevelFt,
        snowLevelFt: currentPt.snowLevelFt,
        weatherCode: currentPt.weatherCode,
        humidityPct: currentPt.humidityPct,
      },
      totals,
      firstChair,
      windHolds,
      roadAccess,
      aspectGuidance,
      powderQuality5d,
      confidence5d,
      timeline,
      daily: dailyPoints,
      hourly: hourlyPoints.slice(nowIdx, nowIdx + 96),
      models: modelSummaries,
      snotel,
      multiStations,
      alerts,
      localForecasters,
    };
  });
}

export async function fetchSpotlight(): Promise<SpotlightResponse> {
  return cache.getOrSet('spotlight:snowbird-palisades:v2', 10 * 60 * 1000, async () => {
    const snowbirdResort = RESORT_BY_ID.get('snowbird')!;
    const palisadesResort = RESORT_BY_ID.get('palisades-tahoe')!;

    const [snowbird, palisades] = await Promise.all([
      fetchResortDetail(snowbirdResort, 'mid'),
      fetchResortDetail(palisadesResort, 'mid'),
    ]);

    let sbScore = 0;
    let ptScore = 0;
    const reasons: string[] = [];

    if (snowbird.totals.next5dIn > palisades.totals.next5dIn + 1.5) {
      sbScore += 3;
      reasons.push(
        `Snowbird leads 5-day snow (${snowbird.totals.next5dIn}" vs ${palisades.totals.next5dIn}")`
      );
    } else if (palisades.totals.next5dIn > snowbird.totals.next5dIn + 1.5) {
      ptScore += 3;
      reasons.push(
        `Palisades leads 5-day snow (${palisades.totals.next5dIn}" vs ${snowbird.totals.next5dIn}")`
      );
    } else {
      reasons.push(
        `Neck-and-neck 5-day storm totals (Snowbird ${snowbird.totals.next5dIn}" vs Palisades ${palisades.totals.next5dIn}")`
      );
    }

    if (snowbird.powderQuality5d.avgSlr > palisades.powderQuality5d.avgSlr + 1.0) {
      sbScore += 2;
      reasons.push(
        `Drier Wasatch snow quality at Snowbird (${snowbird.powderQuality5d.avgSlr}:1 vs ${palisades.powderQuality5d.avgSlr}:1 SLR)`
      );
    } else if (palisades.powderQuality5d.avgSlr > snowbird.powderQuality5d.avgSlr + 1.0) {
      ptScore += 2;
      reasons.push(
        `Lighter snow density at Palisades (${palisades.powderQuality5d.avgSlr}:1 vs ${snowbird.powderQuality5d.avgSlr}:1 SLR)`
      );
    }

    const sbUpperHold = snowbird.windHolds[0]?.next12hRisk ?? 'Low';
    const ptUpperHold = palisades.windHolds[0]?.next12hRisk ?? 'Low';
    if (sbUpperHold === 'Low' && ptUpperHold !== 'Low') {
      sbScore += 1;
      reasons.push(
        `Calmer ridge winds at Snowbird (Palisades upper lifts face ${ptUpperHold.toLowerCase()} wind hold risk)`
      );
    } else if (ptUpperHold === 'Low' && sbUpperHold !== 'Low') {
      ptScore += 1;
      reasons.push(
        `Calmer ridge winds at Palisades (Snowbird Tram/Hidden Peak faces ${sbUpperHold.toLowerCase()} wind hold risk)`
      );
    }

    const sbPct = snowbird.snotel?.percentOfNormal ?? 0;
    const ptPct = palisades.snotel?.percentOfNormal ?? 0;
    if (sbPct > 0 && ptPct > 0) {
      if (ptPct > sbPct + 15) {
        ptScore += 1;
        reasons.push(`Palisades snowpack is ${ptPct}% of normal vs Snowbird's ${sbPct}%`);
      } else if (sbPct > ptPct + 15) {
        sbScore += 1;
        reasons.push(`Snowbird snowpack is ${sbPct}% of normal vs Palisades' ${ptPct}%`);
      }
    }

    const winnerId: SpotlightResponse['winner']['resortId'] =
      sbScore > ptScore ? 'snowbird' : ptScore > sbScore ? 'palisades-tahoe' : 'tie';

    const headline =
      winnerId === 'snowbird'
        ? 'Strike Mission Call: Snowbird (Wasatch) takes the edge'
        : winnerId === 'palisades-tahoe'
        ? 'Strike Mission Call: Palisades Tahoe (Sierra) takes the edge'
        : 'Too Close to Call: Both Snowbird & Palisades look strong';

    return {
      generatedAt: new Date().toISOString(),
      snowbird,
      palisades,
      winner: {
        resortId: winnerId,
        headline,
        reasons,
      },
    };
  });
}

export async function fetchLeaderboard(): Promise<ResortLeaderboardItem[]> {
  return cache.getOrSet('leaderboard:v3', 30 * 60 * 1000, async () => {
    const chunkSize = 18;
    const chunks: Resort[][] = [];
    for (let i = 0; i < RESORTS.length; i += chunkSize) {
      chunks.push(RESORTS.slice(i, i + chunkSize));
    }

    // Fetch SNOTEL, NWS alerts, and 1 single 35-resort daily extended call in parallel
    const allLats = RESORTS.map((r) => r.lat).join(',');
    const allLons = RESORTS.map((r) => r.lon).join(',');
    const allElevs = RESORTS.map((r) => Math.round(r.midElevationFt * FT_TO_M)).join(',');
    const extendedAllUrl =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${allLats}&longitude=${allLons}&elevation=${allElevs}` +
      `&daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min` +
      `&temperature_unit=fahrenheit&precipitation_unit=inch` +
      `&timezone=auto&past_days=14&forecast_days=15&models=${EXTENDED_MODELS_PARAM}`;

    const [snotelSummaries, stateAlerts, extendedAllRes] = await Promise.all([
      fetchAllSnotelSummaries(),
      fetchWinterAlertsByState(),
      fetchOpenMeteoWithRetry(extendedAllUrl, 18000).catch(() => null),
    ]);

    let extendedByResortId = new Map<string, OpenMeteoDailyExtendedResponse>();
    if (extendedAllRes && extendedAllRes.ok) {
      const extJson = (await extendedAllRes.json()) as
        | OpenMeteoDailyExtendedResponse
        | OpenMeteoDailyExtendedResponse[];
      const extArr = Array.isArray(extJson) ? extJson : [extJson];
      RESORTS.forEach((r, idx) => {
        if (extArr[idx]) extendedByResortId.set(r.id, extArr[idx]);
      });
    }

    // Fetch hourly multi-model chunks sequentially with retry to avoid Open-Meteo 429 burst limits
    const chunkResults: {
      resort: Resort;
      payload: OpenMeteoResponse;
      extended?: OpenMeteoDailyExtendedResponse;
    }[][] = [];

    for (const chunk of chunks) {
      const lats = chunk.map((r) => r.lat).join(',');
      const lons = chunk.map((r) => r.lon).join(',');
      const elevs = chunk.map((r) => Math.round(r.midElevationFt * FT_TO_M)).join(',');

      const hourlyUrl =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${lats}&longitude=${lons}&elevation=${elevs}` +
        `&hourly=temperature_2m,relative_humidity_2m,precipitation,snowfall,wind_speed_10m,wind_gusts_10m,freezing_level_height,weather_code` +
        `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
        `&timezone=auto&forecast_days=10&models=${MODELS_PARAM}`;

      const hourlyRes = await fetchOpenMeteoWithRetry(hourlyUrl, 20000);
      if (!hourlyRes.ok) {
        throw new Error(`Open-Meteo batch failed (${hourlyRes.status})`);
      }
      const hourlyJson = (await hourlyRes.json()) as OpenMeteoResponse | OpenMeteoResponse[];
      const hourlyArr = Array.isArray(hourlyJson) ? hourlyJson : [hourlyJson];

      chunkResults.push(
        chunk.map((resort, idx) => ({
          resort,
          payload: hourlyArr[idx],
          extended: extendedByResortId.get(resort.id),
        }))
      );
    }

    const items: ResortLeaderboardItem[] = [];

    for (const chunkItems of chunkResults) {
      for (const { resort, payload, extended } of chunkItems) {
        if (!payload?.hourly) continue;

        const { index: nowIdx, localTimeIso } = findLocalNowIndex(
          payload.hourly.time,
          payload.utc_offset_seconds ?? 0
        );

        const { hourlyPoints, dailyPoints, modelSummaries } = buildApexForecast({
          hourly: payload.hourly,
          queriedElevationFt: resort.midElevationFt,
          nowIndex: nowIdx,
        });

        const cur = hourlyPoints[nowIdx] ?? hourlyPoints[0];

        const sumH = (count: number) =>
          round1(
            hourlyPoints
              .slice(nowIdx, nowIdx + count)
              .reduce((a, h) => a + h.snowIn, 0)
          );

        const firstChair = computeFirstChairBrief({
          hourly: hourlyPoints,
          nowIndex: nowIdx,
          resort,
          snotel: null,
        });

        const snotelEntry = snotelSummaries.get(resort.id);

        const timeline = buildTimeline30d({
          resort,
          queriedElevationFt: resort.midElevationFt,
          extendedDaily: extended?.daily,
          apexDaily: dailyPoints,
          localTimeIso,
          snotelChange24hIn: snotelEntry?.change24hIn ?? null,
        });

        const snow24hIn = sumH(24);
        const snow48hIn = sumH(48);
        const snow72hIn = sumH(72);
        const snow5dIn = round1(
          dailyPoints.slice(0, 5).reduce((a, d) => a + d.snowIn, 0)
        );
        const snow10dIn = round1(
          dailyPoints.slice(0, 10).reduce((a, d) => a + d.snowIn, 0)
        );
        const snow15dIn = round1(
          timeline.next15.reduce((a, d) => a + d.snowIn, 0)
        );

        const model5dTotals = modelSummaries
          .filter((m) => m.id !== 'apex')
          .map((m) => m.total5dIn);

        const first5 = dailyPoints.slice(0, 5);
        const totalRain5d = first5.reduce((a, d) => a + d.rainIn, 0);
        const maxWind5d = Math.max(...first5.map((d) => d.windMaxMph), 0);
        const slrNum = first5.reduce(
          (a, d) => a + d.avgSlr * Math.max(0.05, d.snowIn),
          0
        );
        const slrDen = first5.reduce((a, d) => a + Math.max(0.05, d.snowIn), 0);
        const avgSlr = slrDen > 0 ? slrNum / slrDen : 10;
        const avgTemp =
          first5.reduce((a, d) => a + (d.tempHighF + d.tempLowF) / 2, 0) /
          Math.max(1, first5.length);

        const stAlerts = stateAlerts.get(resort.state) ?? [];

        items.push({
          resort,
          snow24hIn,
          snow48hIn,
          snow72hIn,
          snow5dIn,
          snow10dIn,
          snow15dIn,
          snow5dMinIn: model5dTotals.length
            ? Math.min(...model5dTotals)
            : round1(snow5dIn * 0.75),
          snow5dMaxIn: model5dTotals.length
            ? Math.max(...model5dTotals)
            : round1(snow5dIn * 1.25),
          overnightRefillIn: firstChair.overnightForecastSnowIn,
          daily5d: first5.map((d) => ({ date: d.date, snowIn: d.snowIn })),
          timeline,
          tempNowF: Math.round(cur.tempF),
          wetBulbNowF: Math.round(cur.wetBulbF),
          windNowMph: Math.round(cur.windMph),
          snowLevelNowFt: cur.snowLevelFt,
          powderQuality: computePowderQuality({
            snowIn: snow5dIn,
            rainIn: totalRain5d,
            avgSlr,
            maxWindMph: maxWind5d,
            avgTempF: avgTemp,
          }),
          confidence: computeConfidence(model5dTotals),
          snotelDepthIn: snotelEntry?.depthIn ?? null,
          snotelChange24hIn: snotelEntry?.change24hIn ?? null,
          snotelPctNormal: snotelEntry?.pctNormal ?? null,
          activeAlertCount: stAlerts.length,
          topAlertEvent: stAlerts[0]?.event ?? null,
        });
      }
    }

    return items.sort((a, b) => b.snow5dIn - a.snow5dIn);
  });
}

export async function geocodeLocation(query: string): Promise<CustomLocationResult[]> {
  if (!query || query.trim().length < 2) return [];
  const q = query.trim();
  return cache.getOrSet(`geo:${q.toLowerCase()}`, 60 * 60 * 1000, async () => {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      q
    )}&count=8&language=en&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: {
        id: number;
        name: string;
        admin1?: string;
        country: string;
        country_code: string;
        latitude: number;
        longitude: number;
        elevation?: number;
      }[];
    };
    return (data.results ?? []).map((r) => ({
      id: `custom-${r.id}`,
      name: r.name,
      admin1: r.admin1,
      country: r.country,
      countryCode: r.country_code,
      lat: r.latitude,
      lon: r.longitude,
      elevationFt: Math.round((r.elevation ?? 1500) * M_TO_FT),
    }));
  });
}

export async function fetchRadarFrames(): Promise<RadarFrame[]> {
  return cache.getOrSet('rainviewer:frames', 5 * 60 * 1000, async () => {
    try {
      const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        host: string;
        radar?: {
          past?: { time: number; path: string }[];
          nowcast?: { time: number; path: string }[];
        };
      };
      const all = [...(data.radar?.past ?? []), ...(data.radar?.nowcast ?? [])];
      return all.map((f) => ({
        time: f.time,
        path: f.path,
        tileUrl: `${data.host}${f.path}/256/{z}/{x}/{y}/6/1_1.png`,
      }));
    } catch {
      return [];
    }
  });
}
