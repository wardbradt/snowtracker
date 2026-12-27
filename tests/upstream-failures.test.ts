import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { cache } from '../server/services/cache.ts';
import { buildLocalForecasterHub, fetchAvalancheForecasterBrief, fetchLocalMeteorologistBlogs } from '../server/services/forecasters.ts';
import { fetchDailySnowReports } from '../server/services/nws.ts';
import { fetchPointElevation, fetchRadarFrames, fetchResortDetail, geocodeLocation } from '../server/services/openMeteo.ts';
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

test('the place search understands short names and the mark for an unknown height', async () => {
  const known: Record<string, number> = { 'Mount Hood': 3425, 'St. Moritz': 1845, 'Saint Gervais': 860, 'Mount Saint Helens': 2549, Svolv: -9999 };
  const heights = (query: string) =>
    withFetch(
      Object.entries(known).map(([name, elevation]): [RegExp, () => Response] => [
        new RegExp(`name=${encodeURIComponent(name).replace('.', '\\.')}&`),
        json({ results: [{ id: 1, name, country: 'X', country_code: 'X', latitude: 45, longitude: 6, elevation }] }),
      ]).concat([[/geocoding/, json({})]]),
      () => geocodeLocation(query)
    ).then((places) => places.map((p) => p.elevationFt));
  assert.deepEqual(await heights('mt. Hood'), [11237]);
  assert.deepEqual(await heights('St Moritz'), [6053]);
  assert.deepEqual(await heights('st. Gervais'), [2822]);
  assert.deepEqual(await heights('mt. st. Helens'), [8363]);
  assert.deepEqual(await heights('Mount St Helens'), [8363]);
  assert.deepEqual(await heights('Svolv'), [null]);
  assert.deepEqual(await heights('Stowe'), []);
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

test('a resort does not get the report of a mountain with a similar name, and a range of depths stays a range', async () => {
  const items = [
    { resortName: 'Aspen Mountain', openDownHillTrails: '71', avgBaseDepthMin: '20', avgBaseDepthMax: '28' },
    { resortName: 'Alyeska Resort', openDownHillTrails: '40', avgBaseDepthMin: '18', avgBaseDepthMax: '104' },
  ];
  const report = (id: string) =>
    withFetch([[/snocountry/, json({ items })], [/./, down]], async () => {
      const timeline = { report: { source: 'SNOTEL', totals: {} } } as never;
      return (await fetchLiveResortOpsAndWebcams({ resort: resort(id), snotel: null, timeline })).liveReport;
    });
  const snowmass = await report('aspen-snowmass');
  assert.deepEqual([snowmass.isOfficial, snowmass.trailsOpen], [false, null]);
  const alyeska = await report('alyeska');
  assert.deepEqual([alyeska.isOfficial, alyeska.baseDepthIn, alyeska.baseDepthMaxIn], [true, 18, 104]);
});

test('Jackson Hole reports its own snow at mid-mountain and the summit', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T18:00:00Z') });
  const inches = (value: string) => ({ unit: 'INCH', value });
  const body = {
    lastModified: '2026-12-27T06:07:00.000-07:00',
    snow: {
      detail: 'More falling as I type.',
      midMountain: { newSnowLast24H: inches('4'), newSnowLast48H: inches('12'), newSnowSinceLiftsClosed: inches('4'), totalSnowDepth: inches('39'), seasonTotalSnow: inches('100') },
      tramSummit: { newSnowLast24H: inches('4'), newSnowLast48H: inches('16'), totalSnowDepth: inches('63') },
    },
    liftStatus: { openLifts: 13, totalLifts: 13 },
    trailStatus: { openTrails: 108, totalTrails: 140 },
  };
  const report = (answer: () => Response) => {
    cache.clear();
    return withFetch([[/jacksonhole/, answer], [/./, down]], async () => {
      const timeline = { report: { source: 'SNOTEL', totals: {} } } as never;
      return (await fetchLiveResortOpsAndWebcams({ resort: resort('jackson-hole'), snotel: null, timeline })).liveReport;
    });
  };
  const r = await report(json(body));
  assert.deepEqual(
    [r.isOfficial, r.updatedAt, r.snow24hIn, r.snow48hIn, r.summit24hIn, r.summit48hIn, r.baseDepthIn, r.baseDepthMaxIn, r.liftsOpen, r.openPct],
    [true, '2026-12-27T06:07:00', 4, 12, 4, 16, 39, 63, 13, 77]
  );
  assert.equal((await report(down)).isOfficial, false);
  assert.equal((await report(json({ snow: {} }))).isOfficial, false);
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

const hub = (id: string) =>
  withFetch([[/./, down]], () =>
    buildLocalForecasterHub({
      resort: resort(id), firstChair: null, powderQuality: null, confidence: null, daily: [], windHolds: [], snotel: null,
      totals: { next24hIn: null, next48hIn: null, next72hIn: null, next5dIn: null, next10dIn: null, next15dIn: null, next5dMinIn: null, next5dMaxIn: null },
    })
  );

test("a resort page tells a failed blog from a region without one", async () => {
  assert.equal((await hub('alta')).localBlogPosts, null);
  assert.deepEqual((await hub('vail')).localBlogPosts, []);
});

const maintenance = () =>
  new Response('<html>Maintenance</html>', { status: 200, headers: { 'content-type': 'text/html' } });

test('a maintenance page of an optional service does not take down the resort page', async () => {
  const midnight = Math.floor(Date.now() / 86_400_000 - 1) * 86_400_000;
  const time = Array.from({ length: 11 * 24 }, (_, i) => new Date(midnight + i * 3_600_000).toISOString().slice(0, 16));
  const model = (name: string, value: number) => ({ [`${name}_gfs_seamless`]: time.map(() => value) });
  const hourly = {
    time, ...model('temperature_2m', 20), ...model('relative_humidity_2m', 80), ...model('precipitation', 0.02),
    ...model('snowfall', 0.3), ...model('wind_speed_10m', 5),
  };
  const page = await withFetch(
    [
      [/ensemble-api|past_days=16/, maintenance],
      [/api\.open-meteo\.com/, json({ utc_offset_seconds: 0, hourly })],
      [/./, maintenance],
    ],
    () => fetchResortDetail(resort('niseko'), 'mid')
  );
  assert.ok(page.totals.next5dIn! > 10);
  assert.equal(page.totals.next15dIn, null);
  assert.equal(page.ensembleSummary, null);
});

test('blogs and discussions without content count as failed, so they do not replace good ones', async () => {
  await assert.rejects(withFetch([[/./, maintenance]], fetchLocalMeteorologistBlogs));
  const list = json({ '@graph': [{ id: 'x', issuingOffice: 'KSLC', issuanceTime: '2026-12-24T12:00:00Z' }] });
  await assert.rejects(withFetch([[/types\/AFD/, list], [/products\//, json({ productText: ' ' })]], () => fetchDailySnowReports(true)));
});

test('a Swiss resort says that its rating is unknown when the bulletin answers without zones', async () => {
  const zone = {
    id: 1, geometry: { type: 'Polygon', coordinates: [[[-106, 39], [-105, 39], [-105, 40], [-106, 39]]] },
    properties: { name: 'Far', center: 'Far', center_id: 'CAIC', state: 'CO', danger: 'low', danger_level: 1, color: '#0f0' },
  };
  const brief = await withFetch(
    [[/avalanche\.org/, json({ features: [zone] })], [/slf\.ch/, json({ features: [] })], [/./, down]],
    () => fetchAvalancheForecasterBrief(resort('zermatt'))
  );
  assert.equal(brief?.danger, 'unavailable');
  assert.match(brief!.bottomLine!, /No rating could be loaded from SLF/);
});

test('an expired bulletin is not quoted without its date, and a region left out of a bulletin is unknown', async (t) => {
  const DAY = 86_400_000;
  // Later than the other tests here, so that the avalanche report is loaded again.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * DAY });
  const around = (lat: number, lon: number) => ({
    type: 'Polygon',
    coordinates: [[[lon - 1, lat - 1], [lon + 1, lat - 1], [lon + 1, lat + 1], [lon - 1, lat + 1], [lon - 1, lat - 1]]],
  });
  const undated = {
    id: 7, geometry: around(alta.lat, alta.lon),
    properties: { name: 'Zone', center: 'Center', center_id: 'UAC', state: 'UT', danger: 'no rating', danger_level: -1, color: '#888' },
  };
  const elsewhere = { geometry: around(46.8, 9.8), properties: { regions: [{ regionID: 'CH-2113', name: 'Davos' }] } };
  const brief = (id: string, expiresInDays: number) =>
    withFetch(
      [
        [/public\/product\?type=forecast/, json({
          bottom_line: '<p>If you see blowing snow today, stay off steep slopes.</p>',
          expires_time: new Date(Date.now() + expiresInDays * DAY).toISOString(),
        })],
        [/avalanche\.org.*map-layer/, json({ features: [undated] })],
        [/slf\.ch/, json({ features: [elsewhere] })],
        [/./, down],
      ],
      () => fetchAvalancheForecasterBrief(resort(id))
    );
  assert.doesNotMatch((await brief('alta', -5))!.bottomLine ?? '', /blowing snow today/);
  cache.clear();
  assert.match((await brief('alta', 1))!.bottomLine!, /blowing snow today/);
  const zermatt = (await brief('zermatt', 1))!;
  assert.equal(zermatt.danger, 'unavailable');
  assert.match(zermatt.bottomLine!, /SLF.* has no rating for this region/);
});

test('the last discussion of an office that fails is kept for a day', async (t) => {
  const HOUR = 3_600_000;
  const start = Date.UTC(2027, 4, 1);
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const offices = async (failing: RegExp) => {
    const issuanceTime = new Date().toISOString();
    const list = json({ '@graph': [{ id: 'x', issuingOffice: 'K', issuanceTime }] });
    const product = json({ productText: '.SHORT TERM...Snow develops after 12Z Friday with 6 inches above the passes.\n', issuanceTime });
    const { data } = await withFetch([[failing, down], [/types\/AFD/, list], [/products\/x/, product], [/./, down]], () => fetchDailySnowReports(true));
    return data.map((r) => r.officeId);
  };
  assert.ok((await offices(/no such/)).includes('SLC'));
  t.mock.timers.setTime(start + 20 * HOUR);
  assert.ok((await offices(/locations\/SLC/)).includes('SLC'));
  t.mock.timers.setTime(start + 30 * HOUR);
  const later = await offices(/locations\/SLC/);
  assert.ok(!later.includes('SLC') && later.includes('BTV'));

  // With every office down, the last discussions stay for two days, but the briefing does not quote them that long.
  const stowe = async (hoursLater: number) => {
    t.mock.timers.setTime(start + hoursLater * HOUR);
    const { apexSynthesis, nwsDiscussion } = await hub('stowe');
    return [apexSynthesis.bullets.some((b) => /meteorologist note/.test(b)), nwsDiscussion !== null];
  };
  assert.deepEqual(await stowe(50), [true, true]);
  assert.deepEqual(await stowe(60), [false, true]);
});
