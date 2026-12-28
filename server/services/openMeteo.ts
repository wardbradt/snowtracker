import { setTimeout as sleep } from 'node:timers/promises';
import { buildSnowReport } from './snowReports.ts';
import type {
  CustomLocationResult,
  DailyForecastPoint,
  ElevationBand,
  ElevationBandSummary,
  EnsembleDayProbability,
  EnsembleStormOdds,
  EnsembleSummary,
  NwsAlert,
  RadarFrame,
  Resort,
  ResortDetailResponse,
  ResortLeaderboardItem,
  SnowReport,
  SnowTimeline30d,
  SnowTimelineDay,
  WeatherModelId,
} from '../../shared/types.ts';
import { RESORTS } from '../../shared/resorts.ts';
import { isNearResort } from '../../shared/stations.ts';
import { completeSum, sumAhead } from '../../shared/weatherExplorer.ts';
import { atMost, cache } from './cache.ts';
import { fetchOpenMeteo } from './openMeteoFetch.ts';
import { persistentCache, type Snapshot } from './persistentCache.ts';
import {
  buildApexForecast,
  computeConfidence,
  computeDynamicSLR,
  computeModelSnowIn,
  computePowderQuality,
  computeSnowFraction,
  computeWetBulbF,
  findLocalNowIndex,
  getDayName,
  getModelProfileForLocation,
  getModelsForProfile,
  isHighResRegionalModel,
  modelRange,
  orographicMultiplier,
  projectHourlySnowAtHour,
  round1,
  type ModelProfile,
} from './snowEngine.ts';
import {
  resortDailyNewSnow,
  fetchAllSnotelSummaries,
  type SnotelSummaryMapEntry,
  fetchMultiStationSnapshots,
  fetchSnotelForStation,
  onResortClock,
} from './snotel.ts';
import { fetchDailySnowReports } from './nws.ts';
import { fetchNwsAlertsForPoint, fetchResortAlerts } from './nwsAlerts.ts';
import { fetchAvalancheReport } from './avalanche.ts';
import { buildLocalForecasterHub } from './forecasters.ts';
import {
  computeAspectGuidance,
  computeFirstChairBrief,
  computeLiftWindHolds,
} from './mountainOps.ts';
import { fetchRoadAccessForResort } from './roads.ts';
import { fetchLiveResortOpsAndWebcams } from './resortOps.ts';
import { fetchReportedSnow, type ReportedSnow } from './reportedSnow.ts';

const FT_TO_M = 0.3048;
const M_TO_FT = 3.28084;

