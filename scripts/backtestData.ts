import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { SnotelDayPoint } from '../shared/types.ts';
import { MODELS, rebuildEuroSnowfall, VARS, type Archive } from './backtestLib.ts';

const CACHE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.cache/backtest');
const AWDB = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let nextForecastAt = 0;

/** Downloads once and keeps the answer, so an interrupted run continues where it stopped. */
export async function cachedJson<T>(name: string, url: string, gapMs = 0): Promise<T> {
  const file = path.join(CACHE_DIR, `${name}.json.gz`);
  if (fs.existsSync(file)) return JSON.parse(gunzipSync(fs.readFileSync(file)).toString()) as T;
  for (let attempt = 1; ; attempt++) {
    await sleep(Math.max(0, nextForecastAt - Date.now()));
    if (gapMs > 0) nextForecastAt = Date.now() + gapMs;
    const res = await fetch(url, { signal: AbortSignal.timeout(90_000) }).catch((err: Error) => err);
    if (res instanceof Response && res.ok) {
      const text = await res.text();
      const data = JSON.parse(text) as T;
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, gzipSync(text));
      fs.renameSync(`${file}.tmp`, file);
      console.error(`downloaded ${name}`);
      return data;
    }
    const problem = res instanceof Response ? `${res.status} ${(await res.text()).slice(0, 200)}` : res.message;
    // An hourly or daily limit will not clear while waiting here.
    if (attempt === 4 || /hourly|daily/i.test(problem)) {
      throw new Error(`Could not download ${name}: ${problem}\nFinished downloads are kept. Run it again later.`);
    }
    await sleep(65_000 * attempt);
  }
}

export interface Station {
  triplet: string;
  name: string;
  lat: number;
  lon: number;
  elevationFt: number;
}

interface AwdbStation {
  stationTriplet: string;
  name: string;
  latitude: number;
  longitude: number;
  elevation: number;
}

/** Every active SNOTEL station in the western states. */
export async function fetchStations(): Promise<Station[]> {
  const list = await cachedJson<AwdbStation[]>(
    'stations',
    `${AWDB}/stations?stationTriplets=${encodeURIComponent('*:*:SNTL')}&activeOnly=true`
  );
  return list.map((s) => ({
    triplet: s.stationTriplet,
    name: s.name,
    lat: s.latitude,
    lon: s.longitude,
    elevationFt: s.elevation,
  }));
}

export type StationDay = SnotelDayPoint & { gaugeIn: number | null; avgTempF: number | null };

interface AwdbData {
  stationTriplet: string;
  data?: { stationElement: { elementCode: string }; values?: { date: string; value?: number | null }[] }[];
}

export async function fetchStationDays(
  name: string,
  triplets: string[],
  begin: string,
  end: string
): Promise<Map<string, StationDay[]>> {
  const out = new Map<string, StationDay[]>();
  for (let i = 0; i < triplets.length; i += 20) {
    const raw = await cachedJson<AwdbData[]>(
      `snotel-${name}-${i / 20}`,
      `${AWDB}/data?stationTriplets=${encodeURIComponent(triplets.slice(i, i + 20).join(','))}` +
        `&elements=WTEQ,SNWD,TOBS,PREC,TAVG&duration=DAILY&beginDate=${begin}&endDate=${end}`
    );
    for (const station of raw) {
      const byDate = new Map<string, StationDay>();
      const fields = { WTEQ: 'sweIn', SNWD: 'snowDepthIn', TOBS: 'tempF', PREC: 'gaugeIn', TAVG: 'avgTempF' } as const;
      for (const series of station.data ?? []) {
        const field = fields[series.stationElement.elementCode as keyof typeof fields];
        if (!field) continue;
        for (const v of series.values ?? []) {
          const day =
            byDate.get(v.date) ??
            ({ date: v.date, sweIn: null, medianSweIn: null, snowDepthIn: null, tempF: null, gaugeIn: null, avgTempF: null } satisfies StationDay);
          day[field] = v.value ?? null;
          byDate.set(v.date, day);
        }
      }
      out.set(station.stationTriplet, [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)));
    }
  }
  return out;
}

/** What each model said about every hour `lead` days ahead, at the station's position and elevation. */
export async function fetchArchive(station: Station, lead: number, begin: string, end: string): Promise<Archive> {
  const suffix = `_previous_day${lead}`;
  const raw = await cachedJson<{ hourly: Record<string, (number | null)[]> & { time: string[] } }>(
    `forecast-${station.triplet.replaceAll(':', '-')}-day${lead}-${begin}-${end}`,
    `https://previous-runs-api.open-meteo.com/v1/forecast?latitude=${station.lat}&longitude=${station.lon}` +
      `&elevation=${Math.round(station.elevationFt * 0.3048)}&hourly=${VARS.map((v) => v + suffix).join(',')}` +
      `&models=${MODELS.join(',')}&start_date=${begin}&end_date=${end}` +
      `&timezone=UTC&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch`,
    // Each request counts as roughly 30 calls and Open-Meteo allows 600 a minute.
    4000
  );
  const series: Archive['series'] = {};
  for (const m of MODELS) for (const v of VARS) series[`${v}_${m}`] = raw.hourly[`${v}${suffix}_${m}`] ?? [];
  series.snowfall_ecmwf_ifs025 = rebuildEuroSnowfall(
    series.precipitation_ecmwf_ifs025,
    series.temperature_2m_ecmwf_ifs025
  );
  return { time: raw.hourly.time, series };
}
