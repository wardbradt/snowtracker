import { json, resort, withFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, mock } from 'node:test';
import { RESORT_BY_ID } from '../shared/resorts.ts';
import { cache } from '../server/services/cache.ts';
import { addReport, type ReportedSnow } from '../server/services/reportedSnow.ts';
import { fetchOfficialReport } from '../server/services/resortOps.ts';
import { fetchOwnReport, parseReportTime, RESORTS_WITH_OWN_REPORT } from '../server/services/resortReports.ts';

const NOW = Date.parse('2026-12-27T18:00:00Z');
const html = (body: string) => () => new Response(body, { headers: { 'content-type': 'text/html' } });

beforeEach(() => {
  cache.clear();
  mock.timers.enable({ apis: ['Date'], now: NOW });
});
afterEach(() => mock.timers.reset());

const read = async (id: string, answer: () => Response) =>
  (await withFetch([[/./, answer]], () => fetchOwnReport(resort(id))))!;

test('every resort with a reader exists', () => {
  assert.deepEqual(RESORTS_WITH_OWN_REPORT.filter((id) => !RESORT_BY_ID.has(id)), []);
  assert.equal(new Set(RESORTS_WITH_OWN_REPORT).size, RESORTS_WITH_OWN_REPORT.length);
});

test('report times are read in the forms that resorts print', () => {
  const cases: [string, string | null][] = [
    ['December 27, 2026 at 9:40am', '2026-12-27T09:40:00'],
    ['6:00 AM REPORT – December 27 2026', '2026-12-27T06:00:00'],
    ['Dec 27, 2026 - 06:12', '2026-12-27T06:12:00'],
    ['12/27/2026 05:23 AM', '2026-12-27T05:23:00'],
    ['12/27/26 6 AM', '2026-12-27T06:00:00'],
    ['12/27 at 6am', '2026-12-27T06:00:00'],
    ['8:40:52 12/27/26', '2026-12-27T08:40:00'],
    ['2026-12-27 - 04:13 MT', '2026-12-27T04:13:00'],
    ['Sunday, December 27th, 2026 10:19 AM', '2026-12-27T10:19:00'],
    ['10:07 AM 27 December, 2026', '2026-12-27T10:07:00'],
    ['Sunday, Dec. 27, 2026: | 9:30 a.m.', '2026-12-27T09:30:00'],
    ['Sun Dec 27 2026 07:27:28 GMT-0600 (Mountain Daylight Time)', '2026-12-27T07:27:00'],
    ['December 27, 2026 12:05 AM', '2026-12-27T00:05:00'],
    ['December 25, 2026 4:58 PM', '2026-12-25T16:58:00'],
    ['December 27, 2026', null],
    ['9:40am', null],
  ];
  for (const [text, iso] of cases) assert.equal(parseReportTime(text, NOW), iso, text);
  // Without a year it is the nearest one.
  assert.equal(parseReportTime('December 31, 6:38am', Date.parse('2027-01-01T12:00:00Z')), '2026-12-31T06:38:00');
  assert.equal(parseReportTime('January 1, 6:38am', Date.parse('2026-12-31T23:00:00Z')), '2027-01-01T06:38:00');
});

test('mtnfeed: "--" is missing, and the main figure is from the first place that measures', async () => {
  const area = (day: string, two: string, base: string) => ({ Last24HoursIn: day, Last48HoursIn: two, BaseIn: base, SinceLiftsClosedIn: '--' });
  const none = area('--', '--', '--');
  const feed = (areas: object) => json({ SnowReport: { LastUpdate: '2026-12-27T06:16:42-0800', TotalOpenTrails: 168, TotalTrails: 181, ...areas } });
  const mammoth = (await read('mammoth', feed({ BaseArea: area('7', '9', '30'), MidMountainArea: area('11', '20', '54'), SummitArea: area('14', '25', '62') }))).report;
  assert.deepEqual(
    [mammoth.source, mammoth.isOfficial, mammoth.updatedAt, mammoth.overnightIn, mammoth.snow24hIn, mammoth.snow48hIn, mammoth.summit24hIn, mammoth.summit48hIn, mammoth.baseDepthIn, mammoth.baseDepthMaxIn, mammoth.openPct],
    [resort('mammoth').name, true, '2026-12-27T06:16:42', null, 11, 20, 14, 25, 54, 62, 93]
  );
  const june = (await read('june-mountain', feed({ BaseArea: area('4', '5', '0'), MidMountainArea: none, SummitArea: none }))).report;
  assert.deepEqual([june.snow24hIn, june.summit24hIn, june.baseDepthIn], [4, null, null]);
});

