import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeLiftWindHolds } from '../server/services/mountainOps.ts';
import { fetchDailySnowReports, parseAfdText } from '../server/services/nws.ts';
import { buildApexForecast, getModelsForProfile } from '../server/services/snowEngine.ts';
import { hours, json, resort, withFetch } from './helpers.ts';

test('the wind card says when gusts start and end, never that they ease before they start', () => {
  const snowbird = resort('snowbird');
  const window = (gusty: (hour: number) => boolean) => {
    const hourly = hours(30).map((h, i) => ({ ...h, windGustMph: gusty(i) ? 50 : 12, windGustLikelyMph: gusty(i) ? 50 : 12 }));
    return computeLiftWindHolds({ resort: snowbird, hourly, nowIndex: 0 })[0].clearingWindow;
  };
  assert.equal(window(() => false), 'Winds favorable all day');
  assert.equal(window((h) => h >= 8 && h <= 16), 'Gusts pick up around 8 AM and ease around 5 PM');
  assert.equal(window((h) => h <= 5), 'Gusts ease around 6 AM');
  // A lull does not count as the end.
  assert.equal(window((h) => h <= 3 || (h >= 10 && h <= 12)), 'Gusts ease around 1 PM');
  // After the next 12 hours, but still within the day that the card covers.
  assert.equal(window((h) => h >= 18), 'Gusts pick up around 6 PM');
  assert.equal(window(() => true), 'Elevated ridge gusts persist through next 24h');
});

test('a forecast discussion is not cut at a capital Z', async () => {
  const productText = [
    '.SHORT TERM...Snow develops after 12Z Friday with 6 to 10 inches above the passes.',
    'A second wave brings more snow and strong wind on Saturday night.',
    '',
    '.WATCHES/WARNINGS/ADVISORIES...',
    'VT...Flood Watch through late Friday night for VTZ001.',
    'NY...Winter Weather Advisory from 6 AM Friday.',
    '',
  ].join('\n');
  const { data } = await withFetch(
    [
      [/products\/types\/AFD/, json({ '@graph': [{ id: 'x', issuingOffice: 'KBTV', issuanceTime: '2026-12-24T18:00:00Z' }] })],
      [/products\/x/, json({ productText, issuanceTime: '2026-12-24T18:00:00Z' })],
    ],
    () => fetchDailySnowReports(true)
  );
  const [shortTerm, warnings] = data[0].sections;
  assert.match(shortTerm.body, /Saturday night\.$/);
  assert.match(warnings.body, /NY\.\.\.Winter Weather Advisory from 6 AM Friday\.$/);
});

test('a lift with a peak above its limit is not rated low because the wind comes later', () => {
  const hourly = hours(30).map((h, i) => ({ ...h, windGustMph: i === 16 ? 60 : 5, windGustLikelyMph: i === 16 ? 60 : 5 }));
  for (const zone of computeLiftWindHolds({ resort: resort('snowbird'), hourly, nowIndex: 0 })) {
    const reached = zone.peakGust24hMph >= zone.holdThresholdMph;
    assert.equal(zone.next24hRisk === 'Likely Hold', reached, `${zone.zoneName} ${zone.next24hRisk} at ${zone.peakGust24hMph}`);
  }
});

test('one windy model raises a lift to elevated, and only the likely gust makes a hold likely', () => {
  const top = (likely: number, strongest: number) => {
    const hourly = hours(30).map((h, i) => ({ ...h, windGustLikelyMph: i === 9 ? likely : 5, windGustMph: i === 9 ? strongest : 5 }));
    return computeLiftWindHolds({ resort: resort('snowbird'), hourly, nowIndex: 0 })[0];
  };
  const calm = top(5, 5);
  const limit = calm.holdThresholdMph / (top(10, 10).peakGust24hMph / 10);
  assert.equal(calm.next24hRisk, 'Low');
  const split = top(limit * 0.6, limit * 1.3);
  assert.equal(split.next24hRisk, 'Elevated');
  assert.ok(split.peakGust24hMph < split.holdThresholdMph && split.strongestGust24hMph > split.holdThresholdMph);
  assert.match(split.clearingWindow, /pick up around 9 AM/);
  assert.equal(top(limit * 1.1, limit * 1.3).next24hRisk, 'Likely Hold');
});

test('the likely gust lies halfway between the strongest model and the weighted mean', () => {
  const time = hours(24).map((h) => h.time);
  const series = (value: number) => time.map(() => value);
  const hourly: Record<string, (number | null)[] | string[]> = { time };
  for (const [model, gust] of [['ncep_nbm_conus', 20], ['ecmwf_ifs025', 20], ['gfs_seamless', 60]] as const) {
    Object.assign(hourly, {
      [`temperature_2m_${model}`]: series(20), [`relative_humidity_2m_${model}`]: series(80), [`precipitation_${model}`]: series(0),
      [`snowfall_${model}`]: series(0), [`wind_speed_10m_${model}`]: series(10), [`wind_gusts_10m_${model}`]: series(gust),
    });
  }
  const [point] = buildApexForecast({ hourly: hourly as Parameters<typeof buildApexForecast>[0]['hourly'], queriedElevationFt: 9000 }).hourlyPoints;
  const weights = new Map(getModelsForProfile('north-america').map((m) => [m.id, m.weight]));
  const [nbm, euro, gfs] = [weights.get('ncep_nbm_conus')!, weights.get('ecmwf_ifs025')!, weights.get('gfs_seamless')!];
  const mean = (20 * nbm + 20 * euro + 60 * gfs) / (nbm + euro + gfs);
  assert.equal(point.windGustMph, 60);
  assert.ok(Math.abs(point.windGustLikelyMph - (60 + mean) / 2) < 0.06, String(point.windGustLikelyMph));
});

test('forecaster sections with mixed case or wrapped headings are kept', () => {
  const text = [
    '.DISCUSSION /Through Thursday/...', 'Mountain snow picks up tonight, with 5 to 10 inches above 9000 feet by Thursday.', '&&', '',
    '.SHORT TERM FORECAST SOUTHWEST ALASKA (Days 1 through 3/ Today', 'through Saturday)...', 'Rain and wind along the Bering Sea coast through Saturday.', '&&', '',
    '.LONG TERM FORECAST (Days 4 through 7)...', 'A colder pattern brings light snow to the mountains next week.', '&&', '',
    '.BOU WATCHES/WARNINGS/ADVISORIES...', 'CO...Winter Weather Advisory until 5 PM Thursday for zones 31 and 33.', '$$',
  ].join('\n');
  const { sections, headline } = parseAfdText(text);
  assert.deepEqual(sections.map((s) => s.title), ['DISCUSSION /Through Thursday/', 'LONG TERM FORECAST (Days 4 through 7)', 'BOU WATCHES/WARNINGS/ADVISORIES']);
  assert.match(headline, /5 to 10 inches above 9000 feet/);
});

test('a heading or time above a paragraph is not quoted with its first sentence', () => {
  const { keyTakeaways } = parseAfdText(`
.KEY MESSAGES...
Issued at 408 PM MST Thu Dec 24 2026

- Windy conditions are expected tonight through Sunday along the
  mountain chain.

&&

.DISCUSSION...
CHRISTMAS WEEKEND AND BEYOND:

A weak wave brings light snow to the northern mountains on Saturday.

&&
`);
  assert.deepEqual(keyTakeaways, [
    'A weak wave brings light snow to the northern mountains on Saturday.',
    '• Windy conditions are expected tonight through Sunday along the mountain chain.',
  ]);
});
