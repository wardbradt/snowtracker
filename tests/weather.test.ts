import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSnowReport } from '../server/services/snowReports.ts';
import {
  blendWindDirectionDeg,
  buildApexForecast,
  computeDynamicSLR,
  computeModelSnowIn,
  modelWeightAtHour,
  projectHourlySnowAtHour,
} from '../server/services/snowEngine.ts';
import { computeSnotelDailyNewSnowMap } from '../server/services/snotel.ts';
import { completeSum } from '../shared/weatherExplorer.ts';
import { evaluateResortAlert } from '../src/components/PowderAlertModal.tsx';
import { axisLabels } from '../src/utils/weather.ts';
import type { ResortLeaderboardItem } from '../shared/types.ts';
import { resort } from './helpers.ts';

const time = Array.from({ length: 17 * 24 }, (_, i) =>
  new Date(Date.UTC(2024, 1, 14, i)).toISOString().slice(0, 16)
);
const local = '2024-03-01T06:00';
const end = time.indexOf(local);
test('6 AM cutoff excludes future precipitation and the prior boundary', () => {
  const snowfall = time.map((_, i) => (i > end || i === end - 24 ? 100 : 1));
  const report = buildSnowReport(local, { time, snowfall });
  assert.equal(report.totals[1], 24);
  assert.equal(report.totals[2], 147);
  assert.equal(report.totals[15], 459);
  assert.equal(buildSnowReport('2024-03-01T05:59', { time, snowfall }).cutoff, '2024-02-29T06:00');
});
test('station windows do not mix sources, zero and unavailable are distinct', () => {
  const station = new Map([
    ['2024-03-01', 0],
    ['2024-02-28', 5],
  ]);
  const report = buildSnowReport(local, { time, snowfall: time.map(() => 1) }, station);
  assert.equal(report.totals[1], 0);
  assert.equal(report.totals[2], null);
  assert.equal(report.totals[3], null);
  assert.equal(report.source, 'SNOTEL');
  assert.equal(buildSnowReport(local).totals[1], null);
});
test('missing station readings and gaps stay missing', () => {
  const point = { tempF: null, sweIn: null, snowDepthIn: null, medianSweIn: null };
  const series = computeSnotelDailyNewSnowMap([
    { ...point, date: '2024-02-28' },
    { ...point, date: '2024-02-29', sweIn: 5 },
    { ...point, date: '2024-03-02', sweIn: 6 },
  ]);
  assert.equal(series.size, 0);
});
test('report means include only complete models', () => {
  const report = buildSnowReport(local, {
    time,
    snowfall_a: time.map(() => 1),
    snowfall_b: time.map(() => 2),
    snowfall_c: time.map((_, i) => (i === end ? null : 100)),
  });
  assert.equal(report.totals[1], 36);
  assert.equal(completeSum([0, 0]), 0);
  assert.equal(completeSum([1, null]), null);
  assert.equal(completeSum([1, 2], 3), null);
});
test('expired models do not inherit consensus snowfall', () => {
  const hours = time.slice(0, 48);
  const { modelSummaries } = buildApexForecast({
    hourly: {
      time: hours,
      temperature_2m_gfs_seamless: hours.map(() => 20),
      relative_humidity_2m_gfs_seamless: hours.map(() => 80),
      wind_speed_10m_gfs_seamless: hours.map(() => 10),
      precipitation_gfs_seamless: hours.map(() => 0.1),
      temperature_2m_gem_seamless: hours.map(() => 20),
      relative_humidity_2m_gem_seamless: hours.map(() => 80),
      wind_speed_10m_gem_seamless: hours.map(() => 10),
      precipitation_gem_seamless: hours.map((_, i) => (i < 30 ? 0 : null)),
    },
    queriedElevationFt: 9000,
  });
  const gem = modelSummaries.find((m) => m.id === 'gem_seamless')!;
  assert.deepEqual(gem.dailySnow, [0, null]);
  assert.equal(gem.total5dIn, null);
});
test('report notifications are opt-in and skip missing totals', () => {
  const config = { min48hInches: 8, min5dInches: 12 };
  const report = buildSnowReport(local, undefined, new Map([['2024-03-01', 7]]));
  const item = {
    resort: { id: 'test' },
    timeline: { report },
    snow48hIn: 0,
    snow5dIn: 0,
  } as ResortLeaderboardItem;
  assert.equal(evaluateResortAlert(item, config).triggered, false);
  assert.equal(evaluateResortAlert(item, { ...config, minReportInches: 6 }).triggered, true);
  report.totals[1] = null;
  assert.equal(evaluateResortAlert(item, { ...config, minReportInches: 6 }).triggered, false);
});

