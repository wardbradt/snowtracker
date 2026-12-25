import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { ResortLeaderboardItem } from '../shared/types.ts';
import { RESORTS } from '../shared/resorts.ts';
import { cache } from '../server/services/cache.ts';
import { fetchNwsAlertsForPoint, fetchResortAlerts, matchAlerts } from '../server/services/nwsAlerts.ts';
import { buildLittleCottonwoodRoadStatus } from '../server/services/roads.ts';
import { evaluateResortAlert } from '../src/components/PowderAlertModal.tsx';
import { hours, json, resort, withFetch } from './helpers.ts';

beforeEach(() => cache.clear());

const vail = resort('vail');
const aspen = resort('aspen-snowmass');
const key = (r: typeof vail) => `${r.lat},${r.lon}`;
const zones = { [key(vail)]: ['COZ010', 'COC037'], [key(aspen)]: ['COZ010', 'COC097'] };

const feature = (event: string, severity: string, ugc: string[], geometry: unknown = null) => ({
  id: event + ugc.join(),
  geometry,
  properties: { event, severity, urgency: 'Expected', geocode: { UGC: ugc }, areaDesc: 'Lincoln County CO', senderName: 'NWS Denver CO' },
});
const box = (lat: number, lon: number) => ({
  type: 'Polygon',
  coordinates: [[[lon - 0.1, lat - 0.1], [lon + 0.1, lat - 0.1], [lon + 0.1, lat + 0.1], [lon - 0.1, lat + 0.1], [lon - 0.1, lat - 0.1]]],
});

test('an alert elsewhere in the state is not shown at the resort', () => {
  const found = matchAlerts([feature('High Wind Warning', 'Severe', ['COZ046'])], zones, [vail]);
  assert.deepEqual(found.get('vail'), []);
});

test('the most serious alert comes first, a warning before a watch, and snow before wind', () => {
  const found = matchAlerts(
    [
      feature('Wind Advisory', 'Moderate', ['COZ010']),
      feature('High Wind Warning', 'Severe', ['COZ010']),
      feature('Winter Storm Warning', 'Severe', ['COZ010']),
      feature('Flood Watch', 'Severe', ['COZ010']),
      feature('Flash Flood Warning', 'Severe', ['COZ010']),
      feature('Air Quality Alert', 'Unknown', ['COZ010']),
    ],
    zones,
    [vail]
  );
  assert.deepEqual(found.get('vail')!.map((a) => a.event), [
    'Winter Storm Warning',
    'High Wind Warning',
    'Flash Flood Warning',
    'Flood Watch',
    'Wind Advisory',
  ]);
});

test('an avalanche warning comes first, although the NWS gives it no severity', () => {
  const order = (...events: [string, string][]) =>
    matchAlerts(events.map(([event, severity]) => feature(event, severity, ['COZ010'])), zones, [vail]).get('vail')!.map((a) => a.event);
  assert.deepEqual(
    order(['Wind Advisory', 'Moderate'], ['Winter Storm Warning', 'Severe'], ['Avalanche Warning', 'Unknown']),
    ['Avalanche Warning', 'Winter Storm Warning', 'Wind Advisory']
  );
  assert.deepEqual(
    order(['Winter Weather Advisory', 'Minor'], ['Avalanche Watch', 'Unknown'], ['Winter Storm Warning', 'Severe']),
    ['Winter Storm Warning', 'Avalanche Watch', 'Winter Weather Advisory']
  );
});

test('an alert that was replaced is not shown, although the feed still holds it', async () => {
  const current = feature('Winter Weather Advisory', 'Moderate', ['COZ010']);
  const replaced = feature('Winter Storm Watch', 'Severe', ['COZ010']);
  replaced.properties.urgency = 'Past';
  const events = (alerts: { event: string }[]) => alerts.map((a) => a.event);
  assert.deepEqual(events(matchAlerts([replaced, current], zones, [vail]).get('vail')!), ['Winter Weather Advisory']);
  const atPoint = await withFetch([[/alerts\/active/, json({ features: [replaced, current] })]], () => fetchNwsAlertsForPoint(40, -106));
  assert.deepEqual(events(atPoint.alerts), ['Winter Weather Advisory']);
});

