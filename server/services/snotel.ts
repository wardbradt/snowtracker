import type {
  SnotelData,
  SnotelDayPoint,
  SnotelHourPoint,
  SnotelStationRef,
  StationSnapshot,
} from '../../shared/types.ts';
import { RESORTS } from '../../shared/resorts.ts';
import { cache } from './cache.ts';
import { isNearResort } from '../../shared/stations.ts';
import { computeDynamicSLR, round1 } from './snowEngine.ts';

const nextDate = (date: string) => new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);

/** Daily snowfall from the resort's station. Undefined when the station is too far away to stand in for it. */
export function resortDailyNewSnow(
  station: SnotelStationRef,
  history: SnotelDayPoint[]
): Map<string, number> | undefined {
  return isNearResort(station) ? computeSnotelDailyNewSnowMap(history) : undefined;
}

/**
 * Computes compaction-free daily new snowfall from SNOTEL SWE (WTEQ) gains + observed temp (TOBS),
 * avoiding snowpack settling artifacts that under-report fresh snow in raw SNWD deltas.
 *
 * SNOTEL stamps a daily value with the day it closes: the value of December 20 is the reading at
 * midnight after December 20. Each amount here is keyed by the date that midnight begins, so the key
 * December 21 holds the snow that fell on December 20.
 */
export function computeSnotelDailyNewSnowMap(
  history: SnotelDayPoint[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1];
    const cur = history[i];
    if (Date.parse(cur.date) - Date.parse(prev.date) !== 86400000) continue;
    if ((cur.sweIn == null || prev.sweIn == null) &&
        (cur.snowDepthIn == null || prev.snowDepthIn == null)) continue;
    const sweDelta =
      cur.sweIn !== null && prev.sweIn !== null
        ? Math.max(0, cur.sweIn - prev.sweIn)
        : null;
    const depthDelta =
      cur.snowDepthIn !== null && prev.snowDepthIn !== null
        ? Math.max(0, cur.snowDepthIn - prev.snowDepthIn)
        : 0;

    // The snow pillow drifts by a step or two of 0.1 inches. Without support from the gauge or the
    // depth sensor, such a small gain on a dry day would be shown as an inch or more of new snow.
    const gaugeDelta = cur.gaugeIn != null && prev.gaugeIn != null ? cur.gaugeIn - prev.gaugeIn : null;
    const depthRose = cur.snowDepthIn === null || prev.snowDepthIn === null || depthDelta > 0;
    const drift = sweDelta !== null && sweDelta < 0.25 && gaugeDelta !== null && gaugeDelta <= 0 && !depthRose;

    let estSnow = 0;
    if (!drift && sweDelta !== null && sweDelta >= 0.05) {
      // Observed temp at SNOTEL (default ~24°F if missing); use dynamic Kuchera SLR
      const obsTempF = cur.tempF ?? prev.tempF ?? 24;
      const slr = Math.max(7.5, Math.min(16, computeDynamicSLR(obsTempF, 10)));
      const sweBasedSnow = sweDelta * slr;
      // Blend with positive depth jump when depth jump is larger (e.g., ultra-light blower snow)
      estSnow = Math.max(sweBasedSnow, depthDelta);
    } else if (depthDelta >= 2) {
      // Pure cold low-SWE blower snow before pillow registers full load
      estSnow = depthDelta;
    }

    map.set(nextDate(cur.date), round1(estSnow));
  }
  return map;
}

const AWDB_BASE = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data';

function getCurrentSkiSeasonStartIso(): string {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1; // 1-12
  const seasonStartYear = month >= 10 ? year : year - 1;
  return `${seasonStartYear}-10-01`;
}

interface AwdbValue {
  date: string;
  value?: number | null;
  median?: number | null;
}

interface AwdbElementSeries {
  stationElement: {
    elementCode: string;
  };
  timingCentralTendencies?: {
    medianPeak?: { month: number; day: number; value: number };
    medianMeltout?: { month: number; day: number };
  };
  values?: AwdbValue[];
}

interface AwdbStationResponse {
  stationTriplet: string;
  data?: AwdbElementSeries[];
}