test('same-period reports agree across views without replacing official data or other elevations', async () => {
  const { withReportSnapshot } = await import('../src/utils/reportSnapshot.ts');
  const report = buildSnowReport(local, { time, snowfall: time.map(() => 1) });
  const board = { resort: { id: 'test' }, timeline: { report } } as ResortLeaderboardItem;
  const detail = {
    resort: board.resort,
    elevationBand: 'mid',
    timeline: { report: { ...report, totals: { ...report.totals, 1: 22 } }, last24hIn: 22 },
    liveReport: { isOfficial: true, snow24hIn: 21 },
  } as import('../shared/types.ts').ResortDetailResponse;
  const combined = withReportSnapshot(detail, board);
  assert.equal(combined.timeline.last24hIn, 24);
  assert.equal(combined.liveReport?.snow24hIn, 21);
  assert.equal(withReportSnapshot({ ...detail, elevationBand: 'summit' }, board).timeline.last24hIn, 22);
  detail.timeline.report.cutoff = '2024-03-02T06:00';
  assert.equal(withReportSnapshot(detail, board).timeline.last24hIn, 22);
});

test('station snowfall is shown on the day it fell', async () => {
  const { buildTimeline30d } = await import('../server/services/openMeteo.ts');
  const { RESORT_BY_ID } = await import('../shared/resorts.ts');
  // Crystal Mountain's station on the storm of December 20, 2026. Its hourly depth rose from 64 to 77
  // inches between midnight and midnight of that day, and the daily feed stamps the 77 as December 20.
  const day = (date: string, sweIn: number, snowDepthIn: number) => ({
    date, sweIn, snowDepthIn, medianSweIn: null, tempF: 21,
  });
  const history = [
    day('2026-12-19', 15.7, 64),
    day('2026-12-20', 18.1, 77),
    day('2026-12-21', 18.8, 80),
    day('2026-12-22', 18.7, 75),
    day('2026-12-23', 19.4, 76),
  ];
  const { past15, report } = buildTimeline30d({
    resort: RESORT_BY_ID.get('crystal-mountain')!,
    queriedElevationFt: 6000,
    extendedDaily: undefined,
    snotelDailyNewSnow: computeSnotelDailyNewSnowMap(history),
    localTimeIso: '2026-12-24T14:00',
    todayLeftShare: 0.4,
  });
  const biggest = past15.reduce((a, b) => ((b.snowIn ?? 0) > (a.snowIn ?? 0) ? b : a));
  assert.equal(biggest.date, '2026-12-20');
  assert.equal(past15.at(-1)!.date, '2026-12-23');
  assert.ok(past15.at(-1)!.snowIn! > 0);
  assert.equal(report?.source, 'SNOTEL');
  assert.equal(report?.cutoff, '2026-12-24T00:00');
  assert.equal(report?.totals[1], past15.at(-1)!.snowIn);
});

test('days 11 to 15 use the scale that the forecast gives the ensemble over the first ten days', async () => {
  const { buildTimeline30d } = await import('../server/services/openMeteo.ts');
  const dates = Array.from({ length: 15 }, (_, i) => new Date(Date.UTC(2027, 0, 5 + i)).toISOString().slice(0, 10));
  const daily: Record<string, (number | null)[] | string[]> = { time: dates };
  for (const m of ['ncep_nbm_conus', 'ecmwf_ifs', 'ecmwf_aifs025_single']) {
    // No model reaches past day 10 here, so days 11 to 15 are the ensemble alone.
    daily[`snowfall_sum_${m}`] = dates.map((_, i) => (i < 10 ? 3 : null));
  }
  const tail = (ensembleIn: number, firstTen = ensembleIn, id = 'snowbird') =>
    buildTimeline30d({
      resort: resort(id),
      queriedElevationFt: resort(id).midElevationFt,
      extendedDaily: daily as Parameters<typeof buildTimeline30d>[0]['extendedDaily'],
      ensembleMeanByDate: new Map(dates.map((d, i) => [d, i < 10 ? firstTen : ensembleIn])),
      localTimeIso: '2027-01-05T08:00',
      todayLeftShare: 1,
    }).next15.slice(10).map((d) => d.snowIn);
  // 30" forecast where the ensemble has 20", so its 2" days count 3".
  assert.deepEqual(tail(2), [3, 3, 3, 3, 3]);
  // At most three times as much, and the usual ratio when the ensemble has nearly nothing to compare.
  assert.deepEqual(tail(1, 0.5), [3, 3, 3, 3, 3]);
  assert.deepEqual(tail(1, 0.1), [1.9, 1.9, 1.9, 1.9, 1.9]);
  // Nothing was measured in Europe and Japan, so nothing changed there.
  assert.deepEqual(tail(2, 2, 'zermatt'), [2.3, 2.3, 2.3, 2.3, 2.3]);
});

