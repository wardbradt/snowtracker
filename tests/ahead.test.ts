import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchResortDetail, shareOfTodayLeft } from '../server/services/openMeteo.ts';
import { json, resort, withFetch } from './helpers.ts';

const DAY = 86_400_000;

test('snow that fell earlier today is not part of the days ahead', async (t) => {
  const now = Date.UTC(2027, 0, 20, 15, 20);
  t.mock.timers.enable({ apis: ['Date'], now });
  const date = (offset: number) => new Date(now + offset * DAY).toISOString().slice(0, 10);
  const time = Array.from({ length: 11 * 24 }, (_, i) => `${date(Math.floor(i / 24) - 1)}T${String(i % 24).padStart(2, '0')}:00`);
  const each = <V>(field: string, values: V[]) => ({ [`${field}_gfs_seamless`]: values, [`${field}_ecmwf_ifs025`]: values });
  // Snow falls only before noon: 12 inches today, 1.2 inches on each of the next days.
  const snow = time.map((at) => (at.slice(11) >= '12:00' ? 0 : at.startsWith(date(0)) ? 1 : 0.1));
  const hourly = {
    time,
    ...each('snowfall', snow), ...each('precipitation', snow.map((v) => v / 12)),
    ...each('temperature_2m', time.map(() => 20)), ...each('relative_humidity_2m', time.map(() => 90)),
    ...each('wind_speed_10m', time.map(() => 5)),
  };
  const days = Array.from({ length: 31 }, (_, i) => date(i - 15));
  const total = days.map((d) => (d === date(0) ? 12 : 1.2));
  const daily = {
    time: days,
    ...each('snowfall_sum', total), ...each('precipitation_sum', total.map((v) => v / 12)),
    ...each('temperature_2m_max', days.map(() => 22)), ...each('temperature_2m_min', days.map(() => 18)),
    ...each('wind_speed_10m_max', days.map(() => 5)),
  };
  const coming = days.slice(15, 30);
  const ensemble = {
    time: coming,
    ...Object.fromEntries(['', '_member01', '_member02'].map((m) => [`snowfall_sum${m}`, coming.map((_, i) => (i ? 1.2 : 12))])),
  };
  const page = await withFetch(
    [
      [/ensemble-api/, json({ daily: ensemble })],
      [/past_days=16/, json({ daily })],
      [/api\.open-meteo\.com/, json({ utc_offset_seconds: 0, hourly })],
      [/./, json({}, 404)],
    ],
    () => fetchResortDetail(resort('niseko'), 'mid')
  );
  const near = (actual: number | null, expected: number, what: string) =>
    assert.ok(actual !== null && Math.abs(actual - expected) < 1, `${what}: ${actual}, expected ${expected}`);
  const sum = (from: number, to: number) => page.daily.slice(from, to).reduce((a, d) => a + d.snowIn, 0);

  assert.ok(page.daily[0].snowIn > 9, 'the card for today still shows the whole day');
  assert.equal(page.timeline.todayLeftShare, 0);
  near(page.totals.next5dIn, sum(1, 5), '5 days');
  near(page.totals.next10dIn, sum(1, 10), '10 days');
  near(page.totals.next5dMaxIn, sum(1, 5), 'highest model');
  for (const m of page.models) near(m.total5dIn, sum(1, 5), m.id);
  for (const band of page.elevationComparison) assert.ok(band.snow5dIn! < 9, `${band.band} ${band.snow5dIn}`);
  assert.equal(page.ensembleSummary!.next5d.chance12InPct, 0);
  assert.doesNotMatch(page.localForecasters.apexSynthesis.bullets.join(' '), /Snowiest of the next 7 days: Wed/);
});

test('the share of today still to come follows the hours of the models', () => {
  const time = Array.from({ length: 24 }, (_, i) => `2027-01-20T${String(i).padStart(2, '0')}:00`);
  const share = (snow: number[], now: string) =>
    shareOfTodayLeft({ time, snowfall_gfs_seamless: snow }, [{ id: 'gfs_seamless', weight: 1 }], now);
  assert.equal(share(time.map((_, i) => (i < 6 ? 3 : i === 20 ? 2 : 0)), '2027-01-20T14:45'), 0.1);
  assert.equal(share(time.map(() => 0), '2027-01-20T11:00'), 0.5);
  assert.equal(share(time.map(() => 1), '2027-01-20T23:10'), 0);
  assert.equal(share(time.map(() => 1), '2027-01-21T01:00'), null);
});
