import { json, withFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { RESORT_BY_ID } from '../shared/resorts.ts';
import type { LiveResortReport } from '../shared/types.ts';
import { buildTimeline30d } from '../server/services/openMeteo.ts';
import { addReport, fetchReportedSnow, joinReported } from '../server/services/reportedSnow.ts';

const down = json({}, 503);

const filed = (updatedAt: string | null, snow24hIn: number | null, snow48hIn: number | null = null, more = {}) =>
  ({ updatedAt, snow24hIn, snow48hIn, ...more }) as LiveResortReport;

test('a morning report counts for the day before, and the rest of its 48 hours for the day before that', () => {
  assert.deepEqual(addReport(undefined, filed('2026-12-27T06:07:00', 4, 12, { summit24hIn: 4, summit48hIn: 16 })), {
    filedAt: '2026-12-27T06:07',
    days: { '2026-12-26': { snowIn: 4, summitSnowIn: 4 }, '2026-12-25': { snowIn: 8, summitSnowIn: 12 } },
  });
  // Ski Utah's times are in UTC: this one was filed at 5:16 AM.
  assert.equal(addReport(undefined, filed('2026-12-27T12:16:07Z', 0, 3))!.filedAt, '2026-12-27T05:16');
  // 48 hours with less snow than 24 cannot be right.
  assert.deepEqual(Object.keys(addReport(undefined, filed('2026-12-27T05:12:00', 5, 2))!.days), ['2026-12-26']);
});

test('reports that do not describe the past morning are left out', () => {
  // Several resorts get zeros filled in on the afternoon.
  assert.equal(addReport(undefined, filed('2026-12-26T13:16:00', 0, 1)), undefined);
  assert.equal(addReport(undefined, filed('2026-12-27T06:00:00', null, 5)), undefined);
  assert.equal(addReport(undefined, filed(null, 5)), undefined);
  // A lift that changed at 1 AM moves the time of the report, but not its figures.
  assert.equal(addReport(undefined, filed('2026-12-27T01:10:00', 9)), undefined);
  const known = addReport(undefined, filed('2026-12-27T06:00:00', 4))!;
  assert.equal(addReport(known, filed('2026-12-26T06:00:00', 9)), known);
});

test('reported days are kept, and joined when two copies differ', () => {
  const first = addReport(undefined, filed('2026-12-26T06:00:00', 12, 14))!;
  const both = addReport(first, filed('2026-12-27T06:00:00', 4, 12))!;
  assert.deepEqual(both.days, { '2026-12-24': { snowIn: 2 }, '2026-12-25': { snowIn: 12 }, '2026-12-26': { snowIn: 4 } });
  const forgot = addReport(undefined, filed('2026-12-27T06:00:00', 4, 12))!;
  assert.deepEqual(joinReported(first, forgot), both);
  assert.deepEqual(joinReported(forgot, first), both);
  assert.deepEqual(Object.keys(addReport(both, filed('2027-01-20T06:00:00', 1))!.days), ['2027-01-19']);
});

const timelineAt = (localTimeIso: string, reportedSnow = addReport(undefined, filed('2026-12-27T06:07:00', 4, 12, { summit24hIn: 4, summit48hIn: 16 }))) =>
  buildTimeline30d({
    resort: RESORT_BY_ID.get('jackson-hole')!,
    queriedElevationFt: 8400,
    extendedDaily: undefined,
    // Keyed by the day after the snow fell. The station had 1 inch on each day through December 26.
    snotelDailyNewSnow: new Map(Array.from({ length: 27 }, (_, i) => [`2026-12-${String(i + 1).padStart(2, '0')}`, 1])),
    reportedSnow,
    localTimeIso,
    todayLeftShare: 0.5,
  });

test('the snow report uses what the resort reported, and the station for the other days', () => {
  const { past15, report, last24hIn, last24hSource, last24hTimestamp } = timelineAt('2026-12-27T09:19');
  assert.deepEqual(past15.slice(-3).map((d) => [d.date, d.snowIn, d.summitSnowIn, d.reported]), [
    ['2026-12-24', 1, past15[12].summitSnowIn, undefined],
    ['2026-12-25', 8, 12, true],
    ['2026-12-26', 4, 4, true],
  ]);
  assert.deepEqual(report.totals, { 1: 4, 2: 12, 3: 13, 7: 17, 15: 25 });
  assert.deepEqual([last24hIn, last24hSource, last24hTimestamp], [4, 'Reported', 'Sun 27 6a']);
});

test('after midnight the last report stays until there is a new one', () => {
  const night = timelineAt('2026-12-28T02:00').report;
  assert.deepEqual([night.source, night.cutoff, night.totals[1], night.totals[2], night.totals[15]], ['Reported', '2026-12-27T06:07', 4, 12, 25]);
  // By 6 AM a report for the new day is due. Without one, its snow is unknown here.
  const morning = timelineAt('2026-12-28T07:00').report;
  assert.deepEqual([morning.source, morning.totals[1]], ['Modeled', null]);
});

test('without a report nothing changes', () => {
  const { past15, report } = timelineAt('2026-12-27T09:19', { filedAt: '2026-11-01T06:00', days: {} });
  assert.deepEqual([report.source, report.cutoff, report.totals[1], report.totals[15]], ['SNOTEL', '2026-12-27T00:00', 1, 15]);
  assert.ok(past15.every((d) => !d.reported));
});

test('days saved earlier are not lost when a refresh adds new ones', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T18:00:00Z') });
  const file = path.join(process.env.SNOW_CACHE_DIR!, 'reported-snow-v1.json');
  const old = { filedAt: '2026-12-26T06:00', days: { '2026-12-20': { snowIn: 9 }, '2026-12-25': { snowIn: 12 } } };
  fs.writeFileSync(file, JSON.stringify({ updatedAt: 0, data: { 'jackson-hole': old, alta: old } }));
  const jackson = json({
    lastModified: '2026-12-27T06:07:00.000-07:00',
    snow: { midMountain: { newSnowLast24H: { value: '4' }, newSnowLast48H: { value: '12' } } },
  });
  const all = await withFetch([[/jacksonhole/, jackson], [/./, down]], () => fetchReportedSnow());
  assert.deepEqual(all['jackson-hole'].days, { ...old.days, '2026-12-26': { snowIn: 4 } });
  assert.deepEqual(all.alta, old);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).data, all);
});