test('a distant station does not stand in for snowfall at the resort', async () => {
  const { resortDailyNewSnow } = await import('../server/services/snotel.ts');
  const { RESORT_BY_ID } = await import('../shared/resorts.ts');
  assert.equal(resortDailyNewSnow(RESORT_BY_ID.get('mammoth')!.snotel!, []), undefined);
  assert.ok(resortDailyNewSnow(RESORT_BY_ID.get('snowbird')!.snotel!, []));
});

test('a drifting snow pillow is not shown as new snow', () => {
  const day = (date: string, sweIn: number, snowDepthIn: number | null, gaugeIn: number | null) => ({
    date, sweIn, snowDepthIn, gaugeIn, medianSweIn: null, tempF: 20,
  });
  const gain = (after: ReturnType<typeof day>, before = day('2025-01-10', 10, 50, 20)) =>
    computeSnotelDailyNewSnowMap([before, after]).get('2025-01-12')!;
  assert.equal(gain(day('2025-01-11', 10.1, 49, 20)), 0);
  // Either sensor is enough to confirm snow, and so is a gain too large to be drift.
  assert.ok(gain(day('2025-01-11', 10.1, 49, 20.1)) > 1);
  assert.ok(gain(day('2025-01-11', 10.1, 51, 20)) > 1);
  assert.ok(gain(day('2025-01-11', 10.5, 49, 20)) > 1);
  // A sensor that did not report cannot rule snow out.
  assert.ok(gain(day('2025-01-11', 10.1, 49, null)) > 1);
  assert.ok(gain(day('2025-01-11', 10.1, null, 20)) > 1);
});

test('days with snow that few ensemble runs expect are named, and rain only when it is warm enough', async () => {
  const { noteOnDoubt } = await import('../src/utils/weather.ts');
  const day = (n: number, snowIn: number, tempHighF = 20) =>
    ({ date: `2027-01-0${n}`, dayName: `Day${n}`, snowIn, rainIn: 0, tempHighF });
  const odds = (n: number, chanceSnowPct: number) => ({ date: `2027-01-0${n}`, chanceSnowPct, memberCount: 82 });
  const ensemble = [odds(1, 0), odds(2, 28), odds(3, 0), odds(4, 90)];
  const today = '2027-01-01';
  assert.equal(
    noteOnDoubt([day(1, 2), day(2, 1.5), day(3, 0.6), day(4, 4), day(5, 2)], ensemble, today),
    'Few ensemble runs expect snow here on Day2 1/2 (23 of 82), so these amounts are uncertain.'
  );
  assert.match(noteOnDoubt([day(2, 1.5, 39)], ensemble, today)!, /It may rain instead\.$/);
  // Neither today, which is partly over, nor a day without an ensemble is in doubt.
  assert.equal(noteOnDoubt([day(1, 2), day(5, 2)], ensemble, today), null);
});

test('a day without rain in the blend still counts the models that have rain', () => {
  const day = time.slice(0, 24);
  const model = (id: string, tempF: number) => ({
    [`temperature_2m_${id}`]: day.map(() => tempF),
    [`relative_humidity_2m_${id}`]: day.map(() => 95),
    [`wind_speed_10m_${id}`]: day.map(() => 5),
    [`precipitation_${id}`]: day.map(() => 0.05),
  });
  const hourly = { time: day, ...model('ecmwf_ifs', 36), ...model('ecmwf_aifs025_single', 22), ...model('gfs_seamless', 22), ...model('gem_seamless', 22) };
  const [blend] = buildApexForecast({ hourly, queriedElevationFt: 2500 }).dailyPoints;
  assert.ok(blend.rainIn < 0.05 && blend.snowIn > 3, `${blend.rainIn} rain, ${blend.snowIn} snow`);
  assert.equal(blend.rainyModels, 1);
  assert.equal(buildApexForecast({ hourly: { time: day, ...model('gfs_seamless', 22) }, queriedElevationFt: 2500 }).dailyPoints[0].rainyModels, 0);
});

