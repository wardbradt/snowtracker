import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cache } from '../server/services/cache.ts';
import { fetchResortDetail } from '../server/services/openMeteo.ts';
import { fetchSnotelForStation, onResortClock } from '../server/services/snotel.ts';
import { json, resort, withFetch } from './helpers.ts';

const station = { triplet: '766:UT:SNTL', name: 'Snowbird', elevationFt: 9640, distanceMi: 1 };
const series = (values: [string, number][]) =>
  json([{ stationTriplet: station.triplet, data: [{ stationElement: { elementCode: 'SNWD' }, values: values.map(([date, value]) => ({ date, value })) }] }]);
const daily = series([['2026-12-23', 40], ['2026-12-24', 37]]);
test('a shared station keeps the distance of the resort viewing it', async () => {
  cache.clear();
  const copper = resort('copper-mountain').snotel!;
  const breck = resort('breckenridge').snotel!;
  assert.equal(copper.triplet, breck.triplet);
  const readings = await daily().json();
  readings[0].stationTriplet = copper.triplet;
  await withFetch([[/duration=DAILY/, json(readings)], [/duration=HOURLY/, json([])]], async (calls) => {
    assert.equal((await fetchSnotelForStation(breck))?.station.distanceMi, 5.6);
    assert.equal((await fetchSnotelForStation(copper))?.station.distanceMi, 0.7);
    assert.equal(calls.length, 2);
  });
});

const load = (hourly: () => Response) => {
  cache.clear();
  return withFetch([[/duration=HOURLY/, hourly], [/duration=DAILY/, daily]], () => fetchSnotelForStation(station));
};

test('the 24-hour change ends at the depth shown', async () => {
  const live = await load(series([['2026-12-23 17:00', 36], ['2026-12-24 00:00', 37], ['2026-12-24 16:00', 43], ['2026-12-24 17:00', 45.3]]));
  assert.equal(live?.currentSnowDepthIn, 45.3);
  assert.equal(live?.change24hIn, 9.3);

  const gap = await load(series([['2026-12-24 16:00', 43], ['2026-12-24 17:00', 45.3]]));
  assert.equal(gap?.change24hIn, null, 'no reading 24 hours earlier');

  const stopped = await load(series([['2026-12-22 17:00', 52], ['2026-12-23 17:00', 60]]));
  assert.equal(stopped?.currentSnowDepthIn, 37, 'the daily reading is newer');
  assert.equal(onResortClock(stopped!, -7 * 3600).overnightGainIn, null);

  const dailyOnly = await load(json({}, 404));
  assert.equal(dailyOnly?.currentSnowDepthIn, 37);
  assert.equal(dailyOnly?.change24hIn, -3);
});

test('a page shows station hours on the clock of the resort, and the gain since 4 PM there', async (t) => {
  // Stations report in Pacific Standard Time. In Utah, 15:00 there is 4 PM.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 25, 1, 30) });
  cache.clear();
  const time = Array.from({ length: 11 * 24 }, (_, i) => new Date(Date.UTC(2026, 11, 23, i)).toISOString().slice(0, 16));
  const model = (name: string, value: number) => ({ [`${name}_gfs_seamless`]: time.map(() => value) });
  const hourly = {
    time, ...model('temperature_2m', 20), ...model('relative_humidity_2m', 80), ...model('precipitation', 0),
    ...model('snowfall', 0), ...model('wind_speed_10m', 5),
  };
  const page = await withFetch(
    [
      [/duration=HOURLY/, series([['2026-12-24 15:00', 41], ['2026-12-24 16:00', 43], ['2026-12-24 17:00', 45.3]])],
      [/duration=DAILY/, daily],
      [/api\.open-meteo\.com.*relative_humidity/, json({ utc_offset_seconds: -7 * 3600, hourly })],
      [/./, json({}, 404)],
    ],
    () => fetchResortDetail(resort('snowbird'), 'mid')
  );
  assert.equal(page.snotel?.lastUpdated, '2026-12-24 18:00');
  assert.equal(page.snotel?.overnightGainIn, 4.3);
  assert.equal(page.firstChair?.overnightActualSnotelIn, 4.3);
  assert.deepEqual(page.snotel?.hourlyHistory.map((h) => h.time.slice(11)), ['16:00', '17:00', '18:00']);

  const alaska = { ...page.snotel!, station: { ...station, triplet: '1103:AK:SNTL' }, lastUpdated: '2026-12-24 17:00' };
  assert.equal(onResortClock(alaska, -9 * 3600).lastUpdated, '2026-12-24 17:00');
  const dailyOnly = { ...alaska, lastUpdated: '2026-12-24' };
  assert.equal(onResortClock(dailyOnly, -9 * 3600).lastUpdated, '2026-12-24');
});

test('two days of hourly readings are requested', async () => {
  cache.clear();
  await withFetch([[/./, daily]], async (calls) => {
    await fetchSnotelForStation(station);
    const hourly = new URL(calls.find((url) => url.includes('duration=HOURLY'))!);
    assert.equal(hourly.searchParams.get('beginDate'), '-48', 'SNOTEL counts hours in an hourly request');
  });
});
