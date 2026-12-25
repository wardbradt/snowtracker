import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { cache } from '../server/services/cache.ts';
import {
  buildLittleCottonwoodRoadStatus,
  fetchRoadAccessForResort,
} from '../server/services/roads.ts';
import { pacificToEpoch, type CaltransCcEntry } from '../shared/roadStatus.ts';
import { currentRoadStatus, readMissingRoadStatus } from '../src/utils/roads.ts';
import type { ResortDetailResponse } from '../shared/types.ts';
import { hours, json, resort, withFetch } from './helpers.ts';

function stamp(ageMinutes = 0) {
  const d = new Date(Date.now() - ageMinutes * 60000);
  return {
    recordDate: d.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }),
    recordTime: d.toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' }),
  };
}

function entry(route: string, locationName: string, status?: string, extra: { inService?: string; age?: number } = {}): CaltransCcEntry {
  return {
    cc: {
      inService: extra.inService ?? 'true',
      recordTimestamp: stamp(extra.age),
      location: { route, locationName },
      statusData: status === undefined ? {} : { status, statusDescription: status + ' text' },
    },
  };
}

const d3Clear = [
  entry('I-80', 'Kingvale', 'R-0'),
  entry('I-80', 'DLI (Donner Lake Interchange)', 'R-0'),
  entry('I-80', 'Truckee', 'R-0'),
  entry('SR-89', 'Olympic Valley', 'R-0'),
  entry('SR-89', 'Tahoe City', 'R-0'),
  entry('SR-89', 'Luther Pass', 'R-0'),
  entry('US-50', 'Strawberry', 'R-0'),
  entry('US-50', 'Twin Bridges', 'R-0'),
  entry('US-50', 'Meyers', 'R-0'),
];

const road = (id: string, hourly = hours(24)) =>
  fetchRoadAccessForResort({ resort: resort(id), hourly, nowIndex: 0, alerts: [], avyBrief: null });

beforeEach(() => cache.clear());

test('a failed chain control feed is unknown, never clear', async () => {
  for (const res of [json({}, 500), json({}), json({ data: [] })]) {
    cache.clear();
    const status = await withFetch([[/ccStatusD03/, res]], () => road('palisades-tahoe'));
    assert.equal(status?.severity, 'unknown');
    assert.equal(status?.overallStatus, 'Status unknown');
    assert.match(status!.summary, /unavailable/);
    assert.equal(status?.observedAt, null);
    assert.ok(status!.checkpoints.every((c) => c.severity === 'unknown'));
  }
});

test('missing, out-of-service and stale readings are unknown instead of R-0', async () => {
  const data = d3Clear.map((e) => structuredClone(e));
  data[0] = entry('I-80', 'Kingvale');
  data[1] = entry('I-80', 'DLI (Donner Lake Interchange)', 'R-0', { inService: 'false' });
  data[2] = entry('I-80', 'Truckee', 'R-0', { age: 180 });
  const status = await withFetch([[/ccStatusD03/, json({ data })]], () => road('palisades-tahoe'));
  assert.deepEqual(
    status!.checkpoints.map((c) => c.severity),
    ['unknown', 'unknown', 'unknown', 'clear', 'clear']
  );
  assert.equal(status?.severity, 'unknown');
});

test('the most restrictive sensor at a location wins', async () => {
  const data = [...d3Clear, entry('I-80', 'Kingvale', 'R-2')];
  const status = await withFetch([[/ccStatusD03/, json({ data })]], () => road('palisades-tahoe'));
  assert.equal(status?.checkpoints[0].status, 'R-2');
  assert.equal(status?.overallStatus, 'Restricted or closed');
});

test('each Sierra resort shows its own roads', async () => {
  const d9 = [
    entry('SR-203', 'Mammoth Mtn. Main Lodge / Minaret Substation', 'R-0'),
    entry('SR-203', 'Old Mammoth Rd.', 'R-0'),
    entry('US-395', 'Jct. 203 / Mammoth Off-Ramp _ _', 'R-0'),
    entry('US-395', 'Crestview MTCE Stn. / 8 Mi. N of Jct. 203 _', 'R-1'),
    entry('US-395', 'Toms Place / 25 Mi. N of Bishop _', 'R-0'),
  ];
  const d10 = [
    entry('SR-88', 'SILVER LAKE', 'R-0'),
    entry('SR-88', 'KIRKWOOD - CARSON SPUR', 'ROAD CLOSED'),
    entry('SR-88', 'KIRKWOOD (ALP)', 'R-0'),
    entry('SR-88', 'RED LAKE CREEK - CARSON PASS', 'R-0'),
  ];
  await withFetch(
    [
      [/ccStatusD03/, json({ data: d3Clear })],
      [/ccStatusD09/, json({ data: d9 })],
      [/ccStatusD10/, json({ data: d10 })],
    ],
    async () => {
      const mammoth = await road('mammoth');
      assert.equal(mammoth?.overallStatus, 'Chain controls active');
      assert.match(mammoth!.summary, /Crestview/);
      const kirkwood = await road('kirkwood');
      assert.equal(kirkwood?.severity, 'restricted');
      assert.equal(kirkwood?.checkpoints.find((c) => /Kirkwood/.test(c.location))?.status, 'R-0');
      const heavenly = await road('heavenly');
      assert.equal(heavenly?.overallStatus, 'No chain controls');
      assert.match(heavenly!.coverageNote!, /Kingsbury/);
      for (const status of [mammoth, kirkwood, heavenly]) {
        assert.doesNotMatch(JSON.stringify(status), /I-80|Donner/);
      }
      assert.equal(await road('vail'), null);
    }
  );
});

