import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSnowReport } from '../server/services/snowReports.ts';
import { buildApexForecast } from '../server/services/snowEngine.ts';
import { computeSnotelDailyNewSnowMap } from '../server/services/snotel.ts';
import { completeSum } from '../shared/weatherExplorer.ts';
import { evaluateResortAlert } from '../src/components/PowderAlertModal.tsx';
import type { ResortLeaderboardItem } from '../shared/types.ts';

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
      temperature_2m_icon_seamless: hours.map(() => 20),
      relative_humidity_2m_icon_seamless: hours.map(() => 80),
      wind_speed_10m_icon_seamless: hours.map(() => 10),
      precipitation_icon_seamless: hours.map((_, i) => (i < 30 ? 0 : null)),
    },
    queriedElevationFt: 9000,
  });
  const icon = modelSummaries.find((m) => m.id === 'icon_seamless')!;
  assert.deepEqual(icon.dailySnow, [0, null]);
  assert.equal(icon.total5dIn, null);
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