function getModelsParamForProfile(profile: ModelProfile): string {
  return getModelsForProfile(profile)
    .map((m) => m.id)
    .join(',');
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
  hourly?: OpenMeteoResponse['hourly'];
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
 * The global ensemble knows how uncertain a storm is, but not how much snow this mountain catches. Its members are
 * scaled so that their mean is the forecast total. Almost no snow cannot be scaled to a storm, so then they stay as is.
 */
function scaleMembers(members: number[], forecastIn: number | null): number[] {
  const mean = members.reduce((a, b) => a + b, 0) / members.length;
  if (forecastIn === null || mean < 0.5) return members;
  const factor = Math.max(0.3, Math.min(3, forecastIn / mean));
  return members.map((v) => v * factor);
}

/**
 * The ensemble's own snowfall is 7" per inch of water on a coarse grid. Scaling it by what the forecast makes of days
 * 1-10 at this resort lets snow mean the same on day 12 as on day 5. Measured at stations in the western US, see
 * docs/backtest.md, so it is used in North America only.
 */
function ensembleScale(forecast10dIn: number, ensemble10dIn: number): number {
  return ensemble10dIn >= 1.5 ? Math.max(0.85, Math.min(3, forecast10dIn / ensemble10dIn)) : 1.9;
}

/**
 * Extracts full 82-member ECMWF ENS + NOAA GEFS probability analytics:
 * - Mean snowfall by date (for Days 11-15 timeline)
 * - Per-day P10/P50/P90 + chance of snow / 2" / 6" / 12"
 * - Member-by-member cumulative 5-day and 10-day storm odds
 */
function parseEnsembleAnalytics(
  ens: EnsembleDailyResponse | undefined,
  orographicFactor = 1.0,
  /** The snow still to come, as shown on the page. */
  ahead: { todayLeftShare: number; next5dIn: number | null; next10dIn: number | null } = {
    todayLeftShare: 1,
    next5dIn: null,
    next10dIn: null,
  }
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
  const memberDays = new Array<number>(memberKeys.length).fill(0);

  for (let i = 0; i < daily.time.length; i++) {
    const vals: number[] = [];
    for (let mIdx = 0; mIdx < memberKeys.length; mIdx++) {
      const arr = daily[memberKeys[mIdx]] as (number | null)[];
      const raw = arr?.[i];
      if (raw !== null && raw !== undefined && Number.isFinite(raw)) {
        const scaled = Math.max(0, raw * orographicFactor);
        vals.push(scaled);
        if (i < 10) memberDays[mIdx]++;
        const left = Math.max(0, i > 0 ? raw : raw * ahead.todayLeftShare);
        if (i < 5) member5dSums[mIdx] += left;
        if (i < 10) member10dSums[mIdx] += left;
      }
    }
    if (vals.length > 0) {
      const sorted = vals.sort((a, b) => a - b);
      const n = sorted.length;
      const meanRaw = sorted.reduce((a, b) => a + b, 0) / n;
      // Store unscaled mean in meanByDate because buildTimeline30d scales it itself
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

  // A member with missing days would count as a dry one, so only complete members are used.
  const valid5d = member5dSums.filter((_, idx) => memberDays[idx] === 10);
  const valid10d = member10dSums.filter((_, idx) => memberDays[idx] === 10);
  const summary: EnsembleSummary | null =
    valid5d.length > 0
      ? {
          memberCount: valid5d.length,
          next5d: summarizeStormMembers(scaleMembers(valid5d, ahead.next5dIn)),
          next10d: summarizeStormMembers(scaleMembers(valid10d, ahead.next10dIn)),
        }
      : null;

  return { meanByDate, daily: dailyOut, summary };
}

function parseEnsembleMeanByDate(
  ens: EnsembleDailyResponse | undefined
): Map<string, number> {
  return parseEnsembleAnalytics(ens, 1.0).meanByDate;
}

interface DailyBlend {
  blended: number;
  perModelById: Partial<Record<string, number>>;
  nbmSnow: number | null;
  globalSnow: number | null;
  avgTempF: number | null;
  maxWindMph: number | null;
  rainIn: number;
  avgSlr: number | null;
}

const DAILY_BLEND_MODELS: Record<ModelProfile, { id: WeatherModelId; weight: number }[]> = {
  europe: [
    { id: 'meteoswiss_icon_seamless', weight: 0.36 },
    { id: 'ecmwf_ifs', weight: 0.28 },
    { id: 'icon_seamless', weight: 0.22 },
    { id: 'gfs_seamless', weight: 0.14 },
  ],
  japan: [
    { id: 'jma_seamless', weight: 0.45 },
    { id: 'ecmwf_ifs', weight: 0.32 },
    { id: 'gfs_seamless', weight: 0.23 },
  ],
  'north-america': [
    { id: 'ncep_nbm_conus', weight: 0.40 },
    { id: 'ecmwf_ifs', weight: 0.35 },
    { id: 'ecmwf_aifs025_single', weight: 0.25 },
  ],
};

/** Requests name every model of the blend. Without one of them, its weight would silently go to the others. */
const dailyBlendModelsParam = (profile: ModelProfile) => DAILY_BLEND_MODELS[profile].map((m) => m.id).join(',');

/** Above this high, part of the day's precipitation can fall as rain although its mean is below freezing. */
const MIXED_DAY_HIGH_F = 35;

/** Snow per inch of water when precipitation falls evenly over all temperatures between the low and the high. */
function snowPerInchOverRange(lowF: number, highF: number, windMph: number): number {
  const steps = 12;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const wetBulb = computeWetBulbF(lowF + ((i + 0.5) / steps) * (highF - lowF), 78);
    sum += computeSnowFraction(wetBulb) * computeDynamicSLR(wetBulb, windMph);
  }
  return sum / steps;
}

/** Blends one day of the daily forecast. Null when no model covers the day. */
export function extractDailySnowBlend(
  daily: OpenMeteoDailyExtendedResponse['daily'],
  idx: number,
  elevationDeltaFt: number,
  profile: ModelProfile,
  modelsOverride?: { id: string; weight: number }[]
): DailyBlend | null {
  if (!daily || idx < 0) return null;
  const models = modelsOverride ?? DAILY_BLEND_MODELS[profile];

  const deltaKft = elevationDeltaFt / 1000;
  const tempShiftF = -deltaKft * 3.3;
  const orographicMult = orographicMultiplier(elevationDeltaFt);

  let sum = 0;
  let wSum = 0;
  let tempSum = 0;
  let tempW = 0;
  let windMax: number | null = null;
  let rainSum = 0;
  let slrSum = 0;
  let nbmSnow: number | null = null;
  let globalSum = 0;
  let globalCount = 0;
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

    if (wMax !== null && wMax !== undefined && wMax > (windMax ?? -1)) {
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
      const meanFrac = computeSnowFraction(wetBulb);
      const meanSnow = adjPrecip * meanFrac * slr;
      // Lower down, warmer air turns part of a model's own snowfall into rain.
      const stillSnow =
        deltaKft < 0
          ? Math.min(1, meanFrac / Math.max(0.01, computeSnowFraction(computeWetBulbF(avgT - tempShiftF, 78))))
          : 1;
      const nativeSnow =
        sf !== null && sf !== undefined
          ? Math.max(0, sf * orographicMult * stillSnow)
          : meanSnow;
      // Rain by day and frost by night average out to snow. At the queried elevation, Open-Meteo's
      // 7:1 snowfall for non-NBM models already encodes the model's frozen-water fraction, so we
      // recover that directly instead of diluting with 7:1 or relying on the daily mean alone.
      // When elevation-shifted or when snowfall is missing, keep the wet-bulb shift + NA mixed-day cap.
      let blended: number;
      let frac = meanFrac;
      const isNbm = m.id === 'ncep_nbm_conus';
      const atQueriedElev = Math.abs(deltaKft) < 0.001;

      if (isNbm) {
        const slrSnow =
          profile === 'north-america' && tMax + tempShiftF > MIXED_DAY_HIGH_F
            ? Math.min(
                meanSnow,
                Math.max(nativeSnow, 0.5 * adjPrecip * snowPerInchOverRange(tMin + tempShiftF, tMax + tempShiftF, windProxy))
              )
            : meanSnow;
        frac = meanSnow > 0 ? meanFrac * (slrSnow / meanSnow) : meanFrac;
        blended = Math.max(0, nativeSnow * 0.85 + slrSnow * 0.15);
      } else if (atQueriedElev && sf !== null && sf !== undefined) {
        const res = computeModelSnowIn({
          modelId: m.id,
          precipIn: adjPrecip,
          wetBulbF: wetBulb,
          windMph: windProxy,
          nativeSnowIn: sf,
          minPrecipIn: 0.01,
        });
        blended = res.snowIn;
        frac = res.snowFrac;
      } else {
        const slrSnow =
          profile === 'north-america' && tMax + tempShiftF > MIXED_DAY_HIGH_F
            ? Math.min(
                meanSnow,
                Math.max(
                  sf !== null && sf !== undefined ? nativeSnow : 0,
                  0.5 * adjPrecip * snowPerInchOverRange(tMin + tempShiftF, tMax + tempShiftF, windProxy)
                )
              )
            : meanSnow;
        frac = meanSnow > 0 ? meanFrac * (slrSnow / meanSnow) : meanFrac;
        blended = adjPrecip > 0.01 ? Math.max(0, slrSnow) : 0;
      }

      if (isNbm || isHighResRegionalModel(m.id as WeatherModelId)) {
        nbmSnow = nbmSnow === null ? round1(blended) : round1((nbmSnow + blended) / 2);
      } else {
        globalSum += blended;
        globalCount++;
      }

      perModelById[m.id] = round1(blended);
      sum += blended * m.weight;
      rainSum += adjPrecip * (1 - frac) * m.weight;
      slrSum += slr * m.weight;
      wSum += m.weight;
      tempSum += avgT * m.weight;
      tempW += m.weight;
    } else if (sf !== null && sf !== undefined) {
      const v = Math.max(0, sf * orographicMult);
      if (m.id === 'ncep_nbm_conus' || isHighResRegionalModel(m.id as WeatherModelId)) {
        nbmSnow = nbmSnow === null ? round1(v) : round1((nbmSnow + v) / 2);
      } else {
        globalSum += v;
        globalCount++;
      }
      perModelById[m.id] = round1(v);
      sum += v * m.weight;
      wSum += m.weight;
    }
  }

  if (wSum === 0) return null;
  return {
    blended: round1(sum / wSum),
    perModelById,
    nbmSnow,
    globalSnow: globalCount > 0 ? round1(globalSum / globalCount) : null,
    avgTempF: tempW > 0 ? tempSum / tempW : null,
    maxWindMph: windMax === null ? null : Math.round(windMax),
    rainIn: Math.round((rainSum / wSum) * 100) / 100,
    avgSlr: tempW > 0 ? round1(slrSum / tempW) : null,
  };
}

/** The models' own hourly snowfall, averaged by weight. */
function nativeHourlySnow(
  hourly: OpenMeteoResponse['hourly'],
  models: { id: WeatherModelId; weight: number }[]
): (number | null)[] {
  return hourly.time.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (const m of models) {
      const v = (hourly[`snowfall_${m.id}`] as (number | null)[] | undefined)?.[i];
      if (v === null || v === undefined) continue;
      sum += Math.max(0, v) * m.weight;
      weight += m.weight;
    }
    return weight > 0 ? sum / weight : null;
  });
}

/** The share of today's snowfall that comes after the current hour, by the models' own hours. */
export function shareOfTodayLeft(
  hourly: OpenMeteoResponse['hourly'] | undefined,
  models: { id: WeatherModelId; weight: number }[],
  localTimeIso: string
): number | null {
  if (!hourly) return null;
  const native = nativeHourlySnow(hourly, models);
  const now = `${localTimeIso.slice(0, 13)}:00`;
  const today = hourly.time.flatMap((t, i) => (t.slice(0, 10) === now.slice(0, 10) ? [i] : []));
  const total = completeSum(today.map((i) => native[i]));
  if (total === null || today.length < 23) return null;
  const left = today.filter((i) => hourly.time[i] > now);
  return total > 0 ? left.reduce((sum, i) => sum + native[i]!, 0) / total : left.length / today.length;
}

/**
 * Splits blended daily snowfall over the hours of each day, in proportion to the models' own hourly
 * snowfall, so that a total can start at the current hour instead of at midnight. Each value covers
 * the hour that ends at its timestamp.
 */
export function spreadDailySnowOverHours(
  hourly: OpenMeteoResponse['hourly'],
  blendByDate: Map<string, number | null>,
  profile: ModelProfile
): (number | null)[] {
  const native = nativeHourlySnow(hourly, DAILY_BLEND_MODELS[profile]);
  const byDay = new Map<string, number[]>();
  hourly.time.forEach((t, i) => {
    const day = t.slice(0, 10);
    const list = byDay.get(day);
    if (list) list.push(i);
    else byDay.set(day, [i]);
  });
  const out = new Array<number | null>(hourly.time.length).fill(null);
  for (const [day, indices] of byDay) {
    const total = blendByDate.get(day);
    const dayNative = completeSum(indices.map((i) => native[i]));
    if (total == null || dayNative === null || indices.length < 23) continue;
    for (const i of indices) {
      out[i] = dayNative > 0 ? (total * native[i]!) / dayNative : total / indices.length;
    }
  }
  return out;
}

