import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { AvalancheReport } from '../shared/types.ts';
import { cache } from '../server/services/cache.ts';
import { findAvalancheZone, loadAvalancheReport } from '../server/services/avalanche.ts';
import { fetchAvalancheForecasterBrief } from '../server/services/forecasters.ts';
import { distanceToAreaKm } from '../server/services/geo.ts';
import { currentRating } from '../src/utils/avalanche.ts';
import { json, resort, withFetch } from './helpers.ts';

const HOUR = 60 * 60 * 1000;
const iso = (offsetHours: number) => new Date(Date.now() + offsetHours * HOUR).toISOString();
const square = (lat: number, lon: number, half = 0.2) => ({
  type: 'Polygon',
  coordinates: [[[lon - half, lat - half], [lon + half, lat - half], [lon + half, lat + half], [lon - half, lat + half], [lon - half, lat - half]]],
});

const vail = resort('vail');
const whistler = resort('whistler');
const cannon = resort('cannon-mountain');

const usFeature = (id: number, centerId: string, lat: number, lon: number, patch = {}) => ({
  id,
  geometry: square(lat, lon),
  properties: {
    name: `${centerId} zone ${id}`, center: centerId, center_id: centerId, state: 'CO', danger: 'moderate',
    danger_level: 2, color: '#f4e500', travel_advice: 'Advice', link: 'https://x.test', center_link: 'https://x.test',
    start_date: '2026-12-24T13:55:00', end_date: '2026-12-25T07:00:00', off_season: false, warning: { product: null },
    ...patch,
  },
});
const rating = (value: string, display = value) => ({ alp: { rating: { value, display } } });
const canadaProduct = (id: string, days: { date: { value: string }; ratings: object }[]) => ({
  id, area: { id }, url: 'https://avalanche.ca/x',
  report: { title: id, dateIssued: iso(-60), validUntil: iso(12), timezone: 'America/Vancouver', dangerRatings: days },
});

const feeds = (overrides: Record<string, () => Response> = {}): [RegExp, () => Response][] => [
  [/avalanche\.org/, overrides.us ?? json({ features: [usFeature(9001, 'CAIC', vail.lat, vail.lon, { danger: 'high', danger_level: 4 })] })],
  [/avalanche\.ca\/.*products/, overrides.canada ?? json([canadaProduct('whistler-area', [{ date: { value: iso(-1) }, ratings: rating('considerable') }])])],
  [/avalanche\.ca\/.*areas/, overrides.shapes ?? json({ features: [{ id: 'whistler-area', geometry: square(whistler.lat, whistler.lon) }] })],
  [/slf\.ch/, overrides.slf ?? json({ features: [{ properties: { regions: [{ regionID: 'CH-4222', name: 'Zermatt' }] }, geometry: null }] })],
  [/avalanche\.report/, overrides.euregio ?? json({ bulletins: [] })],
  [/gitlab\.com/, json({ features: [] })],
];
const load = (overrides = {}, previous: AvalancheReport | null = null) =>
  withFetch(feeds(overrides), () => loadAvalancheReport(previous));

beforeEach(() => cache.clear());

test('a failed feed is reported instead of dropped', async () => {
  const report = await load({ canada: json({}, 503) });
  assert.equal(report.feeds.find((f) => f.id === 'canada')?.state, 'failed');
  assert.equal(report.feeds.find((f) => f.id === 'us')?.state, 'ok');
  assert.equal(report.zones.some((z) => z.feed === 'canada'), false);
});

test('a failed feed keeps its last zones with their real age, but not for more than two days', async () => {
  const first = await load();
  const canada = first.feeds.find((f) => f.id === 'canada')!;
  canada.updatedAt = iso(-5);
  const second = await load({ canada: json({}, 503) }, first);
  assert.deepEqual(second.feeds.find((f) => f.id === 'canada'), { ...canada, state: 'stale' });
  assert.equal(second.zones.filter((z) => z.feed === 'canada').length, 1);

  canada.updatedAt = iso(-49);
  const third = await load({ canada: json({}, 503) }, first);
  assert.equal(third.feeds.find((f) => f.id === 'canada')?.state, 'failed');
  assert.equal(third.zones.some((z) => z.feed === 'canada'), false);
});

test('when every feed fails the load fails', async () => {
  const down = json({}, 503);
  await assert.rejects(load({ us: down, canada: down, slf: down, euregio: down }));
});

test('unrated zones keep the wording of their feed and are not called off-season', async () => {
  const report = await load({
    canada: json([canadaProduct('north', [{ date: { value: iso(-1) }, ratings: rating('earlyseason', 'Early Season') }])]),
  });
  const north = report.zones.find((z) => z.name === 'north')!;
  assert.deepEqual([north.danger, north.dangerLevel, north.offSeason], ['early season', -1, false]);
  assert.equal(report.zones.find((z) => z.id === 'CH-4222')?.offSeason, false);
});

test('a high rating alone is not an issued warning', async () => {
  const report = await load();
  assert.equal(report.zones.find((z) => z.id === '9001')?.warning, null);
  const warned = await load({ us: json({ features: [usFeature(1, 'UAC', 40, -111, { warning: { product: 'watch' } })] }) });
  assert.equal(warned.zones.find((z) => z.id === '1')?.warning, 'watch');
});

