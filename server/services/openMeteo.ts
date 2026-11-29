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
import { persistentCache } from './persistentCache.ts';
import {
  buildApexForecast,
  computeConfidence,
  computeDynamicSLR,
  computePowderQuality,
  computeSnowFraction,
  computeWetBulbF,
  findLocalNowIndex,
  round1,
  WEATHER_MODELS,
} from './snowEngine.ts';
import {
  fetchAllSnotelSummaries,
  fetchMultiStationSnapshots,
  fetchSnotelForStation,
} from './snotel.ts';
import {
  fetchDailySnowReports,
  fetchNwsAlertsForPoint,
  fetchWinterAlertsByState,
} from './nws.ts';
import { fetchAvalancheZones } from './avalanche.ts';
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
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt] > 0) {
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok || (res.status !== 429 && res.status < 500)) {
        return res;
      }
      lastRes = res;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastRes) return lastRes;
  throw lastErr ?? new Error('Open-Meteo request failed after retries');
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
  current?: {
    time?: string;
    temperature_2m?: number | null;
    relative_humidity_2m?: number | null;
    wind_speed_10m?: number | null;
    weather_code?: number | null;
  };
  daily?: {
    time: string[];
    [key: string]: (number | null)[] | string[];
  };
}

function extractDailySnowBlend(
  daily: OpenMeteoDailyExtendedResponse['daily'],
  idx: number,
  elevationDeltaFt = 0,
  allFiveModels = false
): {
  blended: number;
  perModel: number[];
  avgTempF: number;
  maxWindMph: number;
  rainIn: number;
  avgSlr: number;
} {
  if (!daily) {
    return { blended: 0, perModel: [], avgTempF: 25, maxWindMph: 10, rainIn: 0, avgSlr: 10 };
  }

  const models = allFiveModels
    ? WEATHER_MODELS.map((m) => ({ id: m.id, weight: m.weight }))
    : [
        { id: 'best_match', weight: 0.4 },
        { id: 'ecmwf_ifs025', weight: 0.35 },
        { id: 'gfs_seamless', weight: 0.25 },
      ];

  const deltaKft = elevationDeltaFt / 1000;
  const tempShiftF = -deltaKft * 3.3;
  const orographicMult = Math.max(0.85, Math.min(1.18, 1 + deltaKft * 0.06));

  let sum = 0;
  let wSum = 0;
  let tempSum = 0;
  let tempW = 0;
  let windMax = 0;
  let rainSum = 0;
  let slrSum = 0;
  const perModel: number[] = [];

  for (const m of models) {
    const sfArr = (daily[`snowfall_sum_${m.id}`] ?? daily.snowfall_sum) as (number | null)[] | undefined;
    const prArr = (daily[`precipitation_sum_${m.id}`] ?? daily.precipitation_sum) as (number | null)[] | undefined;
    const tMaxArr = (daily[`temperature_2m_max_${m.id}`] ?? daily.temperature_2m_max) as (number | null)[] | undefined;
    const tMinArr = (daily[`temperature_2m_min_${m.id}`] ?? daily.temperature_2m_min) as (number | null)[] | undefined;
    const windArr = (daily[`wind_speed_10m_max_${m.id}`] ?? daily.wind_speed_10m_max) as (number | null)[] | undefined;

    const sf = sfArr?.[idx];
    const pr = prArr?.[idx];
    const tMax = tMaxArr?.[idx];
    const tMin = tMinArr?.[idx];
    const wMax = windArr?.[idx];

    if (wMax !== null && wMax !== undefined && wMax > windMax) {
      windMax = wMax;
    }

    const windProxy = (wMax ?? 12) * (1 + Math.max(0, deltaKft) * 0.12);

    if (
      pr !== null &&
      pr !== undefined &&
      tMax !== null &&
      tMax !== undefined &&
      tMin !== null &&
      tMin !== undefined
    ) {
      const avgT = (tMax + tMin) / 2 + tempShiftF;
      const wetBulb = computeWetBulbF(avgT, 78);
      const adjPrecip = pr * orographicMult;
      const slr = computeDynamicSLR(wetBulb, windProxy);
      const frac = computeSnowFraction(wetBulb);
      const slrSnow = adjPrecip * frac * slr;
      const nativeSnow =
        sf !== null && sf !== undefined && elevationDeltaFt === 0 ? sf : slrSnow;
      const blended =
        adjPrecip > 0.01 ? Math.max(0, slrSnow * 0.7 + nativeSnow * 0.3) : 0;

      perModel.push(round1(blended));
      sum += blended * m.weight;
      rainSum += adjPrecip * (1 - frac) * m.weight;
      slrSum += slr * m.weight;
      wSum += m.weight;
      tempSum += avgT * m.weight;
      tempW += m.weight;
    } else if (sf !== null && sf !== undefined) {
      const v = Math.max(0, sf * orographicMult);
      perModel.push(round1(v));
      sum += v * m.weight;
      slrSum += 10 * m.weight;
      wSum += m.weight;
    }
  }

  return {
    blended: wSum > 0 ? round1(sum / wSum) : 0,
    perModel,
    avgTempF: tempW > 0 ? tempSum / tempW : 25,
    maxWindMph: Math.round(windMax || 10),
    rainIn: wSum > 0 ? Math.round((rainSum / wSum) * 100) / 100 : 0,
    avgSlr: wSum > 0 ? round1(slrSum / wSum) : 10,
  };
}

