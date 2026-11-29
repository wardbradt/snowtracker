import type {
  CustomLocationResult,
  DailyForecastPoint,
  ElevationBand,
  ElevationBandSummary,
  EnsembleDayProbability,
  EnsembleStormOdds,
  EnsembleSummary,
  RadarFrame,
  Resort,
  ResortDetailResponse,
  ResortLeaderboardItem,
  SnowTimeline30d,
  SnowTimelineDay,
} from '../../shared/types.ts';
import { RESORTS } from '../../shared/resorts.ts';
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
  getDayName,
  getModelProfileForLocation,
  getModelsForProfile,
  isHighResRegionalModel,
  round1,
  type ModelProfile,
} from './snowEngine.ts';
import {
  computeSnotelDailyNewSnowMap,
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

function getModelsParamForProfile(profile: ModelProfile): string {
  return getModelsForProfile(profile)
    .map((m) => m.id)
    .join(',');
}

function getLeaderboardModelsParamForProfile(profile: ModelProfile): string {
  if (profile === 'europe') return 'meteoswiss_icon_seamless,ecmwf_ifs025,icon_seamless';
  if (profile === 'japan') return 'jma_seamless,ecmwf_ifs025,gfs_seamless';
  return 'ncep_nbm_conus,ecmwf_ifs025,gfs_seamless';
}

function getExtendedModelsParamForProfile(profile: ModelProfile): string {
  if (profile === 'europe') return 'meteoswiss_icon_seamless,ecmwf_ifs025,icon_seamless,gfs_seamless';
  if (profile === 'japan') return 'jma_seamless,ecmwf_ifs025,gfs_seamless';
  return 'ncep_nbm_conus,ecmwf_ifs025,gfs_seamless';
}

async function fetchOpenMeteoWithRetry(url: string, timeoutMs = 20000): Promise<Response> {
  const delays = [0, 1200, 3000];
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

interface EnsembleDailyResponse {
  daily?: {
    time: string[];
    [key: string]: (number | null)[] | string[];
  };
}

function percentileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * p));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function summarizeStormMembers(values: number[]): EnsembleStormOdds {
  if (values.length === 0) {
    return {
      meanIn: 0,
      p10In: 0,
      p50In: 0,
      p90In: 0,
      chance2InPct: 0,
      chance6InPct: 0,
      chance12InPct: 0,
      chance24InPct: 0,
    };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const pctAtLeast = (thresh: number) =>
    Math.round((sorted.filter((v) => v >= thresh).length / n) * 100);

  return {
    meanIn: round1(mean),
    p10In: round1(percentileSorted(sorted, 0.1)),
    p50In: round1(percentileSorted(sorted, 0.5)),
    p90In: round1(percentileSorted(sorted, 0.9)),
    chance2InPct: pctAtLeast(2),
    chance6InPct: pctAtLeast(6),
    chance12InPct: pctAtLeast(12),
    chance24InPct: pctAtLeast(24),
  };
}

/**
 * Extracts full 82-member ECMWF ENS + NOAA GEFS probability analytics:
 * - Mean snowfall by date (for Days 11-15 timeline)
 * - Per-day P10/P50/P90 + chance of snow / 2" / 6" / 12"
 * - Member-by-member cumulative 5-day and 10-day storm odds
 */
function parseEnsembleAnalytics(
  ens: EnsembleDailyResponse | undefined,
  orographicFactor = 1.0
): {
  meanByDate: Map<string, number>;
  daily: EnsembleDayProbability[];
  summary: EnsembleSummary | null;
} {
  const meanByDate = new Map<string, number>();
  const dailyOut: EnsembleDayProbability[] = [];
  const daily = ens?.daily;
  if (!daily?.time) return { meanByDate, daily: dailyOut, summary: null };

  const memberKeys = Object.keys(daily).filter((k) =>
    k.startsWith('snowfall_sum')
  );
  if (memberKeys.length === 0) return { meanByDate, daily: dailyOut, summary: null };

  const member5dSums = new Array<number>(memberKeys.length).fill(0);
  const member10dSums = new Array<number>(memberKeys.length).fill(0);
  const memberHasData = new Array<boolean>(memberKeys.length).fill(false);

  for (let i = 0; i < daily.time.length; i++) {
    const vals: number[] = [];
    for (let mIdx = 0; mIdx < memberKeys.length; mIdx++) {
      const arr = daily[memberKeys[mIdx]] as (number | null)[];
      const raw = arr?.[i];
      if (raw !== null && raw !== undefined && Number.isFinite(raw)) {
        const scaled = Math.max(0, raw * orographicFactor);
        vals.push(scaled);
        memberHasData[mIdx] = true;
        if (i < 5) member5dSums[mIdx] += scaled;
        if (i < 10) member10dSums[mIdx] += scaled;
      }
    }
    if (vals.length > 0) {
      const sorted = vals.sort((a, b) => a - b);
      const n = sorted.length;
      const meanRaw = sorted.reduce((a, b) => a + b, 0) / n;
      // Store unscaled mean in meanByDate because buildTimeline30d applies localOrographicFactor itself
      meanByDate.set(daily.time[i], round1(meanRaw / Math.max(0.1, orographicFactor)));
      const pctAtLeast = (t: number) =>
        Math.round((sorted.filter((v) => v >= t).length / n) * 100);

      dailyOut.push({
        date: daily.time[i],
        dayName: getDayName(daily.time[i]),
        memberCount: n,
        meanIn: round1(meanRaw),
        p10In: round1(percentileSorted(sorted, 0.1)),
        p50In: round1(percentileSorted(sorted, 0.5)),
        p90In: round1(percentileSorted(sorted, 0.9)),
        chanceSnowPct: pctAtLeast(0.2),
        chance2InPct: pctAtLeast(2),
        chance6InPct: pctAtLeast(6),
        chance12InPct: pctAtLeast(12),
      });
    }
  }

  const valid5d = member5dSums.filter((_, idx) => memberHasData[idx]);
  const valid10d = member10dSums.filter((_, idx) => memberHasData[idx]);
  const summary: EnsembleSummary | null =
    valid5d.length > 0
      ? {
          memberCount: valid5d.length,
          next5d: summarizeStormMembers(valid5d),
          next10d: summarizeStormMembers(valid10d),
        }
      : null;

  return { meanByDate, daily: dailyOut, summary };
}

function parseEnsembleMeanByDate(
  ens: EnsembleDailyResponse | undefined
): Map<string, number> {
  return parseEnsembleAnalytics(ens, 1.0).meanByDate;
}

function extractDailySnowBlend(
  daily: OpenMeteoDailyExtendedResponse['daily'],
  idx: number,
  elevationDeltaFt = 0,
  allFiveModels = false,
  profile: ModelProfile = 'north-america'
): {
  blended: number;
  perModel: number[];
  perModelById: Partial<Record<string, number>>;
  nbmSnow: number | null;
  globalSnow: number | null;
  avgTempF: number;
  maxWindMph: number;
  rainIn: number;
  avgSlr: number;
} {
  if (!daily) {
    return {
      blended: 0,
      perModel: [],
      perModelById: {},
      nbmSnow: null,
      globalSnow: null,
      avgTempF: 25,
      maxWindMph: 10,
      rainIn: 0,
      avgSlr: 10,
    };
  }

  const profileModels = getModelsForProfile(profile);
  const models = allFiveModels
    ? profileModels.map((m) => ({ id: m.id, weight: m.weight }))
    : profile === 'europe'
    ? [
        { id: 'meteoswiss_icon_seamless' as const, weight: 0.36 },
        { id: 'ecmwf_ifs025' as const, weight: 0.28 },
        { id: 'icon_seamless' as const, weight: 0.22 },
        { id: 'gfs_seamless' as const, weight: 0.14 },
      ]
    : profile === 'japan'
    ? [
        { id: 'jma_seamless' as const, weight: 0.45 },
        { id: 'ecmwf_ifs025' as const, weight: 0.32 },
        { id: 'gfs_seamless' as const, weight: 0.23 },
      ]
    : [
        { id: 'ncep_nbm_conus' as const, weight: 0.50 },
        { id: 'ecmwf_ifs025' as const, weight: 0.28 },
        { id: 'gfs_seamless' as const, weight: 0.22 },
      ];

  const deltaKft = elevationDeltaFt / 1000;
  const tempShiftF = -deltaKft * 3.3;
  const orographicMult = Math.max(0.85, Math.min(1.20, 1 + deltaKft * 0.08));

  let sum = 0;
  let wSum = 0;
  let tempSum = 0;
  let tempW = 0;
  let windMax = 0;
  let rainSum = 0;
  let slrSum = 0;
  let nbmSnow: number | null = null;
  let globalSum = 0;
  let globalCount = 0;
  const perModel: number[] = [];
  const perModelById: Partial<Record<string, number>> = {};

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
        sf !== null && sf !== undefined
          ? Math.max(0, sf * orographicMult)
          : slrSnow;

      // Trust NOAA NBM 2.5km native snowfall heavily (85%), high-res Alpine/Japan regional
      // models at 65% native + 35% wet-bulb SLR, and coarse global models at 45% native + 55% SLR.
      const blended =
        m.id === 'ncep_nbm_conus'
          ? Math.max(0, nativeSnow * 0.85 + slrSnow * 0.15)
          : isHighResRegionalModel(m.id)
          ? adjPrecip > 0.01
            ? Math.max(0, nativeSnow * 0.65 + slrSnow * 0.35)
            : 0
          : adjPrecip > 0.01
          ? Math.max(0, slrSnow * 0.55 + nativeSnow * 0.45)
          : 0;

      if (m.id === 'ncep_nbm_conus' || isHighResRegionalModel(m.id)) {
        nbmSnow = nbmSnow === null ? round1(blended) : round1((nbmSnow + blended) / 2);
      } else {
        globalSum += blended;
        globalCount++;
      }

      const roundedBlended = round1(blended);
      perModel.push(roundedBlended);
      perModelById[m.id] = roundedBlended;
      sum += blended * m.weight;
      rainSum += adjPrecip * (1 - frac) * m.weight;
      slrSum += slr * m.weight;
      wSum += m.weight;
      tempSum += avgT * m.weight;
      tempW += m.weight;
    } else if (sf !== null && sf !== undefined) {
      const v = Math.max(0, sf * orographicMult);
      if (m.id === 'ncep_nbm_conus' || isHighResRegionalModel(m.id)) {
        nbmSnow = nbmSnow === null ? round1(v) : round1((nbmSnow + v) / 2);
      } else {
        globalSum += v;
        globalCount++;
      }
      const roundedV = round1(v);
      perModel.push(roundedV);
      perModelById[m.id] = roundedV;
      sum += v * m.weight;
      slrSum += 10 * m.weight;
      wSum += m.weight;
    }
  }

  return {
    blended: wSum > 0 ? round1(sum / wSum) : 0,
    perModel,
    perModelById,
    nbmSnow,
    globalSnow: globalCount > 0 ? round1(globalSum / globalCount) : null,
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
  const orographicMult = Math.min(1.2, 1 + deltaKft * 0.08);
  const summitPrecip = d.precipIn * orographicMult;

  if (summitPrecip <= 0.005) return d.snowIn;
  const slr = computeDynamicSLR(summitTemp, summitWind);
  const frac = computeSnowFraction(summitTemp);
  const summitSnow = round1(summitPrecip * frac * slr);
  const scaled = round1(d.snowIn * (1 + Math.min(0.28, deltaKft * 0.14)));
  return round1(Math.max(d.snowIn, summitSnow * 0.55 + scaled * 0.45));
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
  ensembleMeanByDate?: Map<string, number>;
  snotelDailyNewSnow?: Map<string, number>;
  snotelSwe24hIn?: number | null;
  localTimeIso: string;
  allFiveModels?: boolean;
  profile?: ModelProfile;
}): SnowTimeline30d {
  const {
    resort,
    queriedElevationFt,
    extendedDaily,
    apexDaily = [],
    ensembleMeanByDate,
    snotelDailyNewSnow,
    snotelSwe24hIn = null,
    localTimeIso,
    allFiveModels = false,
    profile = getModelProfileForLocation(resort),
  } = params;
  const times = extendedDaily?.time ?? [];
  const todayStr = localTimeIso.slice(0, 10);

  const midDeltaFromQueried = resort.midElevationFt - queriedElevationFt;
  const summitDeltaFromQueried = resort.summitElevationFt - queriedElevationFt;
  const summitDeltaFromMid = Math.max(0, resort.summitElevationFt - resort.midElevationFt);
  const summitMult = 1 + Math.min(0.28, (summitDeltaFromMid / 1000) * 0.14);

  let todayIdx = times.indexOf(todayStr);
  if (todayIdx < 0) todayIdx = Math.min(14, Math.max(0, times.length - 15));

  const apexByDate = new Map(apexDaily.map((d) => [d.date, d]));

  // Compute local mountain high-res-vs-global orographic ratio over Days 1-10
  // so Days 11-15 Ensemble Means preserve canyon/ridge terrain scaling!
  let nbm10dSum = 0;
  let global10dSum = 0;
  for (let i = todayIdx; i < Math.min(times.length, todayIdx + 10); i++) {
    const st = extractDailySnowBlend(extendedDaily, i, midDeltaFromQueried, allFiveModels, profile);
    if (st.nbmSnow !== null && st.globalSnow !== null) {
      nbm10dSum += st.nbmSnow;
      global10dSum += st.globalSnow;
    }
  }
  const localOrographicFactor =
    global10dSum >= 1.5
      ? Math.max(0.85, Math.min(2.0, nbm10dSum / global10dSum))
      : 1.15;

  // Past 15 days: anchor to compaction-free SNOTEL SWE daily snowfall when available!
  const past15: SnowTimelineDay[] = [];
  const startPast = Math.max(0, todayIdx - 14);
  for (let i = startPast; i <= todayIdx && i < times.length; i++) {
    const date = times[i];
    const snotelVal = snotelDailyNewSnow?.get(date);
    if (snotelVal !== undefined) {
      past15.push({
        date,
        snowIn: snotelVal,
        summitSnowIn: round1(snotelVal * summitMult),
      });
    } else {
      const midVal = extractDailySnowBlend(
        extendedDaily,
        i,
        midDeltaFromQueried,
        allFiveModels,
        profile
      ).blended;
      const sumVal = Math.max(
        midVal,
        extractDailySnowBlend(extendedDaily, i, summitDeltaFromQueried, allFiveModels, profile).blended
      );
      past15.push({
        date,
        snowIn: midVal,
        summitSnowIn: sumVal,
      });
    }
  }

  // Last 24h anchor: compaction-free SNOTEL SWE gain (or modeled fallback)
  const modeledYesterday = past15.length >= 2 ? past15[past15.length - 2].snowIn : 0;
  const modeledTodaySoFar = past15.length >= 1 ? past15[past15.length - 1].snowIn : 0;
  const modeledLast24h = round1(Math.max(modeledYesterday, modeledTodaySoFar));

  let last24hIn = modeledLast24h;
  let last24hSource: 'SNOTEL' | 'Modeled' = 'Modeled';

  if (snotelSwe24hIn !== null) {
    last24hIn = round1(Math.max(0, snotelSwe24hIn));
    last24hSource = 'SNOTEL';
  }

  if (past15.length > 0) {
    past15[past15.length - 1] = {
      date: past15[past15.length - 1].date,
      snowIn: last24hIn,
      summitSnowIn: round1(last24hIn * summitMult),
    };
  }

  // Next 15 days:
  // - Days 1-10: Regional High-Res + Global Multi-Model (APEX Blend)
  // - Days 11-15: 82-Member ECMWF ENS + GEFS Ensemble Mean scaled by local orographic factor!
  const next15: SnowTimelineDay[] = [];
  for (let offset = 0; offset < 15; offset++) {
    const i = todayIdx + offset;
    if (i >= times.length) break;
    const date = times[i];

    if (offset >= 10 && ensembleMeanByDate?.has(date)) {
      const ensRaw = ensembleMeanByDate.get(date)!;
      const ensCalibrated = round1(ensRaw * localOrographicFactor);
      const detVal = extractDailySnowBlend(
        extendedDaily,
        i,
        midDeltaFromQueried,
        allFiveModels,
        profile
      ).blended;
      // 75% 82-member Ensemble Mean + 25% deterministic keeps storm signals while removing phantom spikes
      const midSnow = round1(ensCalibrated * 0.75 + detVal * 0.25);
      next15.push({
        date,
        snowIn: midSnow,
        summitSnowIn: round1(midSnow * summitMult),
      });
      continue;
    }

    const apexPt = apexByDate.get(date);
    if (apexPt) {
      const midSnow =
        Math.abs(midDeltaFromQueried) < 100
          ? apexPt.snowIn
          : extractDailySnowBlend(extendedDaily, i, midDeltaFromQueried, allFiveModels, profile).blended;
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
      const midVal = extractDailySnowBlend(
        extendedDaily,
        i,
        midDeltaFromQueried,
        allFiveModels,
        profile
      ).blended;
      const sumVal = Math.max(
        midVal,
        extractDailySnowBlend(extendedDaily, i, summitDeltaFromQueried, allFiveModels, profile).blended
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
        summitSnowIn: round1(v * summitMult),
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
 * Full hourly Wet-Bulb APEX detail (NBM 2.5km + Euro + GFS + GEM + ICON + 82-member Ensemble Days 11-15)
 */
export async function fetchResortDetail(
  resort: Resort,
  elevationBand: ElevationBand = 'mid'
): Promise<ResortDetailResponse> {
  const queriedElevationFt = getElevationForBand(resort, elevationBand);
  const elevM = Math.round(queriedElevationFt * FT_TO_M);
  const profile = getModelProfileForLocation(resort);
  const modelsParam = getModelsParamForProfile(profile);
  const extendedModelsParam = getExtendedModelsParamForProfile(profile);
  const cacheKey = `resort-detail:v8:${resort.id}:${elevationBand}:${resort.lat.toFixed(3)},${resort.lon.toFixed(3)}:${elevM}`;

  return cache.getOrSet(cacheKey, 15 * 60 * 1000, async () => {
    const hourlyUrl =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${resort.lat}&longitude=${resort.lon}&elevation=${elevM}` +
      `&hourly=temperature_2m,precipitation,precipitation_probability,snowfall,wind_speed_10m,wind_gusts_10m,wind_direction_10m,freezing_level_height,cloud_cover,relative_humidity_2m,weather_code` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
      `&timezone=auto&forecast_days=10&models=${modelsParam}`;

    const extendedUrl =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${resort.lat}&longitude=${resort.lon}&elevation=${elevM}` +
      `&daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min` +
      `&temperature_unit=fahrenheit&precipitation_unit=inch` +
      `&timezone=auto&past_days=14&forecast_days=15&models=${extendedModelsParam}`;

    const ensembleUrl =
      `https://ensemble-api.open-meteo.com/v1/ensemble` +
      `?latitude=${resort.lat}&longitude=${resort.lon}&elevation=${elevM}` +
      `&daily=snowfall_sum&precipitation_unit=inch&timezone=auto&forecast_days=15&models=ecmwf_ifs025,gfs_seamless`;

    const allStations = [
      ...(resort.snotel ? [resort.snotel] : []),
      ...(resort.secondarySnotels ?? []),
    ];

    const [weatherRes, extendedRes, ensembleRes, snotel, multiStations, alerts] =
      await Promise.all([
        fetchOpenMeteoWithRetry(hourlyUrl, 15000),
        fetchOpenMeteoWithRetry(extendedUrl, 12000).catch(() => null),
        fetchOpenMeteoWithRetry(ensembleUrl, 12000).catch(() => null),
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
    const ensemblePayload =
      ensembleRes && ensembleRes.ok
        ? ((await ensembleRes.json()) as EnsembleDailyResponse)
        : undefined;

    const { index: nowIdx, localTimeIso } = findLocalNowIndex(
      payload.hourly.time,
      payload.utc_offset_seconds ?? 0
    );

    const { hourlyPoints, dailyPoints, modelSummaries } = buildApexForecast({
      hourly: payload.hourly,
      queriedElevationFt,
      nowIndex: nowIdx,
      profile,
    });

    const snotelDailyNewSnow = snotel
      ? computeSnotelDailyNewSnowMap(snotel.history)
      : undefined;
    const latestSnotelDate = snotel?.history[snotel.history.length - 1]?.date;
    const snotelSwe24hIn =
      latestSnotelDate && snotelDailyNewSnow
        ? (snotelDailyNewSnow.get(latestSnotelDate) ?? null)
        : null;

    // Estimate local orographic scaling between high-res APEX 10d and raw ensemble 10d
    const rawEnsAnalytics = parseEnsembleAnalytics(ensemblePayload, 1.0);
    const ens10dRawSum = rawEnsAnalytics.daily
      .slice(0, 10)
      .reduce((acc, d) => acc + d.meanIn, 0);
    const apex10dSum = dailyPoints.slice(0, 10).reduce((a, d) => a + d.snowIn, 0);
    const detailOrographicFactor =
      ens10dRawSum >= 1.5
        ? Math.max(0.85, Math.min(2.0, apex10dSum / ens10dRawSum))
        : 1.1;
    const ensAnalytics = parseEnsembleAnalytics(ensemblePayload, detailOrographicFactor);

    const timeline = buildTimeline30d({
      resort,
      queriedElevationFt,
      extendedDaily: extendedPayload?.daily,
      apexDaily: dailyPoints,
      ensembleMeanByDate: rawEnsAnalytics.meanByDate,
      snotelDailyNewSnow,
      snotelSwe24hIn,
      localTimeIso,
      profile,
    });

    const currentPt = hourlyPoints[nowIdx] ?? hourlyPoints[0];

    // Compute side-by-side Base / Mid / Summit elevation comparison without extra API calls
    const extTimes = extendedPayload?.daily?.time ?? [];
    const todayStr = localTimeIso.slice(0, 10);
    let extTodayIdx = extTimes.indexOf(todayStr);
    if (extTodayIdx < 0) extTodayIdx = Math.min(14, Math.max(0, extTimes.length - 15));

    const computeBandSummary = (
      b: ElevationBand,
      label: string,
      elevFt: number
    ): ElevationBandSummary => {
      const deltaFt = elevFt - queriedElevationFt;
      const tempShift = -(deltaFt / 1000) * 3.3;
      const tempNowF = round1(currentPt.tempF + tempShift);
      const wetBulbNowF = computeWetBulbF(tempNowF, currentPt.humidityPct);

      if (b === elevationBand) {
        const s5 = round1(dailyPoints.slice(0, 5).reduce((a, d) => a + d.snowIn, 0));
        const s10 = round1(dailyPoints.slice(0, 10).reduce((a, d) => a + d.snowIn, 0));
        const s15 = round1(
          s10 +
            timeline.next15.slice(10, 15).reduce((a, d) => {
              const baseRatio = b === 'summit' ? (d.summitSnowIn ?? d.snowIn) : d.snowIn;
              return a + baseRatio;
            }, 0)
        );
        return { band: b, label, elevationFt: elevFt, tempNowF, wetBulbNowF, snow5dIn: s5, snow10dIn: s10, snow15dIn: s15 };
      }

      if (extendedPayload?.daily && extTimes.length > extTodayIdx) {
        let s5 = 0;
        let s10 = 0;
        let s15 = 0;
        for (let off = 0; off < 15; off++) {
          const i = extTodayIdx + off;
          if (i >= extTimes.length) break;
          const v =
            off >= 10 && timeline.next15[off]
              ? b === 'summit'
                ? timeline.next15[off].summitSnowIn
                : b === 'base'
                ? round1(timeline.next15[off].snowIn * Math.max(0.55, 1 + (deltaFt / 1000) * 0.12))
                : timeline.next15[off].snowIn
              : extractDailySnowBlend(extendedPayload.daily, i, deltaFt, false, profile).blended;
          if (off < 5) s5 += v;
          if (off < 10) s10 += v;
          s15 += v;
        }
        return {
          band: b,
          label,
          elevationFt: elevFt,
          tempNowF,
          wetBulbNowF,
          snow5dIn: round1(s5),
          snow10dIn: round1(s10),
          snow15dIn: round1(s15),
        };
      }

      // Fallback from timeline mid/summit
      const scale = b === 'summit' ? 1.15 : b === 'base' ? 0.8 : 1.0;
      const s5 = round1(dailyPoints.slice(0, 5).reduce((a, d) => a + d.snowIn, 0) * scale);
      const s10 = round1(dailyPoints.slice(0, 10).reduce((a, d) => a + d.snowIn, 0) * scale);
      const s15 = round1(timeline.next15.reduce((a, d) => a + d.snowIn, 0) * scale);
      return { band: b, label, elevationFt: elevFt, tempNowF, wetBulbNowF, snow5dIn: s5, snow10dIn: s10, snow15dIn: s15 };
    };

    const elevationComparison: ElevationBandSummary[] = [
      computeBandSummary('base', 'Base', resort.baseElevationFt),
      computeBandSummary('mid', 'Mid-Mtn', resort.midElevationFt),
      computeBandSummary('summit', 'Summit', resort.summitElevationFt),
    ];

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
    const next15dIn = round1(
      next10dIn +
        timeline.next15.slice(10, 15).reduce((a, d) => {
          const val = elevationBand === 'summit' ? (d.summitSnowIn ?? d.snowIn) : d.snowIn;
          return a + val;
        }, 0)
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
      next15dIn,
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
      ensembleDaily: ensAnalytics.daily,
      ensembleSummary: ensAnalytics.summary,
      elevationComparison,
      snotel,
      multiStations,
      alerts,
      localForecasters,
    };
  });
}

/**
 * APEX v3 Leaderboard Builder:
 * - NOAA NBM 2.5km (45%) + Euro + GFS + GEM + ICON (chunked multi-location calls)
 * - 82-Member ECMWF ENS + GEFS Ensemble API for Days 11-15
 * - Compaction-free USDA SNOTEL SWE daily snowfall for Past 15d & Last 24h
 */
async function computeLeaderboardLive(): Promise<ResortLeaderboardItem[]> {
  const CHUNK_SIZE = 30;
  interface ProfileChunk {
    profile: ModelProfile;
    resorts: Resort[];
  }
  const byProfile = new Map<ModelProfile, Resort[]>();
  for (const r of RESORTS) {
    const p = getModelProfileForLocation(r);
    const list = byProfile.get(p);
    if (list) list.push(r);
    else byProfile.set(p, [r]);
  }
  const profileChunks: ProfileChunk[] = [];
  for (const [profile, list] of byProfile.entries()) {
    for (let i = 0; i < list.length; i += CHUNK_SIZE) {
      profileChunks.push({ profile, resorts: list.slice(i, i + CHUNK_SIZE) });
    }
  }

  const fetchDailyChunk = async (
    chunk: ProfileChunk
  ): Promise<OpenMeteoDailyExtendedResponse[]> => {
    const lats = chunk.resorts.map((r) => r.lat).join(',');
    const lons = chunk.resorts.map((r) => r.lon).join(',');
    const elevs = chunk.resorts.map((r) => Math.round(r.midElevationFt * FT_TO_M)).join(',');
    const modelsParam = getLeaderboardModelsParamForProfile(chunk.profile);
    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${lats}&longitude=${lons}&elevation=${elevs}` +
      `&current=temperature_2m,relative_humidity_2m,wind_speed_10m` +
      `&daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min,wind_speed_10m_max` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
      `&timezone=auto&past_days=14&forecast_days=15&models=${modelsParam}`;
    const res = await fetchOpenMeteoWithRetry(url, 22000);
    if (!res.ok) {
      throw new Error(`Open-Meteo daily batch failed (${res.status})`);
    }
    const json = (await res.json()) as
      | OpenMeteoDailyExtendedResponse
      | OpenMeteoDailyExtendedResponse[];
    return Array.isArray(json) ? json : [json];
  };

  const fetchEnsembleChunk = async (
    chunk: ProfileChunk
  ): Promise<(EnsembleDailyResponse | undefined)[]> => {
    const lats = chunk.resorts.map((r) => r.lat).join(',');
    const lons = chunk.resorts.map((r) => r.lon).join(',');
    const elevs = chunk.resorts.map((r) => Math.round(r.midElevationFt * FT_TO_M)).join(',');
    // Use 31-member GEFS ensemble for the 78-resort leaderboard to stay well inside Open-Meteo's
    // per-minute budget (individual Resort Detail still queries full 82-member ECMWF+GEFS).
    const url =
      `https://ensemble-api.open-meteo.com/v1/ensemble` +
      `?latitude=${lats}&longitude=${lons}&elevation=${elevs}` +
      `&daily=snowfall_sum&precipitation_unit=inch&timezone=auto&forecast_days=15&models=gfs_seamless`;
    const res = await fetchOpenMeteoWithRetry(url, 18000).catch(() => null);
    if (!res || !res.ok) return chunk.resorts.map(() => undefined);
    const json = (await res.json()) as EnsembleDailyResponse | EnsembleDailyResponse[];
    return Array.isArray(json) ? json : [json];
  };

  const fetchAllDailyChunks = async () => {
    const out = new Map<string, OpenMeteoDailyExtendedResponse>();
    for (let i = 0; i < profileChunks.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 300));
      const chunk = profileChunks[i];
      const results = await fetchDailyChunk(chunk);
      chunk.resorts.forEach((resort, idx) => {
        if (results[idx]) out.set(resort.id, results[idx]);
      });
    }
    return out;
  };

  const fetchAllEnsembleChunks = async () => {
    const out = new Map<string, EnsembleDailyResponse | undefined>();
    for (let i = 0; i < profileChunks.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 300));
      const chunk = profileChunks[i];
      const results = await fetchEnsembleChunk(chunk);
      chunk.resorts.forEach((resort, idx) => {
        out.set(resort.id, results[idx]);
      });
    }
    return out;
  };

  // Run daily chunks BEFORE ensemble chunks so the core leaderboard never competes with ensemble
  // for Open-Meteo's per-minute burst limit.
  const [snotelSummaries, stateAlerts, payloadsById] = await Promise.all([
    fetchAllSnotelSummaries(),
    fetchWinterAlertsByState(),
    fetchAllDailyChunks(),
  ]);
  const ensById = await fetchAllEnsembleChunks().catch(
    () => new Map<string, EnsembleDailyResponse | undefined>()
  );

  const items: ResortLeaderboardItem[] = [];

  RESORTS.forEach((resort) => {
    const payload = payloadsById.get(resort.id);
    if (!payload?.daily) return;
    const profile = getModelProfileForLocation(resort);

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
      ensembleMeanByDate: parseEnsembleMeanByDate(ensById.get(resort.id)),
      snotelDailyNewSnow: snotelEntry?.dailyNewSnowByDate,
      snotelSwe24hIn: snotelEntry?.sweNewSnow24hIn ?? null,
      localTimeIso,
      allFiveModels: false,
      profile,
    });

    const next5Indices = [0, 1, 2, 3, 4]
      .map((off) => todayIdx + off)
      .filter((i) => i < times.length);

    const model5dSums = new Map<string, number>();
    const model5dCounts = new Map<string, number>();
    let totalRain5d = 0;
    let maxWind5d = 0;
    let slrWeightedNum = 0;
    let slrWeightedDen = 0;
    let tempSum5d = 0;

    for (const dayIdx of next5Indices) {
      const stats = extractDailySnowBlend(payload.daily, dayIdx, 0, false, profile);
      for (const [mId, val] of Object.entries(stats.perModelById)) {
        if (val !== undefined && Number.isFinite(val)) {
          model5dSums.set(mId, (model5dSums.get(mId) ?? 0) + val);
          model5dCounts.set(mId, (model5dCounts.get(mId) ?? 0) + 1);
        }
      }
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
    const snow72hIn = round1(next15.slice(0, 3).reduce((a, d) => a + d.snowIn, 0));
    const snow5dIn = round1(next15.slice(0, 5).reduce((a, d) => a + d.snowIn, 0));
    const snow10dIn = round1(next15.slice(0, 10).reduce((a, d) => a + d.snowIn, 0));
    const snow15dIn = round1(next15.reduce((a, d) => a + d.snowIn, 0));
    const snow5dSummitIn = round1(next15.slice(0, 5).reduce((a, d) => a + (d.summitSnowIn ?? d.snowIn), 0));
    const snow10dSummitIn = round1(next15.slice(0, 10).reduce((a, d) => a + (d.summitSnowIn ?? d.snowIn), 0));
    const snow15dSummitIn = round1(next15.reduce((a, d) => a + (d.summitSnowIn ?? d.snowIn), 0));
    const seasonSnowIn = snotelEntry?.seasonSnowIn ?? null;
    const past15dSnowIn = Math.round(
      timeline.past15.reduce((a, d) => a + d.snowIn, 0)
    );

    const validModelSums = Array.from(model5dSums.entries())
      .filter(([mId, v]) => (model5dCounts.get(mId) ?? 0) >= 3 && Number.isFinite(v))
      .map(([, v]) => v);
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
    const stAlerts = resort.country === 'US' ? (stateAlerts.get(resort.state) ?? []) : [];

    items.push({
      resort,
      snow24hIn,
      snow48hIn,
      snow72hIn,
      snow5dIn,
      snow10dIn,
      snow15dIn,
      snow5dSummitIn,
      snow10dSummitIn,
      snow15dSummitIn,
      seasonSnowIn,
      past15dSnowIn,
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
      snotelChange24hIn: snotelEntry?.sweNewSnow24hIn ?? snotelEntry?.change24hIn ?? null,
      snotelPctNormal: snotelEntry?.pctNormal ?? null,
      activeAlertCount: stAlerts.length,
      topAlertEvent: stAlerts[0]?.event ?? null,
    });
  });

  return items.sort((a, b) => b.snow5dIn - a.snow5dIn);
}

export async function fetchLeaderboard(force = false): Promise<ResortLeaderboardItem[]> {
  if (force) {
    return persistentCache.forceRefresh('leaderboard-v9.json', computeLeaderboardLive);
  }
  return persistentCache.getOrRefresh(
    'leaderboard-v9.json',
    25 * 60 * 1000,
    24 * 60 * 60 * 1000,
    computeLeaderboardLive
  );
}

export async function refreshAllSnapshots(): Promise<{
  leaderboardCount: number;
  dailySnowCount: number;
  avalancheCount: number;
}> {
  const [lb, ds, avy] = await Promise.all([
    fetchLeaderboard(true),
    fetchDailySnowReports(true),
    fetchAvalancheZones(true),
  ]);
  return {
    leaderboardCount: lb.length,
    dailySnowCount: ds.length,
    avalancheCount: avy.length,
  };
}

export async function fetchPointElevation(lat: number, lon: number): Promise<number> {
  const key = `elev:${lat.toFixed(3)},${lon.toFixed(3)}`;
  return cache.getOrSet(key, 24 * 60 * 60 * 1000, async () => {
    try {
      const url = `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(
        4
      )}&longitude=${lon.toFixed(4)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return 7500;
      const data = (await res.json()) as { elevation?: number[] };
      const elevM = data.elevation?.[0];
      if (typeof elevM === 'number' && Number.isFinite(elevM)) {
        return Math.max(0, Math.round(elevM * M_TO_FT));
      }
      return 7500;
    } catch {
      return 7500;
    }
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
        tileUrl: `${data.host}${f.path}/512/{z}/{x}/{y}/2/1_1.png`,
      }));
    } catch {
      return [];
    }
  });
}
