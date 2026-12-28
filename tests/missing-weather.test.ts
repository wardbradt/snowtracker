import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { cache } from '../server/services/cache.ts';
import {
  extractDailySnowBlend,
  fetchResortDetail,
  spreadDailySnowOverHours,
} from '../server/services/openMeteo.ts';
import { buildApexForecast, matchWeatherCode, modelRange } from '../server/services/snowEngine.ts';
import { computeFirstChairBrief } from '../server/services/mountainOps.ts';
import { evaluateResortAlert } from '../src/components/PowderAlertModal.tsx';
import { hours, json, resort, withFetch } from './helpers.ts';
import type { ResortLeaderboardItem } from '../shared/types.ts';

const stamps = (start: string, count: number) =>
  Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(`${start}T00:00Z`) + i * 3_600_000).toISOString().slice(0, 16)
  );

/** An hourly payload in which every listed model covers `covered(i)`. */
function payload(time: string[], models: string[], covered: (i: number) => boolean = () => true) {
  const at = (v: number) => time.map((_, i) => (covered(i) ? v : null));
  return Object.assign(
    { time },
    ...models.map((m) => ({
      [`temperature_2m_${m}`]: at(20),
      [`relative_humidity_2m_${m}`]: at(80),
      [`wind_speed_10m_${m}`]: at(10),
      [`precipitation_${m}`]: at(0.02),
      [`snowfall_${m}`]: at(0.3),
    }))
  );
}

test('hours and days without data are left out, not filled with zeros', () => {
  const time = stamps('2026-01-10', 72);
  const result = buildApexForecast({
    hourly: payload(time, ['gfs_seamless', 'ecmwf_ifs'], (i) => i < 40),
    queriedElevationFt: 8000,
    nowIndex: 5,
  });
  assert.equal(result.hourlyPoints.length, 40);
  assert.equal(result.hourlyPoints[result.nowIndex].time, time[5]);
  assert.deepEqual(result.dailyPoints.map((d) => d.date), ['2026-01-10']);
  assert.equal(result.modelSummaries[0].total72hIn, null);
});

test('no data for the current hour is an error, not 25 degrees and calm', () => {
  const time = stamps('2026-01-10', 48);
  assert.throws(() =>
    buildApexForecast({ hourly: payload(time, ['gfs_seamless'], (i) => i > 10), queriedElevationFt: 8000, nowIndex: 5 })
  );
});

test('unreported cloud, wind direction and sky stay unknown', () => {
  const { hourlyPoints, dailyPoints } = buildApexForecast({
    hourly: payload(stamps('2026-01-10', 24), ['gfs_seamless']),
    queriedElevationFt: 8000,
  });
  assert.deepEqual(
    [hourlyPoints[0].cloudCoverPct, hourlyPoints[0].windDirDeg, hourlyPoints[0].weatherCode, dailyPoints[0].weatherCode],
    [null, null, null, null]
  );
});

test('a range and confidence need at least two models', () => {
  const time = stamps('2026-01-10', 24);
  const one = buildApexForecast({ hourly: payload(time, ['gfs_seamless']), queriedElevationFt: 8000 }).dailyPoints[0];
  assert.deepEqual([one.snowMinIn, one.snowMaxIn, one.confidence], [null, null, null]);
  const two = buildApexForecast({
    hourly: { ...payload(time, ['gfs_seamless']), ...payload(time, ['gem_seamless']) },
    queriedElevationFt: 8000,
  }).dailyPoints[0];
  assert.ok(two.snowMinIn !== null && two.snowMaxIn !== null && two.confidence !== null);
});

test('a day no model covers has no blend', () => {
  const daily = {
    time: ['2026-01-10', '2026-01-11'],
    snowfall_sum_ecmwf_ifs: [2, null],
    precipitation_sum_ecmwf_ifs: [0.2, null],
    temperature_2m_max_ecmwf_ifs: [25, null],
    temperature_2m_min_ecmwf_ifs: [15, null],
  };
  assert.ok(extractDailySnowBlend(daily, 0, 0, 'north-america')!.blended > 1);
  assert.equal(extractDailySnowBlend(daily, 0, 0, 'north-america')!.maxWindMph, null);
  assert.equal(extractDailySnowBlend(daily, 1, 0, 'north-america'), null);
  assert.equal(extractDailySnowBlend(undefined, 0, 0, 'north-america'), null);
});