test('chart axes may leave out labels that overlap, and never ask for one at the very end', () => {
  const hours = (n: number) => Array.from({ length: n }, (_, i) => String(i));
  assert.deepEqual(axisLabels(hours(72), 12).ticks, ['0', '12', '24', '36', '48', '60']);
  assert.deepEqual(axisLabels(hours(49), 12).ticks, ['0', '12', '24', '36']);
  assert.deepEqual(axisLabels(hours(15), 2).ticks, ['0', '2', '4', '6', '8', '10', '12']);
  // With a number here every label is drawn, readable or not.
  assert.equal(axisLabels(hours(72), 12).interval, 'equidistantPreserveStart');
});

test('before 6 AM the last station report stays until the new one arrives', () => {
  const station = new Map(time.filter((t) => t.endsWith('T00:00') && t < '2024-03-01').map((t) => [t.slice(0, 10), 3]));
  const report = (at: string) => buildSnowReport(at, { time, snowfall: time.map(() => 1) }, station);
  assert.deepEqual(
    [report('2024-03-01T03:00').source, report('2024-03-01T03:00').cutoff, report('2024-03-01T03:00').totals[7]],
    ['SNOTEL', '2024-02-29T00:00', 21]
  );
  // From 6 AM the models cover a whole day more than the station.
  assert.deepEqual([report('2024-03-01T06:00').source, report('2024-03-01T06:00').cutoff], ['Modeled', '2024-03-01T06:00']);
  station.set('2024-03-01', 5);
  assert.deepEqual([report('2024-03-01T03:00').cutoff, report('2024-03-01T03:00').totals[1]], ['2024-03-01T00:00', 5]);
});

test('non-NBM models recover 3D frozen phase from Open-Meteo 7:1 snowfall and apply full dynamic SLR', () => {
  // Cold all-snow hour: Open-Meteo reports 0.7" at 7:1 for 0.1" water; dynamic SLR at 18°F is ~15.4:1.
  const cold = computeModelSnowIn({ modelId: 'ecmwf_ifs', precipIn: 0.1, wetBulbF: 18, windMph: 8, nativeSnowIn: 0.7 });
  assert.ok(Math.abs(cold.snowFrac - 1) < 1e-12, `snowFrac ${cold.snowFrac}`);
  assert.ok(cold.snowIn > 1.4 && cold.snowIn < 1.7, `cold snow ${cold.snowIn}`);
  // Warm-nose freezing rain: surface wet-bulb is 25°F, yet model reports 0 snowfall -> 0 snow, not fabricated powder.
  const ice = computeModelSnowIn({ modelId: 'ecmwf_ifs', precipIn: 0.2, wetBulbF: 25, windMph: 8, nativeSnowIn: 0 });
  assert.equal(ice.snowFrac, 0);
  assert.equal(ice.snowIn, 0);
  // Warm surface air caps snow to 0 even if a coarse model still reported residual snowfall.
  const warm = computeModelSnowIn({ modelId: 'ecmwf_ifs', precipIn: 0.2, wetBulbF: 36, windMph: 8, nativeSnowIn: 0.5 });
  assert.equal(warm.snowIn, 0);
  // NOAA NBM keeps its own calibrated ratio (85% native).
  const nbm = computeModelSnowIn({ modelId: 'ncep_nbm_conus', precipIn: 0.1, wetBulbF: 18, windMph: 8, nativeSnowIn: 2.1 });
  assert.ok(nbm.snowIn > 1.95 && nbm.snowIn < 2.1, `nbm snow ${nbm.snowIn}`);
  // Dynamic SLR is continuous across 9°F.
  assert.ok(Math.abs(computeDynamicSLR(9, 10) - computeDynamicSLR(8.99, 10)) <= 0.1);
});

