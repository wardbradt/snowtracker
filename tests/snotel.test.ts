import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cache } from '../server/services/cache.ts';
import { fetchSnotelForStation } from '../server/services/snotel.ts';
import { json, withFetch } from './helpers.ts';

const station = { triplet: '766:UT:SNTL', name: 'Snowbird', elevationFt: 9640, distanceMi: 1 };
const series = (values: [string, number][]) =>
  json([{ stationTriplet: station.triplet, data: [{ stationElement: { elementCode: 'SNWD' }, values: values.map(([date, value]) => ({ date, value })) }] }]);
const daily = series([['2026-12-23', 40], ['2026-12-24', 37]]);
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
  assert.equal(stopped?.overnightGainIn, null);

  const dailyOnly = await load(json({}, 404));
  assert.equal(dailyOnly?.currentSnowDepthIn, 37);
  assert.equal(dailyOnly?.change24hIn, -3);
});

test('two days of hourly readings are requested', async () => {
  cache.clear();
  await withFetch([[/./, daily]], async (calls) => {
    await fetchSnotelForStation(station);
    const hourly = new URL(calls.find((url) => url.includes('duration=HOURLY'))!);
    assert.equal(hourly.searchParams.get('beginDate'), '-48', 'SNOTEL counts hours in an hourly request');
  });
});