test('daily snow is spread by the hourly timing of the models, so past hours can be left out', () => {
  const time = stamps('2026-01-10', 48);
  // All of the first day's snow falls before 6 AM.
  const snowfall = time.map((_, i) => (i >= 1 && i <= 6 ? 1 : 0));
  const spread = spreadDailySnowOverHours(
    { time, snowfall_ecmwf_ifs: snowfall },
    new Map([['2026-01-10', 12], ['2026-01-11', null]]),
    'north-america'
  );
  assert.equal(spread[3], 2);
  assert.equal(spread.slice(7, 24).reduce<number>((a, b) => a + b!, 0), 0);
  assert.equal(spread[30], null);
});

test('the overnight total is 4 PM to 8 AM and is missing when hours are missing', () => {
  const alta = resort('alta');
  const points = hours(48).map((h, i) => ({ ...h, snowIn: i === 16 || i === 33 ? 50 : 0.1 }));
  const brief = (hourly: typeof points) =>
    computeFirstChairBrief({ hourly, nowIndex: 12, resort: alta, snotel: null });
  // Stamp 16 ends at 4 PM and stamp 33 is 9 AM, so neither belongs to the night.
  assert.equal(brief(points)?.overnightForecastSnowIn, 1.6);
  assert.equal(brief(points.slice(0, 30)), null);
});

test('alerts ignore missing totals', () => {
  const item = { resort: { id: 'x' }, timeline: {}, snow48hIn: null, snow5dIn: null } as ResortLeaderboardItem;
  assert.equal(evaluateResortAlert(item, { min48hInches: 0, min5dInches: 0 }).triggered, false);
});

beforeEach(() => cache.clear());

test('when the 15-day request fails, days 11 to 15 and the other elevations are missing, not zero', async () => {
  const today = new Date(Date.now()).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const time = stamps(yesterday, 11 * 24);
  const down = json({ error: true }, 400);
  const detail = await withFetch(
    [
      [/ensemble-api/, down],
      [/past_days=16/, down],
      [/api\.open-meteo\.com/, json({ utc_offset_seconds: 0, hourly: payload(time, ['jma_seamless', 'gfs_seamless']) })],
      [/./, json({}, 500)],
    ],
    () => fetchResortDetail(resort('niseko'), 'mid')
  );
  assert.equal(detail.daily[0].date, today);
  assert.equal(detail.daily.length, 10);
  assert.ok(detail.totals.next10dIn! > 10);
  assert.equal(detail.totals.next15dIn, null);
  assert.deepEqual(detail.timeline.next15.slice(10).map((d) => d.snowIn), [null, null, null, null, null]);
  assert.equal(detail.timeline.past15.length, 15);
  assert.ok(detail.timeline.past15.every((d) => d.snowIn === null));
  const summit = detail.elevationComparison.find((e) => e.band === 'summit')!;
  // Days 1–10 are projected from the hourly forecast, while days 11–15 stay missing without the 15-day request.
  assert.ok(summit.snow5dIn !== null && summit.snow5dIn > 0);
  assert.equal(summit.snow15dIn, null);
  assert.ok(detail.timeline.next15.slice(10).every((d) => d.summitSnowIn === null), 'no guessed late summit bars');
  assert.equal(detail.ensembleSummary, null);
});

test('the 15-day total for the base does not count mid-mountain snow on days 11 to 15', async () => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const days = Array.from({ length: 31 }, (_, i) => new Date(Date.now() + (i - 15) * 86_400_000).toISOString().slice(0, 10));
  const daily = (field: string, value: number) => ({ [`${field}_gfs_seamless`]: days.map(() => value) });
  const extended = {
    daily: {
      time: days,
      ...daily('snowfall_sum', 5), ...daily('precipitation_sum', 0.5),
      // Close to freezing at the base, colder above.
      ...daily('temperature_2m_max', 36), ...daily('temperature_2m_min', 31), ...daily('wind_speed_10m_max', 5),
    },
  };
  const detail = await withFetch(
    [
      [/ensemble-api/, json({}, 400)],
      [/past_days=16/, json(extended)],
      [/api\.open-meteo\.com/, json({ utc_offset_seconds: 0, hourly: payload(stamps(yesterday, 11 * 24), ['gfs_seamless']) })],
      [/./, json({}, 500)],
    ],
    () => fetchResortDetail(resort('niseko'), 'base')
  );
  const late = detail.totals.next15dIn! - detail.totals.next10dIn!;
  const lateAtMid = detail.timeline.next15.slice(10).reduce((a, d) => a + d.snowIn!, 0);
  assert.ok(late > 0 && late < lateAtMid * 0.95, `${late} at the base, ${lateAtMid} at mid-mountain`);
});

test('a range contains the forecast that it belongs to', () => {
  assert.deepEqual(modelRange([8.8, 10.8], 6.5), { min: 6.5, max: 10.8 });
  assert.deepEqual(modelRange([8.8], 6.5), { min: null, max: null });
});

