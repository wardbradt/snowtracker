import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request, Response as ExpressResponse } from 'express';
import { weatherExplorer } from '../server/services/weatherExplorer.ts';
import { countSnowDays, type ModelRuns } from '../shared/weatherExplorer.ts';
import { json, withFetch } from './helpers.ts';

test('the current run is not shown again as the forecast of one or two days ago', async () => {
  const HOUR = 3_600_000;
  const offset = -8 * 3600;
  const midnight = Math.floor((Date.now() + offset * 1000) / (24 * HOUR)) * 24 * HOUR;
  const time = Array.from({ length: 16 * 24 }, (_, i) => new Date(midnight + i * HOUR).toISOString().slice(0, 16));
  const fields = ['snowfall', 'precipitation'].flatMap((f) => [f, `${f}_previous_day1`, `${f}_previous_day2`]);
  const hourly = { time, ...Object.fromEntries(fields.map((f) => [`${f}_gfs_seamless`, time.map(() => 0.1)])) };

  let body: ModelRuns | undefined;
  const res = { setHeader() {}, status() { return res; }, json(b: ModelRuns) { body = b; } };
  const query = { kind: 'runs', lat: '39.2', lon: '-120.2', elevation: '7800' };
  await withFetch([[/previous-runs-api/, json({ utc_offset_seconds: offset, hourly })]], () =>
    weatherExplorer({ query } as unknown as Request, res as unknown as ExpressResponse)
  );

  const gfs = body!.models.find((m) => m.snow[0].length > 0)!;
  const hoursToday = (Date.now() + offset * 1000 - midnight) / HOUR;
  const known = gfs.snow.map((run) => run.filter((v) => v !== null).length);
  assert.equal(known[0], 360);
  assert.ok(Math.abs(known[1] - (hoursToday + 24)) <= 1, `+24h has ${known[1]} hours`);
  assert.ok(Math.abs(known[2] - (hoursToday + 48)) <= 1, `+48h has ${known[2]} hours`);
});

test('a trace that is shown as 0" is not a snow day', () => {
  assert.equal(countSnowDays([0, 0.03, 0.1, 4]), 2);
});