function estimateSummitFromDailyPoint(d: DailyForecastPoint, deltaFt: number): number {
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

function currentLocalIsoFromOffset(utcOffsetSeconds: number): string {
  const shifted = new Date(Date.now() + utcOffsetSeconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate()
  )}T${pad(shifted.getUTCHours())}:00`;
}

function buildTimeline30d(params: {
  resort: Resort;
  queriedElevationFt: number;
  extendedDaily: OpenMeteoDailyExtendedResponse['daily'];
  apexDaily?: DailyForecastPoint[];
  localTimeIso: string;
  snotelChange24hIn: number | null;
  allFiveModels?: boolean;
}): SnowTimeline30d {
  const {
    resort,
    queriedElevationFt,
    extendedDaily,
    apexDaily = [],
    localTimeIso,
    snotelChange24hIn,
    allFiveModels = false,
  } = params;
  const times = extendedDaily?.time ?? [];
  const todayStr = localTimeIso.slice(0, 10);

  const midDeltaFromQueried = resort.midElevationFt - queriedElevationFt;
  const summitDeltaFromQueried = resort.summitElevationFt - queriedElevationFt;
  const summitDeltaFromMid = Math.max(0, resort.summitElevationFt - resort.midElevationFt);

  let todayIdx = times.indexOf(todayStr);
  if (todayIdx < 0) todayIdx = Math.min(14, Math.max(0, times.length - 15));

  const apexByDate = new Map(apexDaily.map((d) => [d.date, d]));

  const past15: SnowTimelineDay[] = [];
  const startPast = Math.max(0, todayIdx - 14);
  for (let i = startPast; i <= todayIdx && i < times.length; i++) {
    const midVal = extractDailySnowBlend(extendedDaily, i, midDeltaFromQueried, allFiveModels).blended;
    const sumVal = Math.max(
      midVal,
      extractDailySnowBlend(extendedDaily, i, summitDeltaFromQueried, allFiveModels).blended
    );
    past15.push({
      date: times[i],
      snowIn: midVal,
      summitSnowIn: sumVal,
    });
  }

  const modeledYesterday = past15.length >= 2 ? past15[past15.length - 2].snowIn : 0;
  const modeledTodaySoFar = past15.length >= 1 ? past15[past15.length - 1].snowIn : 0;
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

  const next15: SnowTimelineDay[] = [];
  for (let i = todayIdx; i < todayIdx + 15 && i < times.length; i++) {
    const date = times[i];
    const apexPt = apexByDate.get(date);
    if (apexPt) {
      const midSnow =
        Math.abs(midDeltaFromQueried) < 100
          ? apexPt.snowIn
          : extractDailySnowBlend(extendedDaily, i, midDeltaFromQueried, allFiveModels).blended;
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
      const midVal = extractDailySnowBlend(extendedDaily, i, midDeltaFromQueried, allFiveModels).blended;
      const sumVal = Math.max(
        midVal,
        extractDailySnowBlend(extendedDaily, i, summitDeltaFromQueried, allFiveModels).blended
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
 * Full hourly Wet-Bulb APEX detail for a single resort (or custom peak).
 */
export async function fetchResortDetail(
  resort: Resort,
  elevationBand: ElevationBand = 'mid'
): Promise<ResortDetailResponse> {
  const queriedElevationFt = getElevationForBand(resort, elevationBand);
  const elevM = Math.round(queriedElevationFt * FT_TO_M);
  const cacheKey = `resort-detail:v4:${resort.id}:${elevationBand}:${resort.lat.toFixed(3)},${resort.lon.toFixed(3)}:${elevM}`;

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
    const next5dIn = round1(dailyPoints.slice(0, 5).reduce((a, d) => a + d.snowIn, 0));
    const next10dIn = round1(dailyPoints.slice(0, 10).reduce((a, d) => a + d.snowIn, 0));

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

async function computeSpotlightLive(): Promise<SpotlightResponse> {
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
}

export async function fetchSpotlight(force = false): Promise<SpotlightResponse> {
  if (force) {
    return persistentCache.forceRefresh('spotlight-v4.json', computeSpotlightLive);
  }
  return persistentCache.getOrRefresh(
    'spotlight-v4.json',
    25 * 60 * 1000,
    24 * 60 * 60 * 1000,
    computeSpotlightLive
  );
}

/**
 * Ultra-fast 1-call 35-resort daily+current 5-model leaderboard builder.
 * Runs in ~3-7s on cold refresh (vs 21s+ previously) and serves from GCS in ~40ms!
 */
async function computeLeaderboardLive(): Promise<ResortLeaderboardItem[]> {
  const allLats = RESORTS.map((r) => r.lat).join(',');
  const allLons = RESORTS.map((r) => r.lon).join(',');
  const allElevs = RESORTS.map((r) => Math.round(r.midElevationFt * FT_TO_M)).join(',');

  const singleBatchUrl =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${allLats}&longitude=${allLons}&elevation=${allElevs}` +
    `&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code` +
    `&daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,weather_code` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
    `&timezone=auto&past_days=14&forecast_days=15&models=${MODELS_PARAM}`;

  const [snotelSummaries, stateAlerts, batchRes] = await Promise.all([
    fetchAllSnotelSummaries(),
    fetchWinterAlertsByState(),
    fetchOpenMeteoWithRetry(singleBatchUrl, 22000),
  ]);

  if (!batchRes.ok) {
    throw new Error(`Open-Meteo daily batch failed (${batchRes.status})`);
  }
  const batchJson = (await batchRes.json()) as
    | OpenMeteoDailyExtendedResponse
    | OpenMeteoDailyExtendedResponse[];
  const payloads = Array.isArray(batchJson) ? batchJson : [batchJson];

  const items: ResortLeaderboardItem[] = [];

  RESORTS.forEach((resort, rIdx) => {
    const payload = payloads[rIdx];
    if (!payload?.daily) return;

    const localTimeIso =
      payload.current?.time ??
      currentLocalIsoFromOffset(payload.utc_offset_seconds ?? -25200);
    const todayStr = localTimeIso.slice(0, 10);
    const times = payload.daily.time ?? [];
    let todayIdx = times.indexOf(todayStr);
    if (todayIdx < 0) todayIdx = Math.min(14, Math.max(0, times.length - 15));

    const snotelEntry = snotelSummaries.get(resort.id);

    const timeline = buildTimeline30d({
      resort,
      queriedElevationFt: resort.midElevationFt,
      extendedDaily: payload.daily,
      localTimeIso,
      snotelChange24hIn: snotelEntry?.change24hIn ?? null,
      allFiveModels: true,
    });

    // Compute per-model 5-day totals for confidence & min/max spread
    const next5Indices = [0, 1, 2, 3, 4]
      .map((off) => todayIdx + off)
      .filter((i) => i < times.length);

    const model5dSums = [0, 0, 0, 0, 0];
    let totalRain5d = 0;
    let maxWind5d = 0;
    let slrWeightedNum = 0;
    let slrWeightedDen = 0;
    let tempSum5d = 0;

    for (const dayIdx of next5Indices) {
      const stats = extractDailySnowBlend(payload.daily, dayIdx, 0, true);
      stats.perModel.forEach((v, mIdx) => {
        if (mIdx < model5dSums.length) model5dSums[mIdx] += v;
      });
      totalRain5d += stats.rainIn;
      if (stats.maxWindMph > maxWind5d) maxWind5d = stats.maxWindMph;
      const w = Math.max(0.05, stats.blended);
      slrWeightedNum += stats.avgSlr * w;
      slrWeightedDen += w;
      tempSum5d += stats.avgTempF;
    }

    const next15 = timeline.next15;
    const snow24hIn = round1(next15[0]?.snowIn ?? 0);
    const snow48hIn = round1((next15[0]?.snowIn ?? 0) + (next15[1]?.snowIn ?? 0));
    const snow72hIn = round1(
      next15.slice(0, 3).reduce((a, d) => a + d.snowIn, 0)
    );
    const snow5dIn = round1(
      next15.slice(0, 5).reduce((a, d) => a + d.snowIn, 0)
    );
    const snow10dIn = round1(
      next15.slice(0, 10).reduce((a, d) => a + d.snowIn, 0)
    );
    const snow15dIn = round1(
      next15.reduce((a, d) => a + d.snowIn, 0)
    );

    const validModelSums = model5dSums.filter((v) => Number.isFinite(v));
    const snow5dMinIn =
      validModelSums.length > 0 ? round1(Math.min(...validModelSums)) : round1(snow5dIn * 0.75);
    const snow5dMaxIn =
      validModelSums.length > 0 ? round1(Math.max(...validModelSums)) : round1(snow5dIn * 1.25);

    const tempNowF = Math.round(payload.current?.temperature_2m ?? 26);
    const rhNow = payload.current?.relative_humidity_2m ?? 75;
    const wetBulbNowF = Math.round(computeWetBulbF(tempNowF, rhNow));
    const windNowMph = Math.round(payload.current?.wind_speed_10m ?? 10);
    const snowLevelNowFt = Math.max(
      0,
      Math.round((resort.midElevationFt + ((wetBulbNowF - 32.5) / 3.3) * 1000) / 100) * 100
    );

    const avgSlr = slrWeightedDen > 0 ? slrWeightedNum / slrWeightedDen : 10;
    const avgTemp = next5Indices.length > 0 ? tempSum5d / next5Indices.length : tempNowF;
    const stAlerts = stateAlerts.get(resort.state) ?? [];

    items.push({
      resort,
      snow24hIn,
      snow48hIn,
      snow72hIn,
      snow5dIn,
      snow10dIn,
      snow15dIn,
      snow5dMinIn,
      snow5dMaxIn,
      overnightRefillIn: round1(snow24hIn * 0.65),
      daily5d: next15.slice(0, 5).map((d) => ({ date: d.date, snowIn: d.snowIn })),
      timeline,
      tempNowF,
      wetBulbNowF,
      windNowMph,
      snowLevelNowFt,
      powderQuality: computePowderQuality({
        snowIn: snow5dIn,
        rainIn: totalRain5d,
        avgSlr,
        maxWindMph: maxWind5d,
        avgTempF: avgTemp,
      }),
      confidence: computeConfidence(validModelSums),
      snotelDepthIn: snotelEntry?.depthIn ?? null,
      snotelChange24hIn: snotelEntry?.change24hIn ?? null,
      snotelPctNormal: snotelEntry?.pctNormal ?? null,
      activeAlertCount: stAlerts.length,
      topAlertEvent: stAlerts[0]?.event ?? null,
    });
  });

  return items.sort((a, b) => b.snow5dIn - a.snow5dIn);
}

