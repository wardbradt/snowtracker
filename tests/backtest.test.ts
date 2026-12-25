import assert from 'node:assert/strict';
import { test } from 'node:test';
import './helpers.ts';
import {
  blockInterval,
  forecastDay,
  MODELS,
  observations,
  rebuildEuroSnowfall,
  score,
  VARS,
  type Archive,
} from '../scripts/backtestLib.ts';
import { readingHourUtc } from '../scripts/backtestNortheast.ts';

/** Two UTC days from `date`, with 1 inch of cold precipitation in the hour stamped `wetHour`. */
function archive(date: string, wetHour: string): Archive {
  const start = Date.parse(`${date}T00:00Z`);
  const time = Array.from({ length: 48 }, (_, h) => new Date(start + h * 3_600_000).toISOString().slice(0, 16));
  const values = { snowfall: 0, precipitation: 0, temperature_2m: 20, relative_humidity_2m: 90, wind_speed_10m: 5 };
  const series: Archive['series'] = {};
  for (const m of MODELS) {
    for (const v of VARS) series[`${v}_${m}`] = time.map(() => values[v]);
    series[`snowfall_${m}`][time.indexOf(wetHour)] = 10;
    series[`precipitation_${m}`][time.indexOf(wetHour)] = 1;
  }
  return { time, series };
}

test('a forecast day covers the same hours as a SNOTEL day', () => {
  const snowOn = (wetHour: string) => forecastDay(archive('2025-01-10', wetHour), '2025-01-10', 9000, MODELS)!.native;
  // Midnight Pacific is 08:00 UTC, and an amount stamped 08:00 fell in the hour before.
  assert.equal(snowOn('2025-01-10T08:00').gfs_seamless, 0);
  assert.equal(snowOn('2025-01-10T09:00').gfs_seamless, 10);
  assert.equal(snowOn('2025-01-11T08:00').gfs_seamless, 10);
  assert.equal(snowOn('2025-01-11T09:00').gfs_seamless, 0);
});

test('a day with a gap in any model is left out', () => {
  const a = archive('2025-01-10', '2025-01-10T12:00');
  a.series.snowfall_gem_seamless[20] = null;
  assert.equal(forecastDay(a, '2025-01-10', 9000, MODELS), null);
  assert.ok(forecastDay(a, '2025-01-10', 9000, ['ncep_nbm_conus', 'gfs_seamless']));
});

test('a station reading closes the day it is stamped with', () => {
  const day = (date: string, sweIn: number, snowDepthIn: number) => ({
    date, sweIn, snowDepthIn, medianSweIn: null, tempF: 20, gaugeIn: sweIn, avgTempF: 20,
  });
  const obs = observations([day('2025-01-10', 5, 40), day('2025-01-11', 6, 55), day('2025-01-12', 6, 52)]);
  assert.deepEqual([...obs.keys()], ['2025-01-11', '2025-01-12']);
  assert.equal(obs.get('2025-01-11')!.sweGainIn, 1);
  assert.equal(obs.get('2025-01-11')!.depthGainIn, 15);
  assert.equal(obs.get('2025-01-12')!.snowIn, 0);
});

test('Euro snowfall is rebuilt from frozen precipitation only', () => {
  assert.deepEqual(rebuildEuroSnowfall([0.1, 0.1, null, 0.1], [20, 33, 20, null]), [0.1 * 7, 0, null, null]);
});

test('a Northeast reading closes the 24 hours before its local time', () => {
  assert.equal(readingHourUtc('2025-01-10', ',,7,0600'), '2025-01-10T11:00');
  assert.equal(readingHourUtc('2025-04-10', 'T,,7,0700'), '2025-04-10T11:00', 'summer time');
  assert.equal(readingHourUtc('2025-01-10', ',,N,'), '2025-01-10T12:00', 'no time given');
  const a = archive('2025-01-10', '2025-01-10T12:00');
  const snowAt = (hour: string) => forecastDay(a, '2025-01-11', 2000, MODELS, a.time.indexOf(hour) - 23)!.native.gfs_seamless;
  assert.equal(snowAt('2025-01-11T11:00'), 10);
  assert.equal(snowAt('2025-01-11T12:00'), 0);
});

test('scores and intervals', () => {
  assert.deepEqual(score([{ forecast: 3, observed: 1 }, { forecast: 0, observed: 4 }]), { n: 2, bias: -1, mae: 3 });
  const values = Array.from({ length: 200 }, (_, i) => ({ block: String(i >> 2), value: (i >> 2) % 2 ? 3 : 1 }));
  const [low, high] = blockInterval(values);
  assert.ok(low < 2 && low > 1.6 && high > 2 && high < 2.4);
  assert.deepEqual(blockInterval(values), [low, high]);
});