test("Canada's rating is today's, not the first day of an old bulletin", async () => {
  const report = await load({
    canada: json([
      canadaProduct('waterton', [
        { date: { value: iso(-48) }, ratings: rating('low') },
        { date: { value: iso(-24) }, ratings: rating('moderate') },
        { date: { value: iso(0) }, ratings: rating('high') },
        { date: { value: iso(24) }, ratings: rating('low') },
      ]),
    ]),
  });
  assert.equal(report.zones.find((z) => z.name === 'waterton')?.danger, 'high');
});

test('US times are read as UTC and an expired bulletin loses its rating', async () => {
  const zone = (await load()).zones.find((z) => z.id === '9001')!;
  assert.equal(zone.endDate, '2026-12-25T07:00:00Z');
  const expiry = Date.parse('2026-12-25T07:00:00Z');
  assert.equal(currentRating(zone, zone.endDate, expiry - 1000).level, 4);
  assert.deepEqual(
    [currentRating(zone, zone.endDate, expiry + 1000).level, currentRating(zone, zone.endDate, expiry + 1000).label],
    [-1, 'Expired']
  );
});

test('a resort gets the zone it stands in, whatever its id is today', async () => {
  const { zones } = await load({
    us: json({ features: [usFeature(2755, 'CAIC', vail.lat + 2, vail.lon), usFeature(4321, 'CAIC', vail.lat, vail.lon)] }),
  });
  assert.equal(findAvalancheZone(vail, zones)?.zone.id, '4321');
  assert.equal(findAvalancheZone(vail, zones)?.distanceKm, 0);
  assert.equal(findAvalancheZone(whistler, zones)?.zone.feed, 'canada');
});

test('zones that all carry the same name are told apart by the resorts in or near them', async () => {
  const caic = (id: number, lat: number, lon: number) => usFeature(id, 'CAIC', lat, lon, { name: 'CAIC zone' });
  const { zones } = await load({
    us: json({ features: [caic(1, vail.lat, vail.lon), caic(2, vail.lat - 2.5, vail.lon - 1.5), usFeature(3, 'UAC', 40.6, -111.6)] }),
  });
  const names = zones.filter((z) => z.feed === 'us').map((z) => z.name);
  assert.match(names[0], /^CAIC zone: .*Vail/);
  assert.match(names[1], /^CAIC zone: \d+ mi from Telluride$/);
  assert.equal(names[2], 'UAC zone 3');
});

test('a resort just outside a zone gets the nearest one with its distance, and far zones are ignored', async () => {
  const { zones } = await load({ us: json({ features: [usFeature(1, 'MWAC', cannon.lat + 0.4, cannon.lon)] }) });
  const km = findAvalancheZone(cannon, zones)?.distanceKm;
  assert.ok(km && km > 21 && km < 23.5, `distance was ${km}`);
  assert.equal(findAvalancheZone(resort('stowe'), zones), null);
});

test('the avalanche area is the one of the lifts, not of the address in the valley', async () => {
  const steamboat = resort('steamboat');
  const { lat, lon } = steamboat.mountainPoint!;
  // Two areas on either side, with the address nearer to the wrong one.
  const { zones } = await load({
    us: json({ features: [usFeature(1, 'CAIC', steamboat.lat, steamboat.lon - 0.23), usFeature(2, 'CAIC', lat, lon + 0.18)] }),
  });
  const found = findAvalancheZone(steamboat, zones)!;
  assert.deepEqual([found.zone.id, found.distanceKm], ['2', 0]);
});

test('a hole in an area is outside it', () => {
  const area = { type: 'Polygon', coordinates: [square(0, 0, 2).coordinates[0], square(0, 0, 1).coordinates[0]] };
  assert.equal(distanceToAreaKm(0, 1.5, area), 0);
  assert.ok(distanceToAreaKm(0, 0, area)! > 100);
  assert.equal(distanceToAreaKm(0, 0, null), null);
});

test('zones keep their last shape when only the shapes fail', async () => {
  const first = await load();
  cache.clear();
  const second = await load({ shapes: json({}, 404) }, first);
  assert.equal(findAvalancheZone(whistler, second.zones)?.zone.dangerLevel, 3);
});

test('a resort whose zone cannot be found for lack of shapes says that its rating is unknown', async () => {
  const brief = await withFetch(feeds({ shapes: json({}, 404) }), () => fetchAvalancheForecasterBrief(whistler));
  assert.equal(brief?.danger, 'unavailable');
  assert.match(brief!.bottomLine!, /zone map of Avalanche Canada could not be loaded/);
});

test('a feed that answers without any zone counts as failed, so a rating cannot vanish without a word', async () => {
  const empty = { slf: json({ features: [] }), euregio: json({ bulletins: [] }) };
  const report = await load(empty);
  assert.deepEqual(report.feeds.map((f) => `${f.id} ${f.state}`), ['us ok', 'canada ok', 'slf failed', 'euregio failed']);
});