test('model weights interpolate smoothly with lead time and taper before dropout', () => {
  const m = { weight: 0.34, longWeight: 0.18 };
  assert.equal(modelWeightAtHour(m, 0, null), 0.34);
  assert.equal(modelWeightAtHour(m, 24, null), 0.34);
  assert.ok(Math.abs(modelWeightAtHour(m, 72, null) - 0.26) < 1e-9);
  assert.equal(modelWeightAtHour(m, 120, null), 0.18);
  assert.equal(modelWeightAtHour(m, 240, null), 0.18);
  // Final 6 hours taper linearly toward 0 (6/7 down to 1/7).
  assert.ok(Math.abs(modelWeightAtHour(m, 12, 5) - 0.34 * (6 / 7)) < 1e-9);
  assert.ok(Math.abs(modelWeightAtHour(m, 12, 0) - 0.34 * (1 / 7)) < 1e-9);
});

test('wind direction uses a weighted circular mean instead of averaging across north', () => {
  assert.equal(blendWindDirectionDeg([{ deg: 350, weight: 0.5 }, { deg: 10, weight: 0.5 }]), 0);
  assert.equal(blendWindDirectionDeg([{ deg: 270, weight: 0.75 }, { deg: 360, weight: 0.25 }]), 288);
  assert.equal(blendWindDirectionDeg([{ deg: 90, weight: 0.7 }, { deg: 270, weight: 0.3 }]), 90);
  assert.equal(blendWindDirectionDeg([]), null);
});

test('hourly elevation projection preserves warm-nose freezing rain while crossing rain-snow lines', () => {
  const base = { snowIn: 0, precipIn: 0.1, tempF: 38, wetBulbF: 36.5, humidityPct: 90, windMph: 8 };
  assert.equal(projectHourlySnowAtHour(base, 0), 0);
  assert.ok(projectHourlySnowAtHour(base, 3000) > 0.8, 'rain at base turns into snow 3,000 ft higher');
  // Cold freezing rain (warm nose aloft) stays 0 higher up instead of inventing snow.
  const ice = { snowIn: 0, precipIn: 0.1, tempF: 25, wetBulbF: 24, humidityPct: 95, windMph: 8 };
  assert.equal(projectHourlySnowAtHour(ice, 2000), 0);
  // Going lower from a cold snow hour reduces accumulation.
  const mid = { snowIn: 0.2, precipIn: 0.15, tempF: 30, wetBulbF: 29, humidityPct: 90, windMph: 8 };
  assert.ok(projectHourlySnowAtHour(mid, -2500) < 0.05);
});

test('forecast snapshot archiving writes once per 12h UTC cycle and keeps the newest 14 cycles', async () => {
  const { archiveForecastSnapshot, utcCycleKey } = await import('../server/services/openMeteo.ts');
  const { persistentCache } = await import('../server/services/persistentCache.ts');
  assert.equal(utcCycleKey(Date.UTC(2026, 11, 28, 5, 30)), '2026-12-28T00Z');
  assert.equal(utcCycleKey(Date.UTC(2026, 11, 28, 12, 0)), '2026-12-28T12Z');

  const makeSnap = (ms: number, precip: number) => ({
    updatedAt: ms,
    data: {
      snowbird: {
        utc_offset_seconds: 0,
        daily: {
          time: ['2026-12-28', '2026-12-29'],
          precipitation_sum_ecmwf_ifs: [precip, 0.5],
          snowfall_sum_ecmwf_ifs: [precip * 7, 3.5],
        },
      },
    },
  });
  const baseMs = Date.UTC(2027, 5, 1, 2, 0);
  assert.equal(await archiveForecastSnapshot(makeSnap(baseMs, 0.25)), true);
  // Second call inside the same 12-hour cycle is a no-op.
  assert.equal(await archiveForecastSnapshot(makeSnap(baseMs + 3 * 3_600_000, 0.99)), false);
  // Writing 15 more distinct 12-hour cycles trims the archive to 14.
  for (let c = 1; c <= 15; c++) {
    assert.equal(await archiveForecastSnapshot(makeSnap(baseMs + c * 12 * 3_600_000, c * 0.1)), true);
  }
  const saved = await persistentCache.stored<{ cycle: string; resorts: Record<string, { models: Record<string, [number | null, number | null][]> }> }[]>('forecast-archive-v1.json');
  assert.equal(saved?.length, 14);
  assert.equal(saved![0].cycle, utcCycleKey(baseMs + 2 * 12 * 3_600_000));
  assert.deepEqual(saved![13].resorts.snowbird.models.ecmwf_ifs[0], [1.5, 10.5]);
});