test('forecast snow warns without claiming controls are active', async () => {
  const status = await withFetch([[/ccStatusD03/, json({ data: d3Clear })]], () =>
    road('palisades-tahoe', hours(24, { snowIn: 1 }))
  );
  assert.equal(status?.overallStatus, 'Chain controls possible');
  assert.match(status!.summary, /No chain controls are reported now/);
});

test('Little Cottonwood is labeled an estimate and a missing avalanche rating is unknown', () => {
  const base = { hourly: hours(24), nowIndex: 0, alerts: [] };
  const brief = { centerName: '', zoneName: '', author: null, danger: 'low', dangerLevel: 1, color: '', bottomLine: null, weatherDiscussion: null, publishedAt: null,
    weatherIssuedAt: null,
    expiresAt: null,
    outsideZoneKm: null, link: '' };
  const missing = buildLittleCottonwoodRoadStatus({ ...base, avyBrief: null });
  const unrated = buildLittleCottonwoodRoadStatus({ ...base, avyBrief: { ...brief, dangerLevel: -1 } });
  for (const status of [missing, unrated]) {
    assert.equal(status.severity, 'unknown');
    assert.equal(status.checkpoints[0].severity, 'unknown');
  }
  const low = buildLittleCottonwoodRoadStatus({ ...base, avyBrief: brief });
  assert.equal(low.severity, 'clear');
  assert.equal(low.isLive, false);
  assert.match(low.summary, /not live road status/);
  assert.equal(buildLittleCottonwoodRoadStatus({ ...base, hourly: [], avyBrief: brief }).severity, 'unknown');
});

test('a saved page does not show old road status as current', async () => {
  const caltrans = (await withFetch([[/ccStatusD03/, json({ data: d3Clear })]], () => road('palisades-tahoe')))!;
  const readAt = Date.parse(caltrans.observedAt!);
  assert.equal(currentRoadStatus(caltrans, readAt + 59 * 60_000, null), caltrans);
  const old = currentRoadStatus(caltrans, readAt + 61 * 60_000, null);
  assert.deepEqual([old.overallStatus, old.severity, old.forecast], ['Status unknown', 'unknown', null]);
  assert.ok(old.checkpoints.every((c) => c.status === 'Unknown' && c.severity === 'unknown'));
  assert.equal(old.checkpoints[0].description, 'It was R-0 then.');

  // One sensor with an old reading does not hide the chain controls that the others report.
  const mixed = d3Clear.map((e) => structuredClone(e));
  mixed[0] = entry('I-80', 'Kingvale', 'R-2');
  mixed[2] = entry('I-80', 'Truckee', 'R-0', { age: 180 });
  cache.clear();
  const active = (await withFetch([[/ccStatusD03/, json({ data: mixed })]], () => road('palisades-tahoe')))!;
  assert.equal(currentRoadStatus(active, Date.now(), null).overallStatus, 'Restricted or closed');

  // An estimate has no reading time, so the age of the saved page counts.
  const estimate = buildLittleCottonwoodRoadStatus({ hourly: hours(24), nowIndex: 0, alerts: [], avyBrief: null });
  const saved = new Date(readAt).toISOString();
  assert.equal(currentRoadStatus(estimate, readAt + 600 * 60_000, null), estimate);
  assert.equal(currentRoadStatus(estimate, readAt + 61 * 60_000, saved).overallStatus, 'Risk unknown');
});

test('when the server cannot reach Caltrans, the page is not held up and the browser reads the feed', async () => {
  const never = () => new Promise<Response>(() => {});
  const start = Date.now();
  await withFetch([[/ccStatusD03/, never]], async (calls) => {
    const blocked = (await road('palisades-tahoe', hours(24, { snowIn: 1 })))!;
    assert.ok(Date.now() - start < 3000, 'the page waited too long');
    assert.equal(blocked.overallStatus, 'Status unknown');
    assert.equal(calls.length, 1);

    const page = { resort: resort('palisades-tahoe'), generatedAt: new Date().toISOString(), roadAccess: blocked } as ResortDetailResponse;
    const read = (feed: () => Response, p = page) =>
      withFetch([[/ccStatusD03/, feed]], (made) =>
        readMissingRoadStatus(p, new AbortController().signal).then((status) => ({ status, made: made.length }))
      );
    const { status } = await read(json({ data: [...d3Clear, entry('I-80', 'Kingvale', 'R-2')] }));
    assert.equal(status?.overallStatus, 'Restricted or closed');
    assert.ok(status!.observedAt);
    assert.deepEqual(status!.forecast, blocked.forecast);

    // No reading in the browser either: the card stays unknown.
    assert.equal((await read(json({}, 503))).status, null);
    assert.equal((await read(json({ data: [entry('I-80', 'Kingvale', 'R-0', { age: 180 })] }))).status, null);
    // A page that has a reading does not load the feed again, and an old page does not lend its forecast.
    assert.equal((await read(json({}, 503), { ...page, roadAccess: status })).made, 0);
    const hourOld = { ...page, generatedAt: new Date(Date.now() - 61 * 60_000).toISOString() };
    assert.equal((await read(json({ data: d3Clear }), hourOld)).status?.overallStatus, 'No chain controls');
  });
});

test('Pacific timestamps resolve in winter and summer', () => {
  assert.equal(pacificToEpoch('2026-12-24', '13:41:03'), Date.UTC(2026, 11, 24, 21, 41, 3));
  assert.equal(pacificToEpoch('2026-07-01', '08:00:00'), Date.UTC(2026, 6, 1, 15));
  assert.equal(pacificToEpoch('', ''), null);
});