test('ReportPal: each mountain reads its own place, never the cross-country center', async () => {
  const inches = (v: string) => ({ inches: v, centimeters: '0' });
  const place = (name: string, day: string, two: string) => ({ name, snow24Hours: inches(day), snow48Hours: inches(two), baseMin: inches('49'), baseMax: inches('60') });
  const feed = json({
    updated: '2026-12-27T17:55:00Z',
    commentsUpdated: '2026-12-27T16:14:49Z',
    currentConditions: {
      resortwide: { numTrailsOpen: 21, numTrailsTotal: 126, numLiftsOpen: 3, numLiftsTotal: 25 },
      resortLocations: { location: [{ name: 'Nordic', snow24Hours: null }, place('Summit West', '3', '12'), place('Alpental Mid', '6', '10'), place('Alpental Top', '11', '16')] },
    },
  });
  const west = (await read('snoqualmie', feed)).report;
  assert.deepEqual([west.updatedAt, west.snow24hIn, west.snow48hIn, west.summit24hIn, west.liftsOpen], ['2026-12-27T08:14:49', 3, 12, null, 3]);
  const alpental = (await read('alpental', feed)).report;
  assert.deepEqual([alpental.snow24hIn, alpental.snow48hIn, alpental.summit24hIn, alpental.summit48hIn, alpental.liftsOpen], [6, 10, 11, 16, null]);
  await assert.rejects(read('cypress', feed), /does not list Mid Mountain/);
});

test('Powdr: past mornings count what fell since the morning before, in inches', async () => {
  const filed = (date: string, amount: number, more = {}) => ({
    date, amount, location: { name: 'Primary' }, unit_of_measurement: 'in', base_depth: 40, computed: { '24_hour': 0, '48_hour': 0, total: 90 }, ...more,
  });
  const reports = [
    filed('2026-12-27 05:38:00', 6),
    filed('2026-12-27 06:00:00', 99, { location: { name: 'Nordic' } }),
    filed('2026-12-26 05:55:00', 3),
    filed('2026-12-25 16:00:00', 2),
    filed('2026-12-25 05:30:00', 1),
    // Nothing was filed on December 24, so the 1 inch above may be of two days.
    filed('2026-12-23 05:30:00', 4),
  ];
  const { report, earlier } = await read('mt-bachelor', json(reports));
  assert.deepEqual([report, ...earlier!].map((r) => [r.updatedAt, r.snow24hIn, r.snow48hIn]), [
    ['2026-12-27T05:38:00', 6, 11],
    ['2026-12-26T05:55:00', 5, null],
    ['2026-12-25T16:00:00', null, 3],
    ['2026-12-25T05:30:00', null, 1],
    ['2026-12-23T05:30:00', null, null],
  ]);
  const days = [report, ...earlier!].reverse().reduce(addReport, undefined as ReportedSnow | undefined)!.days;
  assert.deepEqual(days, { '2026-12-25': { snowIn: 5 }, '2026-12-26': { snowIn: 6 } });

  cache.clear();
  const metric = (await read('silverstar', json(reports.map((r) => ({ ...r, unit_of_measurement: 'cm' }))))).report;
  assert.deepEqual([metric.snow24hIn, metric.baseDepthIn], [2.4, 15.7]);
});

