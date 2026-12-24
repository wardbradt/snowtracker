import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { cache } from '../server/services/cache.ts';
import { buildLocalForecasterHub, fetchLocalMeteorologistBlogs } from '../server/services/forecasters.ts';
import { fetchPointElevation, fetchRadarFrames, geocodeLocation } from '../server/services/openMeteo.ts';
import { fetchLiveResortOpsAndWebcams } from '../server/services/resortOps.ts';
import { fetchAllSnotelSummaries, fetchMultiStationSnapshots, fetchSnotelForStation } from '../server/services/snotel.ts';
import { describeReportTime } from '../src/utils/reportTime.ts';
import { json, resort, withFetch } from './helpers.ts';

beforeEach(() => cache.clear());

const alta = resort('alta');
const down = json({}, 503);
const text = (body: string) => () => new Response(body);

test('a failed source is an error that is retried, never an empty result that is cached', async () => {
  const loaders: [string, () => Promise<unknown>][] = [
    ['elevation', () => fetchPointElevation(40, -111)],
    ['place search', () => geocodeLocation('Chamonix')],
    ['radar', fetchRadarFrames],
    ['blogs', fetchLocalMeteorologistBlogs],
    ['station', () => fetchSnotelForStation(alta.snotel!)],
    ['stations', () => fetchMultiStationSnapshots([alta.snotel!])],
    ['all stations', fetchAllSnotelSummaries],
  ];
  for (const [name, load] of loaders) {
    await assert.rejects(withFetch([[/./, down]], load), Error, name);
  }
});

test('a place without a known elevation says so', async () => {
  const [place] = await withFetch(
    [[/geocoding/, json({ results: [{ id: 1, name: 'X', country: 'France', country_code: 'FR', latitude: 45, longitude: 6 }] })]],
    () => geocodeLocation('X place')
  );
  assert.equal(place.elevationFt, null);
});

const skiUtah = (runs: string, comments: string) => `<div class="snowreport-resort-top-page">
  <span>updated</span><b>2026-12-24 12:17:40.341000+00:00</b>
  <p>Past 24 HR</p><p>3&rdquo;</p><p>base depth</p><p>63&rdquo;</p>
  <h4>Alta comments:</h4><p>${comments}</p><p>terrain</p><p>${runs}</p></div>`;
const reportFrom = (html: string) =>
  withFetch([[/skiutah/, text(html)], [/./, down]], () =>
    fetchLiveResortOpsAndWebcams({ resort: alta, snotel: null, timeline: { report: { source: 'SNOTEL', totals: {} } } as never })
  ).then((r) => r.liveReport);

test('a resort counts as open or closed only when its runs are reported', async () => {
  const status = async (runs: string) => {
    cache.clear();
    return (await reportFrom(skiUtah(runs, 'Anticipated Operations Status'))).operatingStatus;
  };
  assert.equal(await status('111/118 runs'), 'Open');
  assert.equal(await status('0/118 runs'), 'Closed');
  assert.equal(await status('see website'), 'Unknown');
});

test('the resort report keeps its real time and only real comments', async () => {
  const headingOnly = await reportFrom(skiUtah('1/2 runs', 'Anticipated Operations Status'));
  assert.equal(headingOnly.updatedAt, '2026-12-24T12:17:40Z');
  assert.equal(headingOnly.resortComments, null);
  cache.clear();
  assert.match((await reportFrom(skiUtah('1/2 runs', 'All lifts are scheduled to open at 9.'))).resortComments!, /^All lifts/);
});

test('a nameless report is not matched to a resort', async () => {
  const items = [{ resortName: 'Ski Area', openDownHillTrails: '5' }];
  const { liveReport } = await withFetch([[/snocountry/, json({ items })], [/./, down]], () =>
    fetchLiveResortOpsAndWebcams({ resort: resort('vail'), snotel: null, timeline: { report: { source: 'SNOTEL', totals: {} } } as never })
  );
  assert.equal(liveReport.isOfficial, false);
});

test('a report more than a day old is marked, in either kind of time', () => {
  const now = Date.parse('2026-12-24T22:00:00Z');
  const local = '2026-12-24T15:00';
  assert.equal(describeReportTime('2026-12-24T12:00:00Z', local, now)!.isOld, false);
  assert.equal(describeReportTime('2026-12-23T12:00:00Z', local, now)!.isOld, true);
  assert.equal(describeReportTime('2026-12-23T16:00:00', local, now)!.isOld, false);
  assert.deepEqual(describeReportTime('2026-12-23T07:36:00', local, now), {
    label: 'Dec 23, 7:36 AM resort time',
    isOld: true,
  });
});

const rss = (date: string) => `<rss><item><title>Storm</title><link>https://x.test</link>${date}</item></rss>`;

test('an undated blog post stays undated instead of looking new', async () => {
  const posts = await withFetch(
    [[/blogspot/, text(rss(''))], [/weatherwest/, text(rss('<pubDate>Tue, 22 Dec 2026 10:00:00 GMT</pubDate>'))]],
    fetchLocalMeteorologistBlogs
  );
  assert.deepEqual(posts.map((p) => p.publishedAt), ['2026-12-22T10:00:00.000Z', null]);
});

test("a resort page tells a failed blog from a region without one", async () => {
  const hub = (id: string) =>
    withFetch([[/./, down]], () =>
      buildLocalForecasterHub({
        resort: resort(id), firstChair: null, powderQuality: null, confidence: null, daily: [], windHolds: [], snotel: null,
        totals: { next24hIn: null, next48hIn: null, next72hIn: null, next5dIn: null, next10dIn: null, next15dIn: null, next5dMinIn: null, next5dMaxIn: null },
      })
    );
  assert.equal((await hub('alta')).localBlogPosts, null);
  assert.deepEqual((await hub('vail')).localBlogPosts, []);
});