test('storm odds are centered on the totals for the same days', async () => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const days = Array.from({ length: 15 }, (_, i) => new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10));
  // The ensemble expects its snow late, the forecast is even.
  const member = (share: number) => days.map((_, i) => (i < 5 ? 4 : 14) * share);
  const ensemble = { time: days, snowfall_sum: member(1), snowfall_sum_member01: member(0.6), snowfall_sum_member02: member(1.4) };
  const detail = await withFetch(
    [
      [/ensemble-api/, json({ daily: ensemble })],
      [/past_days=16/, json({}, 400)],
      [/api\.open-meteo\.com/, json({ utc_offset_seconds: 0, hourly: payload(stamps(yesterday, 11 * 24), ['jma_seamless', 'gfs_seamless']) })],
      [/./, json({}, 500)],
    ],
    () => fetchResortDetail(resort('niseko'), 'mid')
  );
  const { next5d, next10d } = detail.ensembleSummary!;
  assert.ok(Math.abs(next5d.meanIn - detail.totals.next5dIn!) <= 0.1, `5 days: ${next5d.meanIn}, forecast ${detail.totals.next5dIn}`);
  assert.ok(Math.abs(next10d.meanIn - detail.totals.next10dIn!) <= 0.1, `10 days: ${next10d.meanIn}, forecast ${detail.totals.next10dIn}`);
});

test('the weather icon matches the amounts beside it', () => {
  const dry = { precipIn: 0.0008, snowIn: 0.005, rainIn: 0, cloudCoverPct: 40 };
  const snow = { precipIn: 0.02, snowIn: 0.3, rainIn: 0, cloudCoverPct: 100 };
  const rain = { precipIn: 0.05, snowIn: 0, rainIn: 0.05, cloudCoverPct: 100 };
  const mix = { precipIn: 0.05, snowIn: 0.2, rainIn: 0.03, cloudCoverPct: 100 };
  assert.deepEqual([51, 73, 80, 0, 45].map((c) => matchWeatherCode(c, dry)), [2, 2, 2, 0, 45], 'one model alone sees drizzle');
  assert.equal(matchWeatherCode(51, { ...dry, cloudCoverPct: null }), 3);
  assert.deepEqual([61, 80, 75, 86, 0].map((c) => matchWeatherCode(c, snow)), [71, 85, 75, 86, 71]);
  assert.deepEqual([73, 85, 63, 3].map((c) => matchWeatherCode(c, rain)), [61, 80, 63, 61]);
  assert.deepEqual([73, 63, 3].map((c) => matchWeatherCode(c, mix)), [73, 63, 61]);
  // Ice and thunder are warnings, so they stay.
  assert.deepEqual([56, 66, 95].map((c) => matchWeatherCode(c, dry)), [56, 66, 95]);
  assert.equal(matchWeatherCode(null, snow), null);
});

test('a dry, freezing day does not get the rain cloud of one model', () => {
  const time = stamps('2026-01-10', 48);
  const hourly = payload(time, ['ncep_nbm_conus', 'ecmwf_ifs', 'ecmwf_aifs025_single', 'gfs_seamless', 'gem_seamless']);
  for (const key of Object.keys(hourly)) if (/^(precipitation|snowfall)_/.test(key)) hourly[key] = time.map(() => 0);
  hourly.precipitation_ncep_nbm_conus = time.map((_, i) => (i < 4 ? 0.004 : 0));
  hourly.weather_code_ncep_nbm_conus = time.map((_, i) => (i < 4 ? 51 : 0));
  const { dailyPoints } = buildApexForecast({ hourly, queriedElevationFt: 9000 });
  assert.equal(dailyPoints[0].rainIn, 0);
  assert.ok((dailyPoints[0].weatherCode ?? 99) < 51, `code ${dailyPoints[0].weatherCode}`);
});

test('the blend is described with the models that cover the place', () => {
  const alps = ['meteoswiss_icon_seamless', 'meteofrance_seamless', 'icon_seamless', 'ecmwf_ifs', 'gfs_seamless'];
  const blend = (models: string[]) =>
    buildApexForecast({
      hourly: payload(stamps('2026-01-10', 48), models), queriedElevationFt: 6000, nowIndex: 5, profile: 'europe',
    }).modelSummaries[0];
  assert.match(blend(alps).description, /ICON-CH/);
  // In Andorra, Norway and Scotland, ICON-CH has no data.
  assert.equal(blend(alps.slice(1)).name, 'APEX Blend (Europe)');
  assert.doesNotMatch(blend(alps.slice(1)).description, /ICON-CH|AROME|D2/);
});