test('Resorts of the Canadian Rockies: centimeters and the time as it was saved', async () => {
  const file = { saveDate: 'Sun%20Dec%2027%202026%2007%3A27%3A28%20GMT-0600%20(Mountain%20Daylight%20Time)', newSnow24: '7', newSnow48: '11', snowPack: '110', runsOpen: '72', liftsOperating: '0' };
  const { report } = await read('kicking-horse', json(file));
  assert.deepEqual([report.updatedAt, report.snow24hIn, report.snow48hIn, report.baseDepthIn, report.liftsOpen, report.trailsOpen], ['2026-12-27T07:27:00', 2.8, 4.3, 43.3, null, 72]);
  // Mont-Sainte-Anne's copy of this file has not changed since 2022.
  await assert.rejects(read('fernie', json({ ...file, saveDate: 'Wed%20Mar%2009%202022%2007%3A27%3A28%20GMT-0700' })), /is from 2022-03-09/);
});

test('Aspen: asks for the right mountain', async () => {
  const body = { lastUpdated: '09:31 AM Dec 27, 2026', snow24Hours: { inches: '0' }, snow48Hours: { inches: '3' }, snowBase: { inches: '28' }, lifts: { openCount: 6, totalCount: 6 } };
  await withFetch([[/./, json(body)]], async (calls) => {
    const { report } = (await fetchOwnReport(resort('aspen-snowmass')))!;
    assert.match(calls[0], /mountain=Snowmass$/);
    assert.deepEqual([report.updatedAt, report.snow24hIn, report.snow48hIn, report.baseDepthIn], ['2026-12-27T09:31:00', 0, 3, 28]);
  });
});

test('report pages: the figures belong to the right place and period', async () => {
  const wolf = (await read('wolf-creek', html('<h2>Snow Conditions</h2><p>Updated:</p><b>Dec 27, 2026 - 06:12</b><p>in the last...</p><i>24 hours</i><b>4</b>"<i>48 hours</i><b>9</b>"'))).report;
  assert.deepEqual([wolf.updatedAt, wolf.snow24hIn, wolf.snow48hIn, wolf.trailsOpen, wolf.baseDepthIn], ['2026-12-27T06:12:00', 4, 9, null, null]);

  const rows = (day: string) => `<p>Last updated: 8:51:24, 2026-12-27</p><b>24 hr snow</b><i>5"</i><i>3"</i><i>2"</i><b>48 hr snow</b><i>9"</i><i>7"</i><i>4"</i><h3>${day} Conditions Report</h3>`;
  const ridge = (await read('mission-ridge', html(rows('12/27/26')))).report;
  assert.deepEqual([ridge.updatedAt, ridge.snow24hIn, ridge.snow48hIn, ridge.summit24hIn], ['2026-12-27T08:51:00', 3, 7, 5]);
  // The page always says that it was updated now, but yesterday's report is yesterday's.
  cache.clear();
  assert.equal((await read('mission-ridge', html(rows('12/26/26')))).report.updatedAt, '2026-12-26T08:51:00');

  const lodge = (await read('red-lodge', html('<p>12/27/26</p><p>6 AM:</p><td>Mid-Mountain</td>&nbsp<td>1″</td>&nbsp<td>2″</td>&nbsp<td>5″</td>'))).report;
  assert.deepEqual([lodge.updatedAt, lodge.snow24hIn, lodge.snow48hIn], ['2026-12-27T06:00:00', 2, 5]);

  const castle = (await read('castle-mountain', html('<p>Last updated: 2026-12-27 - 04:13 MT</p><b>5 cm</b><i>Fresh Snow (24 hrs)</i>'))).report;
  assert.equal(castle.snow24hIn, 2);
});

test('a page that changed or has no date is an error, and the resort goes back to the estimate', async (t) => {
  t.mock.method(console, 'warn', () => {});
  await assert.rejects(read('loveland', html('<p>6:00 AM REPORT – December 27 2026</p><p>We moved!</p>')), /is empty/);
  cache.clear();
  await assert.rejects(read('loveland', html('<b>4"</b><i>24 HOUR</i>')), /has no date/);
  cache.clear();
  const failed = await withFetch([[/./, json({}, 503)]], () => fetchOfficialReport(resort('loveland')));
  assert.equal(failed.report, null);
  assert.equal(await fetchOwnReport(resort('vail')), null);
});
