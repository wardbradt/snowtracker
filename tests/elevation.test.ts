import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractDailySnowBlend, fetchResortDetail } from '../server/services/openMeteo.ts';
import { json, resort, withFetch } from './helpers.ts';

const DAY = 86_400_000;
const date = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const series = (n: number, fields: Record<string, number>) =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [`${k}_gfs_seamless`, Array(n).fill(v)]));

test('rain at the base does not hide the snow higher up', async () => {
  const niseko = resort('niseko');
  const time = Array.from({ length: 11 * 24 }, (_, i) => `${date(Math.floor(i / 24) - 1)}T${String(i % 24).padStart(2, '0')}:00`);
  const hourly = {
    time,
    ...series(time.length, { temperature_2m: 37, relative_humidity_2m: 90, precipitation: 0.03, snowfall: 0, wind_speed_10m: 5 }),
  };
  const days = Array.from({ length: 31 }, (_, i) => date(i - 15));
  const daily = {
    time: days,
    ...series(31, { snowfall_sum: 0.2, precipitation_sum: 0.72, temperature_2m_max: 38, temperature_2m_min: 35, wind_speed_10m_max: 5 }),
  };
  const page = await withFetch(
    [
      [/ensemble-api/, json({}, 400)],
      [/past_days=16/, json({ daily })],
      [/api\.open-meteo\.com/, json({ utc_offset_seconds: 0, hourly })],
      [/./, json({}, 404)],
    ],
    () => fetchResortDetail(niseko, 'base')
  );
  const [base, mid, summit] = page.elevationComparison.map((e) => e.snow5dIn!);
  assert.ok(base < 1, `base ${base}`);
  assert.ok(mid > 5, `mid ${mid}`);
  assert.ok(summit > mid, `summit ${summit}, mid ${mid}`);
  const outlook = page.days11to15.reduce((sum, d) => sum + d.snowIn!, 0);
  assert.ok(Math.abs(page.totals.next15dIn! - page.totals.next10dIn! - outlook) < 0.11, 'days 11 to 15 add up to the total');
  const [today] = page.timeline.next15;
  assert.ok(today.summitSnowIn! > today.snowIn!, `chart: summit ${today.summitSnowIn}, mid ${today.snowIn}`);
});

test('snow at mid-mountain is not counted in full where it falls as rain', () => {
  const daily = {
    time: ['2026-12-24'],
    ...series(1, { snowfall_sum: 8, precipitation_sum: 0.8, temperature_2m_max: 33, temperature_2m_min: 29, wind_speed_10m_max: 5 }),
  } as Parameters<typeof extractDailySnowBlend>[0];
  const at = (deltaFt: number) => extractDailySnowBlend(daily, 0, deltaFt, 'japan')!.blended;
  assert.ok(at(0) > 6, `mid ${at(0)}`);
  assert.ok(at(-3000) < at(0) * 0.25, `base ${at(-3000)}`);
});

test('the chart on a summit page shows the summit forecast of that page', async () => {
  const time = Array.from({ length: 11 * 24 }, (_, i) => `${date(Math.floor(i / 24) - 1)}T${String(i % 24).padStart(2, '0')}:00`);
  const hourly = {
    time,
    ...series(time.length, { temperature_2m: 20, relative_humidity_2m: 90, precipitation: 0.02, snowfall: 0.2, wind_speed_10m: 5 }),
  };
  // The daily estimate for mid-mountain is higher than the hourly forecast for the summit.
  const daily = {
    time: Array.from({ length: 31 }, (_, i) => date(i - 15)),
    ...series(31, { snowfall_sum: 20, precipitation_sum: 1.6, temperature_2m_max: 22, temperature_2m_min: 18, wind_speed_10m_max: 5 }),
  };
  const page = await withFetch(
    [
      [/ensemble-api/, json({}, 400)],
      [/past_days=16/, json({ daily })],
      [/api\.open-meteo\.com/, json({ utc_offset_seconds: 0, hourly })],
      [/./, json({}, 404)],
    ],
    () => fetchResortDetail(resort('niseko'), 'summit')
  );
  page.daily.slice(0, 9).forEach((d, i) => {
    assert.equal(page.timeline.next15[i].summitSnowIn, d.snowIn);
    assert.ok(page.timeline.next15[i].snowIn! <= d.snowIn);
  });
});

test('rain before a cold front is not summit snow in the chart', async () => {
  // Every day: 1 inch of warm rain in the morning, then a dry, cold evening and a mean below freezing.
  const time = Array.from({ length: 11 * 24 }, (_, i) => `${date(Math.floor(i / 24) - 1)}T${String(i % 24).padStart(2, '0')}:00`);
  const wet = (at: string) => at.slice(11) < '10:00';
  const per = (field: string, value: (at: string) => number) => ({ [`${field}_gfs_seamless`]: time.map(value) });
  const hourly = {
    time,
    ...per('temperature_2m', (at) => (wet(at) ? 46 : 14)), ...per('relative_humidity_2m', () => 95),
    ...per('precipitation', (at) => (wet(at) ? 0.1 : 0)), ...per('snowfall', () => 0), ...per('wind_speed_10m', () => 5),
  };
  const daily = {
    time: Array.from({ length: 31 }, (_, i) => date(i - 15)),
    ...series(31, { snowfall_sum: 0, precipitation_sum: 1, temperature_2m_max: 46, temperature_2m_min: 14, wind_speed_10m_max: 5 }),
  };
  const page = await withFetch(
    [
      [/ensemble-api/, json({}, 400)],
      [/past_days=16/, json({ daily })],
      [/api\.open-meteo\.com/, json({ utc_offset_seconds: 0, hourly })],
      [/./, json({}, 404)],
    ],
    () => fetchResortDetail(resort('sugarloaf'), 'mid')
  );
  const chart = page.timeline.next15.slice(1, 5).reduce((sum, d) => sum + d.summitSnowIn!, 0);
  const card = page.elevationComparison[2].snow5dIn!;
  assert.ok(page.daily[1].snowIn < 0.3, `mid ${page.daily[1].snowIn}`);
  assert.ok(Math.abs(chart - card) <= Math.max(1, card * 0.3), `chart ${chart}, card ${card}`);
});
