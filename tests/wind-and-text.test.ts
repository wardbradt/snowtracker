import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeLiftWindHolds } from '../server/services/mountainOps.ts';
import { fetchDailySnowReports, parseAfdText } from '../server/services/nws.ts';
import { hours, json, resort, withFetch } from './helpers.ts';

test('the wind card says when gusts start and end, never that they ease before they start', () => {
  const snowbird = resort('snowbird');
  const window = (gusty: (hour: number) => boolean) => {
    const hourly = hours(30).map((h, i) => ({ ...h, windGustMph: gusty(i) ? 50 : 12 }));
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
  const hourly = hours(30).map((h, i) => ({ ...h, windGustMph: i === 16 ? 60 : 5 }));
  for (const zone of computeLiftWindHolds({ resort: resort('snowbird'), hourly, nowIndex: 0 })) {
    const reached = zone.peakGust24hMph >= zone.holdThresholdMph;
    assert.equal(zone.next24hRisk === 'Likely Hold', reached, `${zone.zoneName} ${zone.next24hRisk} at ${zone.peakGust24hMph}`);
  }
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