test('a polygon warning applies inside its polygon, not across the whole county', () => {
  const squall = feature('Snow Squall Warning', 'Severe', ['COC037', 'COC097'], box(vail.lat, vail.lon));
  const found = matchAlerts([squall], zones, [vail, aspen]);
  assert.equal(found.get('vail')!.length, 1);
  assert.equal(found.get('aspen-snowmass')!.length, 0);
});

test('a resort whose zone is unknown is missing, not alert-free', () => {
  assert.equal(matchAlerts([], {}, [vail]).has('vail'), false);
});

test('updated alerts are requested too, and a failed feed leaves every resort unchecked', async () => {
  const points = json({ properties: { forecastZone: 'https://api.weather.gov/zones/forecast/COZ010', county: 'https://api.weather.gov/zones/county/COC037' } });
  const active = json({ features: [feature('Winter Storm Warning', 'Severe', ['COZ010'])] });
  await withFetch([[/\/points\//, points], [/alerts\/active/, active]], async (calls) => {
    const found = await fetchResortAlerts();
    assert.equal(found.size, RESORTS.filter((r) => r.country === 'US').length);
    assert.equal(found.get('vail')![0].event, 'Winter Storm Warning');
    assert.ok(!calls.some((url) => url.includes('message_type')));
  });
  cache.clear();
  await withFetch([[/\/points\//, points], [/alerts\/active/, json({}, 503)]], async () => {
    assert.equal((await fetchResortAlerts()).size, 0);
  });
});

test('a point lookup tells no alerts, a failure and a place outside the US apart', async () => {
  const at = async (route: () => Response) => {
    cache.clear();
    return (await withFetch([[/alerts\/active/, route]], () => fetchNwsAlertsForPoint(40, -106))).status;
  };
  assert.equal(await at(json({ features: [] })), 'ok');
  assert.equal(await at(json({}, 500)), 'failed');
  assert.equal(await at(json({ detail: 'Parameter "point" is invalid: out of bounds' }, 400)), 'not-covered');
});

test('Little Cottonwood is not called low risk when alerts could not be checked', () => {
  const brief = { danger: 'low', dangerLevel: 1, expiresAt: null, bottomLine: null } as never;
  const status = (alerts: [] | null) =>
    buildLittleCottonwoodRoadStatus({ hourly: hours(24), nowIndex: 0, alerts, avyBrief: brief });
  assert.equal(status([]).overallStatus, 'Low forecast risk');
  assert.equal(status(null).overallStatus, 'Risk unknown');
});

test('powder alerts fire on snow warnings, not on wind or advisories', () => {
  const fires = (event: string) =>
    evaluateResortAlert(
      { resort: { id: 'x' }, timeline: {}, snow48hIn: 0, snow5dIn: 0, topAlertEvent: event } as ResortLeaderboardItem,
      { min48hInches: 6, min5dInches: 12 } as never
    ).triggered;
  assert.equal(fires('Winter Storm Warning'), true);
  assert.equal(fires('Lake Effect Snow Warning'), true);
  assert.equal(fires('High Wind Warning'), false);
  assert.equal(fires('Wind Advisory'), false);
});

test('a resort whose address lies in the valley gets the alerts of its mountain', () => {
  // The base of Jackson Hole is in zone WYZ013, the lifts are in WYZ012 with Grand Targhee.
  const jackson = resort('jackson-hole');
  const valley = { [key(jackson)]: ['WYZ013'], '43.5966,-110.8705': ['WYZ012'] };
  const events = (alert: ReturnType<typeof feature>) => matchAlerts([alert], valley, [jackson]).get(jackson.id)!.map((a) => a.event);
  assert.deepEqual(events(feature('Winter Storm Warning', 'Severe', ['WYZ012'])), ['Winter Storm Warning']);
  assert.deepEqual(events(feature('Dense Fog and Cold Advisory', 'Minor', ['WYZ013'])), []);
  const tram = { type: 'Polygon', coordinates: [[[-110.9, 43.59], [-110.85, 43.59], [-110.85, 43.61], [-110.9, 43.61], [-110.9, 43.59]]] };
  assert.deepEqual(events(feature('Snow Squall Warning', 'Severe', ['WYC039'], tram)), ['Snow Squall Warning']);
});
