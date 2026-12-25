import type { SnotelDayPoint } from '../shared/types.ts';
import { computeSnotelDailyNewSnowMap } from '../server/services/snotel.ts';
import { extractDailySnowBlend } from '../server/services/openMeteo.ts';
import { buildApexForecast } from '../server/services/snowEngine.ts';

export const MODELS = ['ncep_nbm_conus', 'ecmwf_ifs025', 'gfs_seamless', 'gem_seamless', 'icon_seamless'] as const;
export type Model = (typeof MODELS)[number];
export const VARS = [
  'snowfall',
  'precipitation',
  'temperature_2m',
  'relative_humidity_2m',
  'wind_speed_10m',
] as const;
type Var = (typeof VARS)[number];
type Series = (number | null)[];

/** One archived forecast in UTC hours, keyed like `snowfall_gfs_seamless`. */
export interface Archive {
  time: string[];
  series: Record<string, Series>;
}

export interface DayForecast {
  /** Snow as the resort page computes it from hourly data. */
  apex: number;
  /** Snow as the resort list computes it from daily sums. */
  daily: number;
  /** Each model after the app's own snow ratio step. */
  app: Partial<Record<Model, number>>;
  /** Each model's own snowfall. */
  native: Partial<Record<Model, number>>;
  /** Each model's rain and melted snow. */
  liquid: Partial<Record<Model, number>>;
  /** Mean humidity over the hours with precipitation, weighted by amount. */
  wetHumidityPct: number | null;
}

/**
 * SNOTEL days run from midnight to midnight Pacific Standard Time, which is 08:00 UTC. Open-Meteo
 * stamps hourly amounts at the end of the hour, so the day's first hour is stamped 09:00 UTC.
 */
export function snotelDayStart(time: string[], date: string): number {
  return time.indexOf(`${date}T09:00`);
}

/** The archive has no Euro snowfall. Open-Meteo derives it as 7:1 snow from the model's frozen part. */
export function rebuildEuroSnowfall(precip: Series, tempF: Series): Series {
  return precip.map((p, i) => (p == null || tempF[i] == null ? null : tempF[i]! < 32 ? p * 7 : 0));
}

const complete = (values: Series): values is number[] => values.length === 24 && values.every((v) => v != null);
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Runs the app's own forecast code on one archived day. Null when any expected model is incomplete. */
export function forecastDay(
  archive: Archive,
  date: string,
  elevationFt: number,
  expected: readonly Model[],
  start = snotelDayStart(archive.time, date)
): DayForecast | null {
  if (start < 0) return null;
  const hourly: Record<string, string[] | Series> = {
    // The hours are relabeled as one calendar day, because the app groups by date.
    time: Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, '0')}:00`),
  };
  const daily: Record<string, string[] | Series> = { time: [date] };
  const out: DayForecast = { apex: 0, daily: 0, app: {}, native: {}, liquid: {}, wetHumidityPct: null };
  let wet = 0;
  let wetHumidity = 0;
  for (const m of expected) {
    const day = {} as Record<Var, number[]>;
    for (const v of VARS) {
      const values = (archive.series[`${v}_${m}`] ?? []).slice(start, start + 24);
      if (!complete(values)) return null;
      day[v] = values;
      hourly[`${v}_${m}`] = values;
    }
    daily[`snowfall_sum_${m}`] = [total(day.snowfall)];
    daily[`precipitation_sum_${m}`] = [total(day.precipitation)];
    daily[`temperature_2m_max_${m}`] = [Math.max(...day.temperature_2m)];
    daily[`temperature_2m_min_${m}`] = [Math.min(...day.temperature_2m)];
    daily[`wind_speed_10m_max_${m}`] = [Math.max(...day.wind_speed_10m)];
    out.native[m] = total(day.snowfall);
    out.liquid[m] = total(day.precipitation);
    day.precipitation.forEach((p, h) => {
      wet += p;
      wetHumidity += p * day.relative_humidity_2m[h];
    });
  }
  const apex = buildApexForecast({
    hourly: hourly as Parameters<typeof buildApexForecast>[0]['hourly'],
    queriedElevationFt: elevationFt,
  }).dailyPoints[0];
  const board = extractDailySnowBlend(
    daily as unknown as Parameters<typeof extractDailySnowBlend>[0],
    0,
    0,
    'north-america'
  );
  if (!apex || !board) return null;
  out.apex = apex.snowIn;
  out.daily = board.blended;
  for (const m of expected) out.app[m] = apex.modelSnow[m];
  out.wetHumidityPct = wet >= 0.1 ? wetHumidity / wet : null;
  return out;
}

export interface Observation {
  snowIn: number;
  sweGainIn: number;
  depthGainIn: number | null;
  gaugeIn: number | null;
  tempF: number | null;
}

/** What the station measured on each day. SNOTEL stamps a reading with the day it closes. */
export function observations(
  history: (SnotelDayPoint & { gaugeIn: number | null; avgTempF: number | null })[]
): Map<string, Observation> {
  const snow = computeSnotelDailyNewSnowMap(history);
  const out = new Map<string, Observation>();
  for (let i = 1; i < history.length; i++) {
    const [prev, cur] = [history[i - 1], history[i]];
    const snowIn = snow.get(new Date(Date.parse(cur.date) + 86_400_000).toISOString().slice(0, 10));
    if (snowIn === undefined || cur.sweIn === null || prev.sweIn === null) continue;
    out.set(cur.date, {
      snowIn,
      sweGainIn: Math.max(0, cur.sweIn - prev.sweIn),
      depthGainIn:
        cur.snowDepthIn === null || prev.snowDepthIn === null ? null : cur.snowDepthIn - prev.snowDepthIn,
      gaugeIn: cur.gaugeIn === null || prev.gaugeIn === null ? null : Math.max(0, cur.gaugeIn - prev.gaugeIn),
      tempF: cur.avgTempF,
    });
  }
  return out;
}

export interface Score {
  n: number;
  bias: number;
  mae: number;
}

export function score(pairs: { forecast: number; observed: number }[]): Score {
  const n = pairs.length;
  if (n === 0) return { n, bias: NaN, mae: NaN };
  return {
    n,
    bias: pairs.reduce((a, p) => a + p.forecast - p.observed, 0) / n,
    mae: pairs.reduce((a, p) => a + Math.abs(p.forecast - p.observed), 0) / n,
  };
}

/**
 * 95% interval for the mean of `values`, resampling whole blocks. One storm covers several days and
 * stations, so single station-days are not independent.
 */
export function blockInterval(values: { block: string; value: number }[], rounds = 2000): [number, number] {
  const blocks = new Map<string, { sum: number; n: number }>();
  for (const { block, value } of values) {
    const b = blocks.get(block) ?? { sum: 0, n: 0 };
    b.sum += value;
    b.n++;
    blocks.set(block, b);
  }
  const list = [...blocks.values()];
  // A fixed seed keeps repeated runs identical.
  let state = 1;
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const means = Array.from({ length: rounds }, () => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const b = list[Math.floor(random() * list.length)];
      sum += b.sum;
      n += b.n;
    }
    return sum / n;
  }).sort((a, b) => a - b);
  return [means[Math.floor(rounds * 0.025)], means[Math.floor(rounds * 0.975)]];
}
