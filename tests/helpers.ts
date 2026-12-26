import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RESORT_BY_ID } from '../shared/resorts.ts';
import type { HourlyForecastPoint, Resort } from '../shared/types.ts';

// Keeps tests away from the snapshots that the dev server saves.
process.env.SNOW_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'snowtracker-test-'));

export function resort(id: string): Resort {
  const found = RESORT_BY_ID.get(id);
  if (!found) throw new Error(`Unknown resort ${id}`);
  return found;
}

/** Replaces global fetch for one test. Unmatched URLs fail, so no test reaches a real API. */
export async function withFetch<T>(
  routes: [RegExp, () => Response | Promise<Response>][],
  run: (calls: string[]) => Promise<T>
): Promise<T> {
  const real = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) throw new Error(`Unmocked request: ${url}`);
    return hit[1]();
  }) as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = real;
  }
}

export const json = (body: unknown, status = 200) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function hours(count: number, patch: Partial<HourlyForecastPoint> = {}): HourlyForecastPoint[] {
  return Array.from({ length: count }, (_, i) => ({
    time: new Date(Date.UTC(2026, 0, 10, i)).toISOString().slice(0, 16),
    tempF: 20,
    feelsLikeF: 10,
    wetBulbF: 18,
    precipIn: 0,
    precipProbPct: 0,
    snowIn: 0,
    rawModelSnowIn: 0,
    rainIn: 0,
    slr: 14,
    windMph: 5,
    windGustMph: 10,
    windGustLikelyMph: 10,
    windDirDeg: 270,
    freezingLevelFt: 3000,
    snowLevelFt: 2000,
    cloudCoverPct: 20,
    humidityPct: 60,
    weatherCode: 0,
    cumulativeSnowIn: 0,
    ...patch,
  }));
}