function formatMonthDay(md?: { month: number; day: number }): string | null {
  if (!md) return null;
  const d = new Date(Date.UTC(2026, md.month - 1, md.day));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function parseHourlySeries(raw: AwdbStationResponse | undefined): {
  hourlyHistory: SnotelHourPoint[];
  change24hIn: number | null;
  latestHourlyDepth: number | null;
  latestHourlyTemp: number | null;
  latestHourlyTime: string | null;
} {
  if (!raw?.data || raw.data.length === 0) {
    return {
      hourlyHistory: [],
      change24hIn: null,
      latestHourlyDepth: null,
      latestHourlyTemp: null,
      latestHourlyTime: null,
    };
  }

  const snwd = raw.data.find((d) => d.stationElement.elementCode === 'SNWD');
  const wteq = raw.data.find((d) => d.stationElement.elementCode === 'WTEQ');
  const tobs = raw.data.find((d) => d.stationElement.elementCode === 'TOBS');

  const timeMap = new Map<string, SnotelHourPoint>();
  const ensure = (time: string): SnotelHourPoint => {
    let pt = timeMap.get(time);
    if (!pt) {
      pt = { time, snowDepthIn: null, sweIn: null, tempF: null };
      timeMap.set(time, pt);
    }
    return pt;
  };

  for (const v of snwd?.values ?? []) ensure(v.date).snowDepthIn = v.value ?? null;
  for (const v of wteq?.values ?? []) ensure(v.date).sweIn = v.value ?? null;
  for (const v of tobs?.values ?? []) ensure(v.date).tempF = v.value ?? null;

  const hourlyHistory = Array.from(timeMap.values())
    .sort((a, b) => a.time.localeCompare(b.time))
    .slice(-49); // Both ends of 48 hours

  const validDepths = hourlyHistory.filter((h) => h.snowDepthIn !== null);
  const latest = validDepths[validDepths.length - 1];
  const latestTempPt = [...hourlyHistory].reverse().find((h) => h.tempF !== null);

  let change24hIn: number | null = null;

  if (latest) {
    // Station times look like "2026-12-24 17:00".
    const dayBefore = new Date(Date.parse(`${latest.time.replace(' ', 'T')}Z`) - 86_400_000).toISOString().slice(0, 16).replace('T', ' ');
    const before = timeMap.get(dayBefore)?.snowDepthIn ?? null;
    if (before !== null) change24hIn = Math.round((latest.snowDepthIn! - before) * 10) / 10;
  }

  return {
    hourlyHistory,
    change24hIn,
    latestHourlyDepth: latest?.snowDepthIn ?? null,
    latestHourlyTemp: latestTempPt?.tempF ?? null,
    latestHourlyTime: latest?.time ?? null,
  };
}

/** The readings of each day, oldest first. */
function dayPoints(raw: AwdbStationResponse): SnotelDayPoint[] {
  const dateMap = new Map<string, SnotelDayPoint>();
  const read = (code: string, put: (pt: SnotelDayPoint, v: AwdbValue) => void) => {
    for (const v of raw.data?.find((d) => d.stationElement.elementCode === code)?.values ?? []) {
      let pt = dateMap.get(v.date);
      if (!pt) {
        pt = { date: v.date, snowDepthIn: null, sweIn: null, medianSweIn: null, tempF: null };
        dateMap.set(v.date, pt);
      }
      put(pt, v);
    }
  };
  read('SNWD', (pt, v) => (pt.snowDepthIn = v.value ?? null));
  read('WTEQ', (pt, v) => {
    pt.sweIn = v.value ?? null;
    pt.medianSweIn = v.median ?? null;
  });
  read('TOBS', (pt, v) => (pt.tempF = v.value ?? null));
  read('PREC', (pt, v) => (pt.gaugeIn = v.value ?? null));
  read('PRCPSA', (pt, v) => (pt.precipIn = v.value ?? null));
  read('TMIN', (pt, v) => (pt.lowF = v.value ?? null));
  read('TMAX', (pt, v) => (pt.highF = v.value ?? null));
  return Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function parseStationData(
  station: SnotelStationRef,
  dailyRaw: AwdbStationResponse | undefined,
  hourlyRaw?: AwdbStationResponse | undefined
): SnotelData | null {
  if (!dailyRaw?.data || dailyRaw.data.length === 0) return null;

  const wteqSeries = dailyRaw.data.find((d) => d.stationElement.elementCode === 'WTEQ');
  const history = dayPoints(dailyRaw);

  const latestWithDepth = [...history].reverse().find((h) => h.snowDepthIn !== null);
  const latestWithSwe = [...history].reverse().find((h) => h.sweIn !== null);
  const latestWithTemp = [...history].reverse().find((h) => h.tempF !== null);

  let change24hIn: number | null = null;
  let change72hIn: number | null = null;

  if (latestWithDepth) {
    const idx = history.indexOf(latestWithDepth);
    if (idx >= 1 && history[idx - 1].snowDepthIn !== null) {
      change24hIn =
        Math.round((latestWithDepth.snowDepthIn! - history[idx - 1].snowDepthIn!) * 10) / 10;
    }
    if (idx >= 3 && history[idx - 3].snowDepthIn !== null) {
      change72hIn =
        Math.round((latestWithDepth.snowDepthIn! - history[idx - 3].snowDepthIn!) * 10) / 10;
    }
  }

  let percentOfNormal: number | null = null;
  if (
    latestWithSwe?.sweIn !== null &&
    latestWithSwe?.sweIn !== undefined &&
    latestWithSwe?.medianSweIn !== null &&
    latestWithSwe?.medianSweIn !== undefined &&
    latestWithSwe.medianSweIn > 0.1
  ) {
    percentOfNormal = Math.round((latestWithSwe.sweIn / latestWithSwe.medianSweIn) * 100);
  }

  const peakMeta = wteqSeries?.timingCentralTendencies?.medianPeak;
  const meltMeta = wteqSeries?.timingCentralTendencies?.medianMeltout;
  let hourly = parseHourlySeries(hourlyRaw);
  // A depth sensor that stopped can leave an hourly reading older than the daily one.
  if (latestWithDepth && (hourly.latestHourlyTime ?? '') < latestWithDepth.date) {
    hourly = { ...hourly, latestHourlyDepth: null, latestHourlyTime: null };
  }

  const dailyNewSnowMap = computeSnotelDailyNewSnowMap(history);
  const seasonStart = getCurrentSkiSeasonStartIso();
  let seasonSum = 0;
  let hasSeasonPoints = false;
  for (const [dt, val] of dailyNewSnowMap.entries()) {
    if (dt >= seasonStart) {
      seasonSum += val;
      hasSeasonPoints = true;
    }
  }

  return {
    station,
    currentSnowDepthIn: hourly.latestHourlyDepth ?? latestWithDepth?.snowDepthIn ?? null,
    // The change up to the depth shown, which is hourly when the station reports hourly.
    change24hIn: hourly.latestHourlyDepth === null ? change24hIn : hourly.change24hIn,
    change72hIn,
    overnightGainIn: null, // Needs the resort's clock, see onResortClock
    seasonSnowIn: hasSeasonPoints ? Math.round(seasonSum) : null,
    currentSweIn: latestWithSwe?.sweIn ?? null,
    medianSweIn: latestWithSwe?.medianSweIn ?? null,
    percentOfNormal,
    currentTempF: hourly.latestHourlyTemp ?? latestWithTemp?.tempF ?? null,
    medianPeakSweIn: peakMeta ? Math.round(peakMeta.value * 10) / 10 : null,
    medianPeakDate: formatMonthDay(peakMeta),
    medianMeltoutDate: formatMonthDay(meltMeta),
    lastUpdated: hourly.latestHourlyTime ?? latestWithDepth?.date ?? latestWithSwe?.date ?? null,
    history,
    seasonHistory: history,
    hourlyHistory: hourly.hourlyHistory,
  };
}

/**
 * Stations everywhere report in Pacific Standard Time, or Alaska's, all year. This puts their hours on the
 * resort's clock, and finds the gain since 4 PM there, when the lifts close.
 */
export function onResortClock(data: SnotelData, utcOffsetSeconds: number): SnotelData {
  const stationOffsetHours = data.station.triplet.includes(':AK:') ? -9 : -8;
  const shiftMs = (utcOffsetSeconds - stationOffsetHours * 3600) * 1000;
  const onClock = (time: string) =>
    new Date(Date.parse(`${time.replace(' ', 'T')}Z`) + shiftMs).toISOString().slice(0, 16).replace('T', ' ');

  const hourlyHistory = data.hourlyHistory.map((h) => ({ ...h, time: onClock(h.time) }));
  // A date without an hour is a daily reading, so the hourly ones are out of date or missing.
  if (!data.lastUpdated || data.lastUpdated.length <= 10) return { ...data, hourlyHistory, overnightGainIn: null };

  const lastUpdated = onClock(data.lastUpdated);
  const at4pm = hourlyHistory
    .filter((h) => h.snowDepthIn !== null && h.time < lastUpdated && h.time.endsWith('16:00'))
    .at(-1);
  const overnightGainIn =
    at4pm && data.currentSnowDepthIn !== null
      ? Math.round((data.currentSnowDepthIn - at4pm.snowDepthIn!) * 10) / 10
      : null;
  return { ...data, hourlyHistory, lastUpdated, overnightGainIn };
}

async function awdb(query: string, timeoutMs: number): Promise<AwdbStationResponse[]> {
  const res = await fetch(`${AWDB_BASE}?${query}`, {
    headers: { 'User-Agent': 'SnowTracker/1.0' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`SNOTEL answered ${res.status}`);
  return (await res.json()) as AwdbStationResponse[];
}

/** Null when the station has no data. Throws when SNOTEL cannot be reached. */
export async function fetchSnotelForStation(
  station: SnotelStationRef,
  days = 30
): Promise<SnotelData | null> {
  const readings = await cache.getOrSet(`snotel:v4:${station.triplet}:${days}`, 20 * 60 * 1000, async () => {
    const query = `stationTriplets=${encodeURIComponent(station.triplet)}&elements=SNWD,WTEQ,TOBS,PREC`;
    const [daily, hourly] = await Promise.all([
      awdb(
        `${query}&duration=DAILY&beginDate=${getCurrentSkiSeasonStartIso()}&endDate=0&centralTendencyType=MEDIAN`,
        12000
      ),
      // Relative dates count hours here, not days.
      awdb(`${query}&duration=HOURLY&beginDate=-48&endDate=0`, 12000).catch(() => []),
    ]);
    const parsed = parseStationData(station, daily[0], hourly[0]);
    // Keep the whole season in seasonHistory and trim the default view.
    return parsed && { ...parsed, history: parsed.history.slice(-days) };
  });
  // Resorts sharing a station have the same readings but different distances to it.
  return readings && { ...readings, station };
}

export interface StationDay {
  snowIn: number;
  liquidIn: number | null;
  lowF: number | null;
  highF: number | null;
}

/** Above this the app's snow ratio is zero: what falls is rain. */
const RAIN_F = 34.5;
/** Fresh snow is rarely lighter than this many inches per inch of water. */
const LIGHTEST_SNOW = 20;

/**
 * Past days at a station, by date. Snowfall is the same estimate as in the snow reports, within what the other sensors
 * allow. In records since 2000 there are days when the snowpack soaked up rain (121" at Alpental on 2009-01-06) or the
 * depth sensor came back from a failure (91" at Vail on 2008-04-11).
 */
export function stationDays(history: SnotelDayPoint[]): Map<string, StationDay> {
  const estimates = computeSnotelDailyNewSnowMap(history);
  const days = new Map<string, StationDay>();
  history.forEach((cur, i) => {
    const estimate = estimates.get(nextDate(cur.date));
    if (estimate === undefined) return;
    const prev = history[i - 1];

    const inRange = (f: number | null | undefined) => (f != null && f >= -50 && f <= 100 ? f : null);
    let lowF = inRange(cur.lowF);
    let highF = inRange(cur.highF);
    if (lowF !== null && highF !== null && lowF > highF) lowF = highF = null;
    const meanF = lowF !== null && highF !== null ? (lowF + highF) / 2 : cur.tempF;
    const rain = meanF !== null && meanF >= RAIN_F && (cur.tempF ?? meanF) >= RAIN_F;

    const pillow = cur.sweIn !== null && prev.sweIn !== null ? Math.max(0, cur.sweIn - prev.sweIn) : null;
    // The gauge starts again from zero on October 1.
    const gauge =
      cur.gaugeIn == null || prev.gaugeIn == null
        ? null
        : Math.max(0, cur.date.endsWith('-10-01') ? cur.gaugeIn : cur.gaugeIn - prev.gaugeIn);
    // Wind keeps snow out of the gauge, so the pillow may gain more, but not many times as much.
    const water =
      pillow === null ? gauge : gauge === null ? pillow : Math.max(gauge, Math.min(pillow, 2 * gauge + 0.5));
    const byWater = water === null ? Infinity : (water + 0.1) * LIGHTEST_SNOW;
    // In a day, fresh snow settles by up to about half and the snow below it by up to about 15%.
    const byDepth =
      cur.snowDepthIn === null || prev.snowDepthIn === null || (cur.snowDepthIn === 0 && (cur.sweIn ?? 0) >= 1)
        ? Infinity
        : 2 * Math.max(0, cur.snowDepthIn - prev.snowDepthIn) + 0.15 * prev.snowDepthIn + 2;

    days.set(cur.date, {
      snowIn: rain ? 0 : round1(Math.min(estimate, byWater, byDepth)),
      liquidIn: cur.precipIn ?? gauge,
      lowF,
      highF,
    });
  });
  return days;
}

/** Past days at a station from `first` to `last`. Throws when SNOTEL cannot be reached. */
export function fetchStationDays(
  station: SnotelStationRef,
  first: string,
  last: string
): Promise<Map<string, StationDay>> {
  return cache.getOrSet(`snotel:days:${station.triplet}:${first}:${last}`, 30 * 60 * 1000, async () => {
    // The first day needs the reading at the end of the day before.
    const before = new Date(Date.parse(first) - 86_400_000).toISOString().slice(0, 10);
    const [raw] = await awdb(
      `stationTriplets=${encodeURIComponent(station.triplet)}&elements=SNWD,WTEQ,TOBS,PREC,PRCPSA,TMIN,TMAX` +
        `&duration=DAILY&beginDate=${before}&endDate=${last}`,
      12000
    );
    return raw ? stationDays(dayPoints(raw)) : new Map<string, StationDay>();
  });
}

export async function fetchMultiStationSnapshots(
  stations: SnotelStationRef[]
): Promise<StationSnapshot[]> {
  if (stations.length === 0) return [];
  const triplets = stations.map((s) => s.triplet).join(',');
  return cache.getOrSet(`snotel:multi:${triplets}`, 20 * 60 * 1000, async () => {
    const json = await awdb(
      `stationTriplets=${encodeURIComponent(triplets)}&elements=SNWD,WTEQ,TOBS` +
        `&duration=DAILY&beginDate=-4&endDate=0&centralTendencyType=MEDIAN`,
      12000
    );
    const byTriplet = new Map(json.map((s) => [s.stationTriplet, s]));

    const snapshots: StationSnapshot[] = [];
    for (const st of stations) {
      const parsed = parseStationData(st, byTriplet.get(st.triplet));
      if (parsed) {
        snapshots.push({
          station: st,
          snowDepthIn: parsed.currentSnowDepthIn,
          change24hIn: parsed.change24hIn,
          sweIn: parsed.currentSweIn,
          percentOfNormal: parsed.percentOfNormal,
          tempF: parsed.currentTempF,
          lastUpdated: parsed.lastUpdated,
        });
      }
    }
    return snapshots;
  });
}

export interface SnotelSummaryMapEntry {
  depthIn: number | null;
  change24hIn: number | null;
  sweNewSnow24hIn: number | null;
  seasonSnowIn: number | null;
  dailyNewSnowByDate: Map<string, number> | undefined;
  pctNormal: number | null;
}

export async function fetchAllSnotelSummaries(): Promise<Map<string, SnotelSummaryMapEntry>> {
  return cache.getOrSet('snotel:all-summaries:v3', 30 * 60 * 1000, async () => {
    const result = new Map<string, SnotelSummaryMapEntry>();
    const resortsWithSnotel = RESORTS.filter((r) => r.snotel && isNearResort(r.snotel));
    const triplets = Array.from(new Set(resortsWithSnotel.map((r) => r.snotel!.triplet)));
    if (triplets.length === 0) return result;

    const json = await awdb(
      `stationTriplets=${encodeURIComponent(triplets.join(','))}&elements=SNWD,WTEQ,TOBS,PREC` +
        `&duration=DAILY&beginDate=${getCurrentSkiSeasonStartIso()}&endDate=0&centralTendencyType=MEDIAN`,
      18000
    );
    const byTriplet = new Map(json.map((s) => [s.stationTriplet, s]));

    for (const resort of resortsWithSnotel) {
      const parsed = parseStationData(resort.snotel!, byTriplet.get(resort.snotel!.triplet));
      if (!parsed) continue;
      const newSnow = computeSnotelDailyNewSnowMap(parsed.history);
      const latestDate = parsed.history[parsed.history.length - 1]?.date;
      result.set(resort.id, {
        depthIn: parsed.currentSnowDepthIn,
        change24hIn: parsed.change24hIn,
        sweNewSnow24hIn: latestDate ? (newSnow.get(nextDate(latestDate)) ?? null) : null,
        seasonSnowIn: parsed.seasonSnowIn,
        dailyNewSnowByDate: resortDailyNewSnow(resort.snotel!, parsed.history),
        pctNormal: parsed.percentOfNormal,
      });
    }
    return result;
  });
}