/** Sum over the `count` hours that follow `start`. Null when any of them is missing. */
function sumHoursAfter(values: (number | null)[], start: number, count: number): number | null {
  if (start < 0) return null;
  const sum = completeSum(values.slice(start + 1, start + 1 + count), count);
  return sum === null ? null : round1(sum);
}

/** Sum of the first `days` days. Null when any of them is missing. */
function sumDays(values: (number | null)[], days: number): number | null {
  const sum = completeSum(values.slice(0, days), days);
  return sum === null ? null : round1(sum);
}

/** The same from the current hour on: today counts only with the share still to come. */
function sumDaysAhead(values: (number | null)[], days: number, todayLeftShare: number | null): number | null {
  const sum = values.length < days ? null : sumAhead(values.slice(0, days), todayLeftShare);
  return sum === null ? null : round1(sum);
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

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function buildTimeline30d(params: {
  resort: Resort;
  queriedElevationFt: number;
  extendedDaily: OpenMeteoDailyExtendedResponse['daily'];
  apexDaily?: DailyForecastPoint[];
  projectedMidByDate?: Map<string, number>;
  projectedSummitByDate?: Map<string, number>;
  ensembleMeanByDate?: Map<string, number>;
  snotelDailyNewSnow?: Map<string, number>;
  reportedSnow?: ReportedSnow;
  reportHourly?: OpenMeteoResponse['hourly'];
  localTimeIso: string;
  todayLeftShare: number | null;
  profile?: ModelProfile;
}): SnowTimeline30d {
  const {
    resort,
    queriedElevationFt,
    extendedDaily,
    apexDaily = [],
    projectedMidByDate,
    projectedSummitByDate,
    ensembleMeanByDate,
    snotelDailyNewSnow,
    reportedSnow,
    reportHourly,
    localTimeIso,
    todayLeftShare,
    profile = getModelProfileForLocation(resort),
  } = params;
  const todayStr = localTimeIso.slice(0, 10);

  const midDeltaFromQueried = resort.midElevationFt - queriedElevationFt;
  const summitDeltaFromQueried = resort.summitElevationFt - queriedElevationFt;
  const summitDeltaFromMid = Math.max(0, resort.summitElevationFt - resort.midElevationFt);
  const summitMult = 1 + Math.min(0.28, (summitDeltaFromMid / 1000) * 0.14);

  const apexByDate = new Map(apexDaily.map((d) => [d.date, d]));
  const blendOn = (date: string, deltaFt: number) =>
    extractDailySnowBlend(extendedDaily, extendedDaily?.time.indexOf(date) ?? -1, deltaFt, profile);
  const modeledDay = (date: string): SnowTimelineDay => {
    const mid = blendOn(date, midDeltaFromQueried);
    const summit = blendOn(date, summitDeltaFromQueried);
    return {
      date,
      snowIn: mid?.blended ?? null,
      summitSnowIn: mid && summit ? Math.max(mid.blended, summit.blended) : null,
    };
  };

  // Compute local mountain high-res-vs-global orographic ratio over Days 1-10
  // so Days 11-15 Ensemble Means preserve canyon/ridge terrain scaling!
  let nbm10dSum = 0;
  let global10dSum = 0;
  let blend10dSum = 0;
  let ensemble10dSum = 0;
  for (let offset = 0; offset < 10; offset++) {
    const date = addDays(todayStr, offset);
    const st = blendOn(date, midDeltaFromQueried);
    const ensemble = ensembleMeanByDate?.get(date);
    if (st && ensemble !== undefined) {
      blend10dSum += st.blended;
      ensemble10dSum += ensemble;
    }
    if (st && st.nbmSnow !== null && st.globalSnow !== null) {
      nbm10dSum += st.nbmSnow;
      global10dSum += st.globalSnow;
    }
  }
  const localOrographicFactor =
    profile === 'north-america'
      ? ensembleScale(blend10dSum, ensemble10dSum)
      : global10dSum >= 1.5
      ? Math.max(0.85, Math.min(2.0, nbm10dSum / global10dSum))
      : 1.15;

  // Past 15 days: anchor to compaction-free SNOTEL SWE daily snowfall when available!
  // One day more than is shown, for totals that end a day early.
  const pastDays: SnowTimelineDay[] = [];
  for (let offset = -16; offset < 0; offset++) {
    const date = addDays(todayStr, offset);
    const byResort = reportedSnow?.days[date];
    if (byResort) {
      const { snowIn, summitSnowIn = round1(snowIn * summitMult) } = byResort;
      pastDays.push({ date, snowIn, summitSnowIn: Math.max(snowIn, summitSnowIn), reported: true });
      continue;
    }
    const snotelVal = snotelDailyNewSnow?.get(addDays(date, 1));
    pastDays.push(
      snotelVal !== undefined
        ? { date, snowIn: snotelVal, summitSnowIn: round1(snotelVal * summitMult) }
        : modeledDay(date)
    );
  }
  const past15 = pastDays.slice(-15);

  // The same blend as the bars of past days. The models' raw snowfall alone is about a third lower.
  const reportDays = Array.from({ length: 17 }, (_, i) => addDays(todayStr, i - 16));
  const estimate = buildSnowReport(
    localTimeIso,
    reportHourly && {
      time: reportHourly.time,
      snowfall: spreadDailySnowOverHours(
        reportHourly,
        new Map(reportDays.map((date) => [date, blendOn(date, 0)?.blended ?? null])),
        profile
      ),
    },
    snotelDailyNewSnow
  );
  // Once the resort reported a day, the totals add up the same days as the bars. Between midnight and the next
  // report the last one stays, unless the station already has the new day.
  const ended = pastDays[15].reported || estimate.cutoff.startsWith(todayStr) ? pastDays : pastDays.slice(0, 15);
  const lastDay = ended[ended.length - 1];
  const lastDays = (n: number) => sumDays(ended.slice(-n).map((d) => d.snowIn), n);
  const dayAfter = addDays(lastDay.date, 1);
  const report: SnowReport = !pastDays.some((d) => d.reported)
    ? estimate
    : {
        cutoff: lastDay.reported ? reportedSnow!.filedAt : `${dayAfter}T00:00`,
        source: lastDay.reported ? 'Reported' : snotelDailyNewSnow?.has(dayAfter) ? 'SNOTEL' : 'Modeled',
        totals: { 1: lastDays(1), 2: lastDays(2), 3: lastDays(3), 7: lastDays(7), 15: lastDays(15) },
      };

  // Next 15 days:
  // - Days 1-10: Regional High-Res + Global Multi-Model (APEX Blend)
  // - Days 11-15: 82-Member ECMWF ENS + GEFS Ensemble Mean scaled by local orographic factor!
  const next15: SnowTimelineDay[] = [];
  for (let offset = 0; offset < 15; offset++) {
    const date = addDays(todayStr, offset);
    const ensRaw = offset >= 10 ? ensembleMeanByDate?.get(date) : undefined;
    if (ensRaw !== undefined) {
      const ensCalibrated = round1(ensRaw * localOrographicFactor);
      const deterministic = blendOn(date, midDeltaFromQueried)?.blended;
      // Ramp ensemble share smoothly across days 11–15 when deterministic runs are still present.
      const ensWeight = [0.50, 0.65, 0.75, 0.75, 0.75][offset - 10] ?? 0.75;
      const midSnow =
        deterministic === undefined
          ? ensCalibrated
          : round1(ensCalibrated * ensWeight + deterministic * (1 - ensWeight));
      next15.push({ date, snowIn: midSnow, summitSnowIn: round1(midSnow * summitMult) });
      continue;
    }

    const apexPt = apexByDate.get(date);
    if (!apexPt) {
      next15.push(modeledDay(date));
      continue;
    }
    const midSnow =
      Math.abs(midDeltaFromQueried) < 100
        ? apexPt.snowIn
        : projectedMidByDate?.get(date) ?? blendOn(date, midDeltaFromQueried)?.blended ?? null;
    if (Math.abs(summitDeltaFromQueried) < 100) {
      // The forecast is for the summit, so it stands, and the estimate for lower down gives way.
      next15.push({ date, snowIn: midSnow === null ? null : Math.min(midSnow, apexPt.snowIn), summitSnowIn: apexPt.snowIn });
      continue;
    }
    const projectedSummit = projectedSummitByDate?.get(date);
    if (projectedSummit !== undefined) {
      next15.push({ date, snowIn: midSnow, summitSnowIn: Math.max(midSnow ?? 0, projectedSummit) });
      continue;
    }
    // Fallback to the daily blend ratio when hourly projection is unavailable.
    const atMid = blendOn(date, midDeltaFromQueried)?.blended;
    const atSummit = blendOn(date, summitDeltaFromQueried)?.blended;
    if (midSnow === null || atMid === undefined || atSummit === undefined) {
      next15.push({ date, snowIn: midSnow, summitSnowIn: null });
      continue;
    }
    const summitSnow = atMid >= 0.5 ? round1((midSnow * atSummit) / atMid) : atSummit;
    next15.push({ date, snowIn: midSnow, summitSnowIn: Math.max(midSnow, summitSnow) });
  }

  return {
    past15,
    next15,
    todayLeftShare,
    report,
    last24hIn: report.totals[1],
    last24hSource: report.source,
    last24hTimestamp: formatLocalTimestampLabel(report.cutoff),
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
  const forecastPoint = resort.mountainPoint ?? resort;
  const profile = getModelProfileForLocation(resort);
  const modelsParam = getModelsParamForProfile(profile);
  const extendedModelsParam = dailyBlendModelsParam(profile);
  // The answer contains the name, and for a pin the visitor chose it.
  const cacheKey = `resort-detail:v21:${resort.isCustom ? `${resort.name}|${resort.state}:` : ''}${resort.id}:${elevationBand}:${forecastPoint.lat.toFixed(3)},${forecastPoint.lon.toFixed(3)}:${elevM}`;

  // Alerts and roads change quickly and have their own short limits on old answers. They are not part
  // of the cached page, which is served for up to two more hours when the forecast cannot be refreshed.
  const nwsRequest =
    // Map pins are always labeled US, so NWS itself says whether it covers them.
    resort.country === 'US' || resort.isCustom
      ? atMost(8000, fetchNwsAlertsForPoint(forecastPoint.lat, forecastPoint.lon)).catch(() => ({ status: 'failed' as const, alerts: [] }))
      : { status: 'not-covered' as const, alerts: [] };

  // A page with a part missing is asked for again soon instead of being kept for 15 minutes.
  let partMissing = false;
  const onLate = () => {
    partMissing = true;
  };
  const ttlMs = () => (partMissing ? 2 : 15) * 60 * 1000;
  const page = await cache.getOrSet(cacheKey, ttlMs, async () => {
    const hourlyUrl =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${forecastPoint.lat}&longitude=${forecastPoint.lon}&elevation=${elevM}` +
      `&hourly=temperature_2m,precipitation,precipitation_probability,snowfall,wind_speed_10m,wind_gusts_10m,wind_direction_10m,freezing_level_height,cloud_cover,relative_humidity_2m,weather_code` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
      // Yesterday is included so an overnight total is complete when it is read after midnight.
      `&timezone=auto&past_days=1&forecast_days=10&models=${modelsParam}`;

    const extendedUrl =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${forecastPoint.lat}&longitude=${forecastPoint.lon}&elevation=${elevM}` +
      `&daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min,wind_speed_10m_max` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
      `&timezone=auto&hourly=snowfall&past_hours=408&forecast_hours=72&past_days=16&forecast_days=15&models=${extendedModelsParam}`;

    const ensembleUrl =
      `https://ensemble-api.open-meteo.com/v1/ensemble` +
      `?latitude=${forecastPoint.lat}&longitude=${forecastPoint.lon}&elevation=${elevM}` +
      `&daily=snowfall_sum&precipitation_unit=inch&timezone=auto&forecast_days=15&models=ecmwf_ifs025,gfs_seamless`;

    const allStations = [
      ...(resort.snotel ? [resort.snotel] : []),
      ...(resort.secondarySnotels ?? []),
    ];

    const [weatherRes, extendedRes, ensembleRes, station, multiStations, reportedSnow] =
      await Promise.all([
        fetchOpenMeteo(hourlyUrl),
        fetchOpenMeteo(extendedUrl, 8000, 8000).catch(() => null),
        fetchOpenMeteo(ensembleUrl, 8000, 8000).catch(() => null),
        resort.snotel ? atMost(8000, fetchSnotelForStation(resort.snotel, 30)).catch(() => null) : null,
        allStations.length > 1
          ? atMost(8000, fetchMultiStationSnapshots(allStations), onLate).catch(() => [])
          : [],
        resort.isCustom ? null : atMost(6000, fetchReportedSnow(), onLate).catch(() => null),
      ]);

    if (!weatherRes.ok) {
      throw new Error(`Open-Meteo request failed (${weatherRes.status})`);
    }
    const payload = (await weatherRes.json()) as OpenMeteoResponse;
    // The page also works without these, so a maintenance page in place of an answer must not break it.
    const optional = async <T extends { daily?: unknown }>(res: Response | null): Promise<T | null> => {
      const body = res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
      return body?.daily ? body : null;
    };
    const extendedPayload = await optional<OpenMeteoDailyExtendedResponse>(extendedRes);
    const ensemblePayload = (await optional<EnsembleDailyResponse>(ensembleRes)) ?? undefined;

    const snotel = station && onResortClock(station, payload.utc_offset_seconds ?? 0);

    if (!extendedPayload || !ensemblePayload || (resort.snotel && !snotel)) partMissing = true;

    const { index: payloadNowIdx, localTimeIso } = findLocalNowIndex(
      payload.hourly.time,
      payload.utc_offset_seconds ?? 0
    );

    const { hourlyPoints, nowIndex: nowIdx, dailyPoints, todayLeft, modelSummaries } = buildApexForecast({
      hourly: payload.hourly,
      queriedElevationFt,
      nowIndex: payloadNowIdx,
      profile,
    });

    // Snow that has already fallen today is not part of the coming days.
    const wholeToday = dailyPoints[0].snowIn;
    const hoursLeft = payload.hourly.time.filter(
      (t, i) => i > payloadNowIdx && t.startsWith(dailyPoints[0].date)
    ).length;
    const todayLeftShare = wholeToday > 0 ? (todayLeft?.snowIn ?? 0) / wholeToday : hoursLeft / 24;
    const daysAhead = [todayLeft, ...dailyPoints.slice(1)].filter((d) => d !== null);

    const nearStation = snotel && isNearResort(snotel.station) ? snotel : null;
    const snotelDailyNewSnow = snotel
      ? resortDailyNewSnow(snotel.station, snotel.history)
      : undefined;
    // Estimate local orographic scaling between high-res APEX 10d and raw ensemble 10d
    const rawEnsAnalytics = parseEnsembleAnalytics(ensemblePayload, 1.0);
    const ens10dRawSum = rawEnsAnalytics.daily
      .slice(0, 10)
      .reduce((acc, d) => acc + d.meanIn, 0);
    const apex10dSum = dailyPoints.slice(0, 10).reduce((a, d) => a + d.snowIn, 0);
    const detailOrographicFactor =
      profile === 'north-america'
        ? ensembleScale(apex10dSum, ens10dRawSum)
        : ens10dRawSum >= 1.5
        ? Math.max(0.85, Math.min(2.0, apex10dSum / ens10dRawSum))
        : 1.1;

    // Project the hourly forecast to other elevations for days 1–10 so frontal rain/snow
    // transitions are captured hour by hour instead of through a daily mean temperature.
    const apexDateSet = new Set(dailyPoints.map((d) => d.date));
    const projectDailyMap = (deltaFt: number): Map<string, number> => {
      const sums = new Map<string, number>();
      for (const h of hourlyPoints) {
        const d = h.time.slice(0, 10);
        if (!apexDateSet.has(d)) continue;
        sums.set(d, (sums.get(d) ?? 0) + projectHourlySnowAtHour(h, deltaFt));
      }
      const out = new Map<string, number>();
      for (const [d, v] of sums) out.set(d, round1(v));
      return out;
    };
    const projectedAheadSum = (deltaFt: number, days: number): number | null => {
      if (dailyPoints.length < days) return null;
      const dates = new Set(dailyPoints.slice(0, days).map((d) => d.date));
      let sum = 0;
      for (let i = nowIdx + 1; i < hourlyPoints.length; i++) {
        if (dates.has(hourlyPoints[i].time.slice(0, 10))) {
          sum += projectHourlySnowAtHour(hourlyPoints[i], deltaFt);
        }
      }
      return round1(sum);
    };
    const projectedMidByDate = projectDailyMap(resort.midElevationFt - queriedElevationFt);
    const projectedSummitByDate = projectDailyMap(resort.summitElevationFt - queriedElevationFt);

    const timeline = buildTimeline30d({
      resort,
      queriedElevationFt,
      extendedDaily: extendedPayload?.daily,
      apexDaily: dailyPoints,
      projectedMidByDate,
      projectedSummitByDate,
      ensembleMeanByDate: rawEnsAnalytics.meanByDate,
      snotelDailyNewSnow,
      reportedSnow: reportedSnow?.[resort.id],
      reportHourly: extendedPayload?.hourly,
      localTimeIso,
      todayLeftShare,
      profile,
    });

    const currentPt = hourlyPoints[nowIdx];

    const apexSnow = dailyPoints.map((d) => d.snowIn);
    const next5dIn = sumDaysAhead(apexSnow, 5, todayLeftShare);
    const next10dIn = sumDaysAhead(apexSnow, 10, todayLeftShare);
    const ensAnalytics = parseEnsembleAnalytics(ensemblePayload, detailOrographicFactor, {
      todayLeftShare,
      next5dIn,
      next10dIn,
    });

    // Base / Mid / Summit comparison without extra API calls. The other two elevations scale the
    // forecast above by how the daily blend changes with height, which docs/auto-improve.md compares with their own pages.
    const todayStr = localTimeIso.slice(0, 10);
    const dailyBlendSum = (deltaFt: number, from: number, to: number) =>
      sumDays(
        Array.from({ length: to - from }, (_, i) => {
          const idx = extendedPayload?.daily?.time.indexOf(addDays(todayStr, from + i)) ?? -1;
          const snowIn = extractDailySnowBlend(extendedPayload?.daily, idx, deltaFt, profile)?.blended ?? null;
          return snowIn !== null && from + i === 0 ? snowIn * todayLeftShare : snowIn;
        }),
        to - from
      );

    let baseShare = 1;
    if (elevationBand === 'base') {
      // The timeline is for mid-mountain, and the base gets less.
      const atMid = dailyBlendSum(resort.midElevationFt - queriedElevationFt, 10, 15);
      const atBase = dailyBlendSum(0, 10, 15);
      if (atMid && atBase !== null) baseShare = Math.min(1, atBase / atMid);
    }
    const days11to15 = timeline.next15.slice(10).map((d) => {
      const snowIn = elevationBand === 'summit' ? d.summitSnowIn : d.snowIn;
      return { date: d.date, snowIn: snowIn === null ? null : snowIn * baseShare };
    });
    const sum11to15 = sumDays(days11to15.map((d) => d.snowIn), 5);
    const next15dIn = next10dIn === null || sum11to15 === null ? null : round1(next10dIn + sum11to15);

    const computeBandSummary = (
      b: ElevationBand,
      label: string,
      elevFt: number
    ): ElevationBandSummary => {
      const deltaFt = elevFt - queriedElevationFt;
      const tempNowF = round1(currentPt.tempF - (deltaFt / 1000) * 3.3);
      // Each period is projected independently, and a longer one cannot have less snow.
      const atLeast = (total: number | null, shorter: number | null) =>
        total === null ? null : Math.max(total, shorter ?? 0);
      if (b === elevationBand) {
        return {
          band: b,
          label,
          elevationFt: elevFt,
          tempNowF,
          wetBulbNowF: computeWetBulbF(tempNowF, currentPt.humidityPct),
          snow5dIn: next5dIn,
          snow10dIn: atLeast(next10dIn, next5dIn),
          snow15dIn: atLeast(next15dIn, next10dIn ?? next5dIn),
        };
      }
      const snow5dIn = next5dIn === null ? null : projectedAheadSum(deltaFt, 5);
      const snow10dIn = atLeast(next10dIn === null ? null : projectedAheadSum(deltaFt, 10), snow5dIn);
      let snow15dIn: number | null = null;
      if (snow10dIn !== null && sum11to15 !== null) {
        const hereLate = dailyBlendSum(0, 10, 15);
        const thereLate = dailyBlendSum(deltaFt, 10, 15);
        if (hereLate !== null && thereLate !== null) {
          const scaledLate =
            hereLate >= 1 ? (sum11to15 * thereLate) / hereLate : Math.max(0, sum11to15 + thereLate - hereLate);
          const late = elevationBand === 'base' ? Math.max(scaledLate, thereLate) : scaledLate;
          snow15dIn = atLeast(round1(snow10dIn + late), snow10dIn);
        }
      }
      return {
        band: b,
        label,
        elevationFt: elevFt,
        tempNowF,
        wetBulbNowF: computeWetBulbF(tempNowF, currentPt.humidityPct),
        snow5dIn,
        snow10dIn,
        snow15dIn,
      };
    };

    const elevationComparison: ElevationBandSummary[] = [
      computeBandSummary('base', 'Base', resort.baseElevationFt),
      computeBandSummary('mid', 'Mid-Mtn', resort.midElevationFt),
      computeBandSummary('summit', 'Summit', resort.summitElevationFt),
    ];

    const hourlySnow = hourlyPoints.map((h) => h.snowIn);
    const next24hIn = sumHoursAfter(hourlySnow, nowIdx, 24);
    const next48hIn = sumHoursAfter(hourlySnow, nowIdx, 48);
    const next72hIn = sumHoursAfter(hourlySnow, nowIdx, 72);

    const model5dTotals = modelSummaries
      .filter((m) => m.id !== 'apex')
      .map((m) => m.total5dIn)
      .filter((v): v is number => v !== null);
    const { min: next5dMinIn, max: next5dMaxIn } = modelRange(model5dTotals, next5dIn);

    const first5Days = daysAhead.slice(0, todayLeft ? 5 : 4);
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

    const powderQuality5d =
      next5dIn === null
        ? null
        : computePowderQuality({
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
      snotel: nearStation,
    });

    // A map pin has no lifts.
    const windHolds = resort.isCustom
      ? []
      : computeLiftWindHolds({
          resort,
          hourly: hourlyPoints,
          nowIndex: nowIdx,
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

    const [localForecasters, liveOps] = await Promise.all([
      buildLocalForecasterHub({
        resort,
        totals,
        firstChair,
        powderQuality: powderQuality5d,
        confidence: confidence5d,
        daily: daysAhead,
        windHolds,
        snotel: nearStation,
        onLate,
      }),
      resort.isCustom
        ? Promise.resolve({ liveReport: null, webcams: [] })
        : fetchLiveResortOpsAndWebcams({ resort, snotel: nearStation, timeline }),
    ]);
    if (localForecasters.avalancheBrief?.danger === 'unavailable') partMissing = true;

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
      aspectGuidance,
      powderQuality5d,
      confidence5d,
      timeline,
      days11to15,
      daily: dailyPoints,
      hourly: hourlyPoints.slice(nowIdx),
      models: modelSummaries,
      ensembleDaily: ensAnalytics.daily,
      ensembleSummary: ensAnalytics.summary,
      elevationComparison,
      liveReport: liveOps.liveReport,
      webcams: liveOps.webcams,
      snotel,
      multiStations,
      localForecasters,
    };
  });

  const nws = await nwsRequest;
  const wholeHours = (ms: number) => Math.floor(ms / 3_600_000);
  const roadAccess = await fetchRoadAccessForResort({
    resort,
    hourly: page.hourly,
    // The first hour is the one in which the page was made.
    nowIndex: wholeHours(Date.now()) - wholeHours(Date.parse(page.generatedAt)),
    alerts: nws.status === 'ok' ? nws.alerts : null,
    avyBrief: page.localForecasters.avalancheBrief,
  });
  return { ...page, roadAccess, alerts: nws.alerts, alertsStatus: nws.status };
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const RESORTS_PER_REQUEST = 30;

/** One request per group of resorts that share their weather models, keyed by resort id. */
async function fetchForResorts<T extends { daily?: unknown }>(
  api: string,
  query: (profile: ModelProfile) => string,
  locations = RESORTS
): Promise<Record<string, T>> {
  const out: Record<string, T> = {};
  for (const profile of new Set(locations.map(getModelProfileForLocation))) {
    const all = locations.filter((r) => getModelProfileForLocation(r) === profile);
    for (let i = 0; i < all.length; i += RESORTS_PER_REQUEST) {
      if (Object.keys(out).length > 0) await new Promise((r) => setTimeout(r, 300));
      const resorts = all.slice(i, i + RESORTS_PER_REQUEST);
      const url =
        `${api}?latitude=${resorts.map((r) => (r.mountainPoint ?? r).lat).join(',')}` +
        `&longitude=${resorts.map((r) => (r.mountainPoint ?? r).lon).join(',')}` +
        `&elevation=${resorts.map((r) => Math.round(r.midElevationFt * FT_TO_M)).join(',')}` +
        `&timezone=auto&${query(profile)}`;
      const res = await fetchOpenMeteo(url, 15000, 40000);
      if (!res.ok) throw new Error(`Open-Meteo answered ${res.status} for the resort list`);
      const json = (await res.json()) as T | T[];
      const results = Array.isArray(json) ? json : [json];
      resorts.forEach((resort, n) => {
        // Without this, resorts would be missing from the list and replace the last complete one.
        if (!results[n]?.daily) throw new Error(`Open-Meteo answered without data for ${resort.name}`);
        out[resort.id] = results[n];
      });
    }
  }
  return out;
}

const DAILY_FIELDS =
  'daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min,wind_speed_10m_max' +
  '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&hourly=snowfall';
const FORECAST_API = 'https://api.open-meteo.com/v1/forecast';

// Open-Meteo counts locations, days, models and variables toward 600 calls/min and
// 10,000/day. Keep each refresh below one minute's budget (docs/resort-coverage.md).
type ListWeather = Record<string, OpenMeteoDailyExtendedResponse>;
const FORECAST_INTERVAL = 2 * HOUR;
const SLOW_INTERVAL = 12 * HOUR;

const fetchListWeather = () =>
  fetchForResorts<OpenMeteoDailyExtendedResponse>(
    FORECAST_API,
    (profile) =>
      `${DAILY_FIELDS}&current=temperature_2m,relative_humidity_2m,wind_speed_10m` +
      // Yesterday bridges midnight even if the history was saved the previous day.
      '&past_hours=48&forecast_hours=98&past_days=1&forecast_days=15' +
      `&models=${dailyBlendModelsParam(profile)}`
  );

const fetchPastSnow = () =>
  fetchForResorts<OpenMeteoDailyExtendedResponse>(
    FORECAST_API,
    (profile) =>
      `${DAILY_FIELDS}&past_hours=408&forecast_hours=1&past_days=16&forecast_days=1` +
      `&models=${dailyBlendModelsParam(profile)}`
  );

// The 31-member ensemble exceeds a minute's allowance for the whole catalog.
const fetchEnsembles = (locations: Resort[]) =>
  fetchForResorts<EnsembleDailyResponse>(
    'https://ensemble-api.open-meteo.com/v1/ensemble',
    () => 'daily=snowfall_sum&precipitation_unit=inch&forecast_days=16&models=gfs_seamless',
    locations
  );

/** On a cold start, show all forecasts immediately. Later visits or scheduled checks
 * fill in history and ensembles, one refresh per minute, retaining any saved data. */
async function listSupplements(forecastAt: number) {
  const age = Date.now() - forecastAt;
  let canRefresh = age >= MINUTE && age < FORECAST_INTERVAL - MINUTE;
  async function optional<T>(key: string, load: () => Promise<T>) {
    const saved = await persistentCache.saved<T>(key, 24 * HOUR);
    if (saved && Date.now() - saved.updatedAt < SLOW_INTERVAL) {
      if (Date.now() - saved.updatedAt < MINUTE) canRefresh = false;
      return saved.data;
    }
    if (!canRefresh) return saved?.data;
    canRefresh = false;
    return persistentCache.forceRefresh(key, load).then((s) => s.data, () => saved?.data);
  }
  const past = await optional('leaderboard-past-v4.json', fetchPastSnow);
  const inNorthAmerica = (r: Resort) => getModelProfileForLocation(r) === 'north-america';
  const america = await optional('leaderboard-gefs-na-v1.json', () => fetchEnsembles(RESORTS.filter(inNorthAmerica)));
  const abroad = await optional('leaderboard-gefs-intl-v1.json', () => fetchEnsembles(RESORTS.filter((r) => !inNorthAmerica(r))));
  return { past: past ?? {}, ensembles: { ...america, ...abroad } };
}

type Series = { time: string[]; [key: string]: (number | null)[] | string[] };

/** Joins two spans of the same series. Where they overlap, the newer one counts. */
export function joinSeries<T extends Series>(older: T | undefined, newer: T | undefined): T | undefined {
  if (!older || !newer) return newer ?? older;
  const kept = older.time.filter((t) => t < newer.time[0]).length;
  const joined: Series = { time: [] };
  for (const key of new Set([...Object.keys(older), ...Object.keys(newer)])) {
    const blank = (n: number): null[] => Array(n).fill(null);
    joined[key] = [
      ...(older[key]?.slice(0, kept) ?? blank(kept)),
      ...(newer[key] ?? blank(newer.time.length)),
    ] as (number | null)[];
  }
  return joined as T;
}

/** Everything on the list except its warnings, which must not be as old as a saved list can be. */
type ListForecast = Omit<ResortLeaderboardItem, 'activeAlertCount' | 'topAlertEvent'>;

/**
 * The resort list: a daily blend of three or four models, the ensemble for days 11 to 15, and SNOTEL
 * stations for the past days where a resort has one.
 */
async function computeLeaderboardLive({ data: forecasts, updatedAt }: Snapshot<ListWeather>): Promise<ListForecast[]> {
  const [reportedSnow, snotelSummaries, { past, ensembles }] = await Promise.all([
    atMost(6000, fetchReportedSnow()).catch(() => null),
    fetchAllSnotelSummaries().catch((err) => {
      console.warn('SNOTEL summaries failed:', err instanceof Error ? err.message : err);
      return new Map<string, SnotelSummaryMapEntry>();
    }),
    listSupplements(updatedAt),
  ]);

  const items: ListForecast[] = [];

  RESORTS.forEach((resort) => {
    const forecast = forecasts[resort.id];
    if (!forecast?.daily) return;
    const payload = {
      ...forecast,
      daily: joinSeries(past[resort.id]?.daily, forecast.daily),
      hourly: joinSeries(past[resort.id]?.hourly, forecast.hourly),
    };
    const profile = getModelProfileForLocation(resort);

    // Advance the rolling snow windows even between model refreshes.
    const localTimeIso = payload.utc_offset_seconds != null
      ? currentLocalIsoFromOffset(payload.utc_offset_seconds)
      : payload.current?.time ?? currentLocalIsoFromOffset(-25200);
    const todayStr = localTimeIso.slice(0, 10);

    const snotelEntry = snotelSummaries.get(resort.id);

    const models = DAILY_BLEND_MODELS[profile];
    const todayLeftShare = shareOfTodayLeft(payload.hourly, models, localTimeIso);

    const timeline = buildTimeline30d({
      resort,
      queriedElevationFt: resort.midElevationFt,
      extendedDaily: payload.daily,
      ensembleMeanByDate: parseEnsembleMeanByDate(ensembles[resort.id]),
      snotelDailyNewSnow: snotelEntry?.dailyNewSnowByDate,
      reportedSnow: reportedSnow?.[resort.id],
      reportHourly: payload.hourly,
      localTimeIso,
      todayLeftShare,
      profile,
    });

    const blendFor = (offset: number) =>
      extractDailySnowBlend(
        payload.daily,
        payload.daily?.time.indexOf(addDays(todayStr, offset)) ?? -1,
        0,
        profile
      );
    const next5 = [0, 1, 2, 3, 4].map(blendFor);
    const complete5 = next5.filter((d) => d !== null);
    const validModelSums = models
      .map((m) =>
        sumAhead(
          next5.map((d) => d?.perModelById[m.id] ?? null),
          shareOfTodayLeft(payload.hourly, [m], localTimeIso) ?? todayLeftShare
        )
      )
      .filter((v) => v !== null);
    const hourlySnow = payload.hourly
      ? spreadDailySnowOverHours(
          payload.hourly,
          new Map([-1, 0, 1, 2, 3].map((offset) => [addDays(todayStr, offset), blendFor(offset)?.blended ?? null])),
          profile
        )
      : [];
    const nowIdx = payload.hourly?.time.indexOf(`${localTimeIso.slice(0, 13)}:00`) ?? -1;
    // The night ahead, or the one in progress until 8 AM: 4 PM to 8 AM.
    const night = Number(localTimeIso.slice(11, 13)) < 8 ? -1 : 0;
    const fourPmIdx = payload.hourly?.time.indexOf(`${addDays(todayStr, night)}T16:00`) ?? -1;

    const midSnow = timeline.next15.map((d) => d.snowIn);
    const summitSnow = timeline.next15.map((d) => d.summitSnowIn);
    const snow5dIn = sumDaysAhead(midSnow, 5, todayLeftShare);
    const { min: snow5dMinIn, max: snow5dMaxIn } = modelRange(validModelSums, snow5dIn);
    const past15dSnow = sumDays(timeline.past15.map((d) => d.snowIn), 15);
    const seasonSnowIn = snotelEntry?.seasonSnowIn ?? null;

    const tempNowF = payload.current?.temperature_2m ?? null;
    const rhNow = payload.current?.relative_humidity_2m ?? null;
    const windNow = payload.current?.wind_speed_10m ?? null;
    const wetBulbNowF =
      tempNowF === null || rhNow === null ? null : Math.round(computeWetBulbF(tempNowF, rhNow));
    const snowLevelNowFt =
      wetBulbNowF === null
        ? null
        : Math.max(
            0,
            Math.round((resort.midElevationFt + ((wetBulbNowF - 32.5) / 3.3) * 1000) / 100) * 100
          );

    let powderQuality: ResortLeaderboardItem['powderQuality'] = null;
    if (
      snow5dIn !== null &&
      complete5.length === 5 &&
      complete5.every((d) => d.avgSlr !== null && d.avgTempF !== null && d.maxWindMph !== null)
    ) {
      const weights = complete5.map((d, i) => Math.max(0.05, i > 0 ? d.blended : d.blended * todayLeftShare!));
      const weightTotal = weights.reduce((a, w) => a + w, 0);
      powderQuality = computePowderQuality({
        snowIn: snow5dIn,
        rainIn: complete5.reduce((a, d) => a + d.rainIn, 0),
        avgSlr: complete5.reduce((a, d, i) => a + d.avgSlr! * weights[i], 0) / weightTotal,
        maxWindMph: Math.max(...complete5.map((d) => d.maxWindMph!)),
        avgTempF: complete5.reduce((a, d) => a + d.avgTempF!, 0) / 5,
      });
    }

    items.push({
      resort,
      snow24hIn: sumHoursAfter(hourlySnow, nowIdx, 24),
      snow48hIn: sumHoursAfter(hourlySnow, nowIdx, 48),
      snow72hIn: sumHoursAfter(hourlySnow, nowIdx, 72),
      snow5dIn,
      snow10dIn: sumDaysAhead(midSnow, 10, todayLeftShare),
      snow15dIn: sumDaysAhead(midSnow, 15, todayLeftShare),
      snow5dSummitIn: sumDaysAhead(summitSnow, 5, todayLeftShare),
      snow10dSummitIn: sumDaysAhead(summitSnow, 10, todayLeftShare),
      snow15dSummitIn: sumDaysAhead(summitSnow, 15, todayLeftShare),
      seasonSnowIn,
      past15dSnowIn: past15dSnow === null ? null : Math.round(past15dSnow),
      snow5dMinIn,
      snow5dMaxIn,
      overnightRefillIn: sumHoursAfter(hourlySnow, fourPmIdx, 16),
      daily5d: timeline.next15.slice(0, 5).map((d) => ({ date: d.date, snowIn: d.snowIn })),
      timeline,
      tempNowF: tempNowF === null ? null : Math.round(tempNowF),
      wetBulbNowF,
      windNowMph: windNow === null ? null : Math.round(windNow),
      snowLevelNowFt,
      powderQuality,
      confidence: computeConfidence(validModelSums),
      snotelDepthIn: snotelEntry?.depthIn ?? null,
      snotelChange24hIn: snotelEntry?.sweNewSnow24hIn ?? snotelEntry?.change24hIn ?? null,
      snotelPctNormal: snotelEntry?.pctNormal ?? null,
    });
  });

  return items.sort((a, b) => (b.snow5dIn ?? -1) - (a.snow5dIn ?? -1));
}

const LEADERBOARD_LIMITS = {
  freshMs: FORECAST_INTERVAL,
  // "Next 24 hours" stops being true as a snapshot ages, so wait for new data after three hours.
  maxStaleMs: 3 * HOUR,
  maxFallbackMs: 24 * HOUR,
};

/** With `wait`, an old list is replaced before answering, and a failure to do so is an error. */
export async function fetchLeaderboard(wait = false): Promise<Snapshot<ResortLeaderboardItem[]>> {
  const { freshMs } = LEADERBOARD_LIMITS;
  const [weather, alertsByResort] = await Promise.all([
    persistentCache.getOrRefresh(
      'leaderboard-weather-v2.json',
      wait ? { freshMs, maxStaleMs: freshMs, maxFallbackMs: freshMs } : LEADERBOARD_LIMITS,
      fetchListWeather
    ),
    // When NWS hangs, the list opens and says that the alerts could not be checked.
    Promise.race([fetchResortAlerts(), sleep(4000, new Map<string, NwsAlert[]>(), { ref: false })]),
  ]);
  // Reuse the weather across list updates so newly available reports can appear
  // without submitting the large forecast request again.
  const list = await cache.getOrSet(
    `leaderboard:${weather.updatedAt}`, MINUTE, () => computeLeaderboardLive(weather), 0
  );
  const data = list.map((item) => {
    // Null means the alerts could not be checked, or that NWS does not cover the resort.
    const alerts = alertsByResort.get(item.resort.id);
    return { ...item, activeAlertCount: alerts?.length ?? null, topAlertEvent: alerts?.[0]?.event ?? null };
  });
  return { updatedAt: weather.updatedAt, data };
}

export interface ArchivedForecastCycle {
  /** UTC 12-hour cycle key, e.g. `2026-12-28T12Z`. */
  cycle: string;
  updatedAt: number;
  /** Resort id -> next 7 daily dates and compact `[precipIn, snowIn]` tuples per model. */
  resorts: Record<string, { dates: string[]; models: Record<string, [number | null, number | null][]> }>;
}

const ARCHIVE_FILE = 'forecast-archive-v1.json';
const ARCHIVE_MAX_CYCLES = 14;
const ARCHIVE_DAYS = 7;

export function utcCycleKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hour = d.getUTCHours() < 12 ? '00' : '12';
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${hour}Z`;
}

/**
 * Records a compact snapshot of the current leaderboard forecast once per 12-hour UTC cycle
 * (keeping the newest 14 cycles) for verification and future site-level bias correction.
 */
export async function archiveForecastSnapshot(weather: Snapshot<ListWeather>): Promise<boolean> {
  const cycle = utcCycleKey(weather.updatedAt);
  const existing = (await persistentCache.stored<ArchivedForecastCycle[]>(ARCHIVE_FILE)) ?? [];
  if (existing.some((c) => c.cycle === cycle)) return false;

  const resorts: ArchivedForecastCycle['resorts'] = {};
  for (const [id, payload] of Object.entries(weather.data)) {
    const daily = payload?.daily;
    if (!daily?.time?.length) continue;
    const todayLocal = new Date(weather.updatedAt + (payload.utc_offset_seconds ?? 0) * 1000)
      .toISOString()
      .slice(0, 10);
    const start = Math.max(0, daily.time.indexOf(todayLocal));
    const dates = daily.time.slice(start, start + ARCHIVE_DAYS);
    if (dates.length === 0) continue;
    const models: Record<string, [number | null, number | null][]> = {};
    for (const key of Object.keys(daily)) {
      if (!key.startsWith('precipitation_sum_')) continue;
      const modelId = key.slice('precipitation_sum_'.length);
      const prArr = daily[key] as (number | null)[];
      const sfArr = daily[`snowfall_sum_${modelId}`] as (number | null)[] | undefined;
      models[modelId] = dates.map((_, k) => {
        const p = prArr[start + k];
        const s = sfArr?.[start + k];
        return [
          p === null || p === undefined ? null : Math.round(p * 100) / 100,
          s === null || s === undefined ? null : round1(s),
        ];
      });
    }
    resorts[id] = { dates, models };
  }
  if (Object.keys(resorts).length === 0) return false;

  const next = [...existing.filter((c) => c.cycle !== cycle), { cycle, updatedAt: weather.updatedAt, resorts }]
    .sort((a, b) => a.cycle.localeCompare(b.cycle))
    .slice(-ARCHIVE_MAX_CYCLES);
  await persistentCache.forceRefresh(ARCHIVE_FILE, async () => next);
  return true;
}

export async function refreshAllSnapshots(): Promise<{
  leaderboardCount: number;
  dailySnowCount: number;
  avalancheCount: number;
}> {
  // First, because the list uses them. A morning without a refresh would be missing from the past days.
  await atMost(20_000, fetchReportedSnow(true)).catch(() => null);
  const [lb, ds, avy] = await Promise.all([
    fetchLeaderboard(true),
    fetchDailySnowReports(true),
    fetchAvalancheReport(true),
  ]);
  // Archive once per 12h cycle without blocking or failing the refresh.
  persistentCache
    .saved<ListWeather>('leaderboard-weather-v2.json', 24 * HOUR)
    .then((w) => (w ? archiveForecastSnapshot(w) : false))
    .catch((err) => console.warn('Forecast archive failed:', err instanceof Error ? err.message : err));
  return {
    leaderboardCount: lb.data.length,
    dailySnowCount: ds.data.length,
    avalancheCount: avy.data.zones.length,
  };
}

/** Throws when the elevation is unknown, because a wrong one changes the whole forecast. */
export async function fetchPointElevation(lat: number, lon: number): Promise<number> {
  return cache.getOrSet(`elev:${lat.toFixed(3)},${lon.toFixed(3)}`, 24 * 60 * 60 * 1000, async () => {
    const res = await fetchOpenMeteo(
      `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`,
      6000
    );
    if (!res.ok) throw new Error(`Elevation lookup answered ${res.status}`);
    const elevM = ((await res.json()) as { elevation?: number[] }).elevation?.[0];
    if (typeof elevM !== 'number' || !Number.isFinite(elevM)) throw new Error('No elevation for this point');
    return Math.max(0, Math.round(elevM * M_TO_FT));
  });
}

/**
 * The place search knows "Mount Hood" but not "Mt Hood", and "St. Moritz" but not "St Moritz". Some saints are
 * written out, as in "Mount Saint Helens".
 */
function spellings(query: string): string[] {
  const [, short, rest] = /^(mt|mount|st)\.?\s+(.+)$/i.exec(query) ?? [];
  if (!short) return [query];
  if (/^st$/i.test(short)) return [`St. ${rest}`, `Saint ${rest}`, query];
  return [`Mount ${rest.replace(/^st\.?\s+/i, 'Saint ')}`, query];
}

export async function geocodeLocation(query: string): Promise<CustomLocationResult[]> {
  if (!query || query.trim().length < 2) return [];
  const q = query.trim();
  return cache.getOrSet(`geo:${q.toLowerCase()}`, 60 * 60 * 1000, async () => {
    let results: {
      id: number;
      name: string;
      admin1?: string;
      country: string;
      country_code: string;
      latitude: number;
      longitude: number;
      elevation?: number;
    }[] = [];
    for (const name of spellings(q)) {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=8&language=en&format=json`;
      const res = await fetchOpenMeteo(url, 8000);
      if (!res.ok) throw new Error(`Geocoding answered ${res.status}`);
      results = ((await res.json()) as { results?: typeof results }).results ?? [];
      if (results.length > 0) break;
    }
    return results.map((r) => ({
      id: `custom-${r.id}`,
      name: r.name,
      admin1: r.admin1,
      country: r.country,
      countryCode: r.country_code,
      lat: r.latitude,
      lon: r.longitude,
      // The search marks an unknown height with -9999. The forecast looks it up.
      elevationFt: r.elevation == null || r.elevation < -500 ? null : Math.round(r.elevation * M_TO_FT),
    }));
  });
}

export async function fetchRadarFrames(): Promise<RadarFrame[]> {
  return cache.getOrSet(
    'rainviewer:frames',
    5 * 60 * 1000,
    async () => {
      const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`RainViewer answered ${res.status}`);
      const data = (await res.json()) as {
        host: string;
        radar?: { past?: { time: number; path: string }[]; nowcast?: { time: number; path: string }[] };
      };
      const all = [...(data.radar?.past ?? []), ...(data.radar?.nowcast ?? [])];
      if (all.length === 0) throw new Error('RainViewer returned no radar frames');
      return all.map((f) => ({
        time: f.time,
        path: f.path,
        // Smoothed, and without separate colors for snow, which the map's scale does not know.
        tileUrl: `${data.host}${f.path}/512/{z}/{x}/{y}/2/1_0.png`,
      }));
    },
    20 * 60 * 1000
  );
}