export async function fetchLeaderboard(force = false): Promise<ResortLeaderboardItem[]> {
  if (force) {
    return persistentCache.forceRefresh('leaderboard-v4.json', computeLeaderboardLive);
  }
  return persistentCache.getOrRefresh(
    'leaderboard-v4.json',
    25 * 60 * 1000,
    24 * 60 * 60 * 1000,
    computeLeaderboardLive
  );
}

/**
 * Background warmer called by Cloud Scheduler every 30 min so GCS snapshots stay hot 24/7.
 */
export async function refreshAllSnapshots(): Promise<{
  leaderboardCount: number;
  dailySnowCount: number;
  avalancheCount: number;
  spotlightReady: boolean;
}> {
  const [lb, ds, avy] = await Promise.all([
    fetchLeaderboard(true),
    fetchDailySnowReports(true),
    fetchAvalancheZones(true),
  ]);
  // Warm Snowbird vs Palisades spotlight right after so we don't burst Open-Meteo simultaneously
  let spotlightReady = false;
  try {
    await fetchSpotlight(true);
    spotlightReady = true;
  } catch {
    spotlightReady = false;
  }
  return {
    leaderboardCount: lb.length,
    dailySnowCount: ds.length,
    avalancheCount: avy.length,
    spotlightReady,
  };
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
