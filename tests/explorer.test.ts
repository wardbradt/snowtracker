import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request, Response as ExpressResponse } from 'express';
import { weatherExplorer } from '../server/services/weatherExplorer.ts';
import { cache } from '../server/services/cache.ts';
import { stationDays } from '../server/services/snotel.ts';
import { countSnowDays, type ModelRuns, type WeatherHistory } from '../shared/weatherExplorer.ts';
import { historySource } from '../src/components/WeatherExplorer.tsx';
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

test('a month is history once it is over in every time zone', async (t) => {
  // 6 PM on December 31 in Utah: the rest of the month is still a forecast.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T01:00:00Z') });
  const status = async (month: string) => {
    let code = 200;
    const res = { setHeader() {}, status(c: number) { code = c; return res; }, json() {} };
    const query = { kind: 'history', lat: '40.58', lon: '-111.65', elevation: '2800', month };
    const history = { daily: { time: ['x'] }, hourly: { time: ['x'] } };
    await withFetch([[/open-meteo/, json(history)]], () =>
      weatherExplorer({ query } as unknown as Request, res as unknown as ExpressResponse)
    );
    return code;
  };
  assert.deepEqual([await status('2026-12'), await status('2026-11')], [400, 200]);
  t.mock.timers.setTime(Date.parse('2027-01-01T12:00:00Z'));
  assert.deepEqual([await status('2026-12'), await status('2027-01')], [200, 400]);
});

const readings = (elements: Record<string, [string, number][]>) =>
  json([{
    stationTriplet: '766:UT:SNTL',
    data: Object.entries(elements).map(([elementCode, values]) => ({
      stationElement: { elementCode },
      values: values.map(([date, value]) => ({ date, value })),
    })),
  }]);

const modelHistory = {
  timezone: 'America/Denver',
  daily: {
    time: ['2023-03-01', '2023-03-02', '2023-03-03'],
    snowfall_sum: [1, 1, 1], precipitation_sum: [0.1, 0.1, 0.1],
    temperature_2m_min: [0, 0, 0], temperature_2m_max: [9, 9, 9], wind_gusts_10m_max: [30, 31, 32],
  },
  hourly: { time: ['2023-03-01T00:00'], snowfall: [0], precipitation: [0], temperature_2m: [5], wind_gusts_10m: [30], cloud_cover: [90] },
};

async function history(id: string, station: () => Response | Promise<Response>) {
  cache.clear();
  let body: WeatherHistory | undefined;
  const headers: Record<string, string> = {};
  const res = { setHeader(k: string, v: string) { headers[k] = v; }, status() { return res; }, json(b: WeatherHistory) { body = b; } };
  const query = { kind: 'history', lat: '40.58', lon: '-111.65', elevation: '2896', month: '2023-03', resort: id };
  const calls = await withFetch([[/open-meteo/, json(modelHistory)], [/awdbRestApi/, station]], async (urls) => {
    await weatherExplorer({ query } as unknown as Request, res as unknown as ExpressResponse);
    return urls;
  });
  return { body: body!, headers, stationCalls: calls.filter((url) => url.includes('awdbRestApi')) };
}

test('history shows what the station near the resort measured, on the day it fell', async () => {
  // A daily reading closes its day, so the first day needs the reading of the day before.
  const { body, headers, stationCalls } = await history('snowbird', readings({
    WTEQ: [['2023-02-28', 20], ['2023-03-01', 21], ['2023-03-02', 21]],
    SNWD: [['2023-02-28', 80], ['2023-03-01', 91], ['2023-03-02', 89]],
    TOBS: [['2023-02-28', 20], ['2023-03-01', 23], ['2023-03-02', 20]],
    PREC: [['2023-02-28', 30], ['2023-03-01', 30.9], ['2023-03-02', 30.9]],
    PRCPSA: [['2023-03-01', 1], ['2023-03-02', 0]],
    TMIN: [['2023-03-01', 12], ['2023-03-02', 8]],
    TMAX: [['2023-03-01', 25], ['2023-03-02', 22]],
  }));
  assert.match(stationCalls[0], /766%3AUT%3ASNTL.*beginDate=2023-02-28&endDate=2023-03-31/);
  assert.deepEqual(body.daily.snowfall_sum, [12.9, 0, 1], 'the third day has no reading and keeps the model');
  assert.deepEqual(body.daily.precipitation_sum, [1, 0, 0.1]);
  assert.deepEqual(body.daily.temperature_2m_min, [12, 8, 0]);
  assert.deepEqual(body.daily.wind_gusts_10m_max, [30, 31, 32]);
  assert.deepEqual(body.station?.days, ['2023-03-01', '2023-03-02']);
  assert.match(headers['Cache-Control'], /max-age=900/);
  assert.match(historySource(body, 3).text, /One day has no station reading/);
});

test('history says that the model runs low when no station can be used', async () => {
  const failed = await history('snowbird', json({}, 500));
  assert.deepEqual(failed.body.daily.snowfall_sum, [1, 1, 1]);
  assert.equal(failed.headers['Cache-Control'], 'no-store', 'the station is asked again next time');
  assert.match(historySource(failed.body, 3).text, /could not be reached.*runs low/);

  const before = await history('snowbird', json([]));
  assert.match(historySource(before.body, 3).text, /has no readings for these days.*runs low/);

  // Mammoth's station is 32 miles away. A map pin has none.
  for (const id of ['mammoth', 'custom-40.580--111.650']) {
    const { body, stationCalls } = await history(id, json([]));
    assert.equal(stationCalls.length, 0);
    assert.equal(body.station, undefined);
    assert.deepEqual(historySource(body, 3).low, true);
  }
});

test('station days leave out snow that the other sensors rule out', () => {
  const day = (date: string, sweIn: number, snowDepthIn: number, gaugeIn: number, tempF: number, lowF = tempF, highF = tempF) =>
    ({ date, sweIn, snowDepthIn, gaugeIn, tempF, lowF, highF, medianSweIn: null });
  const snow = (...days: ReturnType<typeof day>[]) => stationDays(days).get(days[1].date)!.snowIn;

  assert.equal(snow(day('2009-01-05', 23.4, 73, 55.5, 30), day('2009-01-06', 39.5, 73, 61.6, 37.8)), 0, 'rain in the snowpack');
  assert.ok(snow(day('2008-04-10', 27.9, 0, 27.5, 7), day('2008-04-11', 28.2, 91, 27.8, 7)) <= 8, 'a depth sensor back from 0');
  assert.ok(snow(day('2022-02-27', 31.7, 98, 61.4, 33), day('2022-02-28', 43.2, 102, 67, 34, 32, 34.4)) < 30, 'depth hardly rose');
  assert.equal(snow(day('2000-08-06', 0, 1, 90, 50), day('2000-08-07', 0, 12, 90, 48)), 0, 'grass in August');
  // A real storm is untouched: 1" of water at 23°F.
  assert.equal(snow(day('2023-02-28', 20, 80, 30, 20), day('2023-03-01', 21, 91, 30.9, 23, 12, 25)), 12.9);

  const newYear = stationDays([day('2024-09-30', 0, 0, 40, 30), day('2024-10-01', 0.5, 5, 0.6, 28)]).get('2024-10-01')!;
  assert.equal(newYear.liquidIn, 0.6, 'the gauge starts again on October 1');
  const broken = stationDays([day('2003-12-07', 5, 20, 8, 10), day('2003-12-08', 5, 20, 8, 10, 12, -56.4)]).get('2003-12-08')!;
  assert.deepEqual([broken.lowF, broken.highF], [12, null]);
});
