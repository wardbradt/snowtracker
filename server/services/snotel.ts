import type {
  SnotelData,
  SnotelDayPoint,
  SnotelHourPoint,
  SnotelStationRef,
  StationSnapshot,
} from '../../shared/types.ts';
import { RESORTS } from '../../shared/resorts.ts';
import { cache } from './cache.ts';
import { computeDynamicSLR, round1 } from './snowEngine.ts';

/**
 * Computes compaction-free daily new snowfall from SNOTEL SWE (WTEQ) gains + observed temp (TOBS),
 * avoiding snowpack settling artifacts that under-report fresh snow in raw SNWD deltas.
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

    let estSnow = 0;
    if (sweDelta !== null && sweDelta >= 0.05) {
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

    map.set(cur.date, round1(estSnow));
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
  overnightGainIn: number | null;
  hourlyChange12hIn: number | null;
  latestHourlyDepth: number | null;
  latestHourlyTemp: number | null;
  latestHourlyTime: string | null;
} {
  if (!raw?.data || raw.data.length === 0) {
    return {
      hourlyHistory: [],
      overnightGainIn: null,
      hourlyChange12hIn: null,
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
    .slice(-48); // Last 48 hours

  const validDepths = hourlyHistory.filter((h) => h.snowDepthIn !== null);
  const latest = validDepths[validDepths.length - 1];
  const latestTempPt = [...hourlyHistory].reverse().find((h) => h.tempF !== null);

  let hourlyChange12hIn: number | null = null;
  let overnightGainIn: number | null = null;

  if (latest && validDepths.length >= 2) {
    const idx12 = Math.max(0, validDepths.length - 13);
    hourlyChange12hIn =
      Math.round((latest.snowDepthIn! - validDepths[idx12].snowDepthIn!) * 10) / 10;

    // Find most recent 16:00 (4 PM lifts close) reading prior to latest
    const prev4pm = [...validDepths]
      .slice(0, -1)
      .reverse()
      .find((h) => h.time.endsWith('16:00'));

    if (prev4pm) {
      overnightGainIn =
        Math.round((latest.snowDepthIn! - prev4pm.snowDepthIn!) * 10) / 10;
    } else {
      overnightGainIn = hourlyChange12hIn;
    }
  }

  return {
    hourlyHistory,
    overnightGainIn,
    hourlyChange12hIn,
    latestHourlyDepth: latest?.snowDepthIn ?? null,
    latestHourlyTemp: latestTempPt?.tempF ?? null,
    latestHourlyTime: latest?.time ?? null,
  };
}

function parseStationData(
  station: SnotelStationRef,
  dailyRaw: AwdbStationResponse | undefined,
  hourlyRaw?: AwdbStationResponse | undefined
): SnotelData | null {
  if (!dailyRaw?.data || dailyRaw.data.length === 0) return null;

  const snwdSeries = dailyRaw.data.find((d) => d.stationElement.elementCode === 'SNWD');
  const wteqSeries = dailyRaw.data.find((d) => d.stationElement.elementCode === 'WTEQ');
  const tobsSeries = dailyRaw.data.find((d) => d.stationElement.elementCode === 'TOBS');

  const dateMap = new Map<string, SnotelDayPoint>();
  const ensure = (date: string): SnotelDayPoint => {
    let pt = dateMap.get(date);
    if (!pt) {
      pt = { date, snowDepthIn: null, sweIn: null, medianSweIn: null, tempF: null };
      dateMap.set(date, pt);
    }
    return pt;
  };

  for (const v of snwdSeries?.values ?? []) ensure(v.date).snowDepthIn = v.value ?? null;
  for (const v of wteqSeries?.values ?? []) {
    const pt = ensure(v.date);
    pt.sweIn = v.value ?? null;
    pt.medianSweIn = v.median ?? null;
  }
  for (const v of tobsSeries?.values ?? []) ensure(v.date).tempF = v.value ?? null;

  const history = Array.from(dateMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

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
  const hourly = parseHourlySeries(hourlyRaw);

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
    change24hIn,
    change72hIn,
    overnightGainIn: hourly.overnightGainIn,
    hourlyChange12hIn: hourly.hourlyChange12hIn,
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

export async function fetchSnotelForStation(
  station: SnotelStationRef,
  days = 30
): Promise<SnotelData | null> {
  return cache.getOrSet(`snotel:v3:${station.triplet}:${days}`, 20 * 60 * 1000, async () => {
    try {
      const seasonStart = getCurrentSkiSeasonStartIso();
      const dailyUrl = `${AWDB_BASE}?stationTriplets=${encodeURIComponent(
        station.triplet
      )}&elements=SNWD,WTEQ,TOBS&duration=DAILY&beginDate=${seasonStart}&endDate=0&centralTendencyType=MEDIAN`;

      const hourlyUrl = `${AWDB_BASE}?stationTriplets=${encodeURIComponent(
        station.triplet
      )}&elements=SNWD,WTEQ,TOBS&duration=HOURLY&beginDate=-2&endDate=0`;

      const [dailyRes, hourlyRes] = await Promise.all([
        fetch(dailyUrl, {
          headers: { 'User-Agent': 'SnowTracker/1.0' },
          signal: AbortSignal.timeout(12000),
        }),
        fetch(hourlyUrl, {
          headers: { 'User-Agent': 'SnowTracker/1.0' },
          signal: AbortSignal.timeout(12000),
        }).catch(() => null),
      ]);

      if (!dailyRes.ok) return null;
      const dailyJson = (await dailyRes.json()) as AwdbStationResponse[];
      const hourlyJson =
        hourlyRes && hourlyRes.ok
          ? ((await hourlyRes.json()) as AwdbStationResponse[])
          : [];

      const parsed = parseStationData(station, dailyJson[0], hourlyJson[0]);
      if (parsed) {
        parsed.seasonHistory = parsed.history;
        if (parsed.history.length > days) {
          // Keep full seasonSnowIn & seasonHistory from Oct 1, trim default 30d history for quick view
          parsed.history = parsed.history.slice(-days);
        }
      }
      return parsed;
    } catch {
      return null;
    }
  });
}

export async function fetchMultiStationSnapshots(
  stations: SnotelStationRef[]
): Promise<StationSnapshot[]> {
  if (stations.length === 0) return [];
  const triplets = stations.map((s) => s.triplet).join(',');
  return cache.getOrSet(`snotel:multi:${triplets}`, 20 * 60 * 1000, async () => {
    try {
      const url = `${AWDB_BASE}?stationTriplets=${encodeURIComponent(
        triplets
      )}&elements=SNWD,WTEQ,TOBS&duration=DAILY&beginDate=-4&endDate=0&centralTendencyType=MEDIAN`;

      const res = await fetch(url, {
        headers: { 'User-Agent': 'SnowTracker/1.0' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) return [];
      const json = (await res.json()) as AwdbStationResponse[];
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
    } catch {
      return [];
    }
  });
}

export interface SnotelSummaryMapEntry {
  depthIn: number | null;
  change24hIn: number | null;
  sweNewSnow24hIn: number | null;
  seasonSnowIn: number | null;
  dailyNewSnowByDate: Map<string, number>;
  pctNormal: number | null;
}

export async function fetchAllSnotelSummaries(): Promise<Map<string, SnotelSummaryMapEntry>> {
  return cache.getOrSet('snotel:all-summaries:v3', 30 * 60 * 1000, async () => {
    const result = new Map<string, SnotelSummaryMapEntry>();
    const resortsWithSnotel = RESORTS.filter((r) => r.snotel);
    const triplets = Array.from(new Set(resortsWithSnotel.map((r) => r.snotel!.triplet)));
    if (triplets.length === 0) return result;

    try {
      const seasonStart = getCurrentSkiSeasonStartIso();
      const url = `${AWDB_BASE}?stationTriplets=${encodeURIComponent(
        triplets.join(',')
      )}&elements=SNWD,WTEQ,TOBS&duration=DAILY&beginDate=${seasonStart}&endDate=0&centralTendencyType=MEDIAN`;

      const res = await fetch(url, {
        headers: { 'User-Agent': 'SnowTracker/1.0' },
        signal: AbortSignal.timeout(18000),
      });
      if (!res.ok) return result;
      const json = (await res.json()) as AwdbStationResponse[];
      const byTriplet = new Map(json.map((s) => [s.stationTriplet, s]));

      for (const resort of resortsWithSnotel) {
        const parsed = parseStationData(
          resort.snotel!,
          byTriplet.get(resort.snotel!.triplet)
        );
        if (parsed) {
          const dailyNewSnowByDate = computeSnotelDailyNewSnowMap(parsed.history);
          const latestDate = parsed.history[parsed.history.length - 1]?.date;
          const sweNewSnow24hIn = latestDate
            ? (dailyNewSnowByDate.get(latestDate) ?? null)
            : null;
          result.set(resort.id, {
            depthIn: parsed.currentSnowDepthIn,
            change24hIn: parsed.change24hIn,
            sweNewSnow24hIn,
            seasonSnowIn: parsed.seasonSnowIn,
            dailyNewSnowByDate,
            pctNormal: parsed.percentOfNormal,
          });
        }
      }
    } catch {
      // Non-fatal
    }
    return result;
  });
}
