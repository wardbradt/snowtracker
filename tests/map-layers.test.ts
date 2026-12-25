import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RESORTS } from '../shared/resorts.ts';
import type { Resort, ResortLeaderboardItem } from '../shared/types.ts';
import { cache } from '../server/services/cache.ts';
import { fetchRadarFrames } from '../server/services/openMeteo.ts';
import { LayerDate } from '../src/components/MapKeys.tsx';
import { inDrawingOrder, MAP_REGIONS } from '../src/utils/mapPins.ts';
import { fetchNoaa, readLayerTime } from '../src/utils/noaaLayers.ts';
import { classifyRainViewerPixel, sampleAlpineRamp } from '../src/utils/radarColors.ts';
import { json, withFetch } from './helpers.ts';

// From https://www.rainviewer.com/files/rainviewer_api_colors_table.csv, "Universal Blue", 10 to 55 dBZ.
const RAIN = ['cec087', '88ddee', '00a3e0', '0077aa', '005588', 'ffee00', 'ffaa00', 'ff4400', 'c10000', 'ffaaff'];
const strength = (hex: string) =>
  classifyRainViewerPixel(...([0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]));

test('a stronger radar echo gets a stronger color', () => {
  const found = RAIN.map(strength);
  assert.deepEqual(found, [...found].sort((a, b) => a - b));
  assert.ok(found[0] < 0.2 && found.at(-1)! > 0.95, found.join());
  const opacity = found.map((t) => sampleAlpineRamp(t)[3]);
  assert.deepEqual(opacity, [...opacity].sort((a, b) => a - b));
});

test('radar pictures are asked for in the colors that the map knows, also for snow', async () => {
  cache.clear();
  const answer = { host: 'https://radar.test', radar: { past: [{ time: 1, path: '/v2/radar/1' }] } };
  const [frame] = await withFetch([[/rainviewer/, json(answer)]], fetchRadarFrames);
  // The last number turns on separate colors for snow, in which 40 dBZ would look like light rain.
  assert.match(frame.tileUrl, /\/2\/1_0\.png$/);
  assert.ok(strength('2f6fff') < strength('0077aa'));
});

test('a NOAA layer says for which date and time it is', () => {
  const day1 = { features: [{ attributes: { start_time: '2026-12-25 12:00:00', end_time: '2026-12-26 12:00:00' } }] };
  assert.deepEqual(readLayerTime(day1, 'America/Denver'), {
    text: 'Fri, Dec 25, 5 AM – Sat, Dec 26, 5 AM',
    until: Date.parse('2026-12-26T12:00:00Z'),
  });
  const until = Date.parse('2026-12-25T00:00:00Z');
  const depth = { features: [{ attributes: { idp_validtime: until } }] };
  assert.deepEqual(readLayerTime(depth, 'America/Denver'), { text: 'Thu, Dec 24, 5 PM', until });
  assert.equal(readLayerTime({ features: [] }), 'nothing');
  assert.equal(readLayerTime({}), null);
  assert.equal(readLayerTime({ features: [{ attributes: {} }] }), null);
});

test('a NOAA layer that is no longer updated says so', () => {
  const show = (old: boolean) => renderToStaticMarkup(createElement(LayerDate, { time: { text: 'Thu, Dec 24, 5 PM', until: 0 }, old }));
  assert.match(show(true), /NOAA has nothing newer/);
  assert.doesNotMatch(show(false), /nothing newer/);
});

test('a NOAA picture is asked for again after an error of the server, and not after a 404', async () => {
  let asked = 0;
  await withFetch([[/noaa/, () => (++asked === 1 ? new Response('', { status: 500 }) : Response.json({}))]], async () => {
    assert.equal((await fetchNoaa('https://noaa.test/a')).status, 200);
  });
  assert.equal(asked, 2);
  asked = 0;
  await withFetch([[/noaa/, () => (asked++, new Response('', { status: 404 }))]], async () => {
    // MapLibre hides an error that has a status of 404.
    await assert.rejects(fetchNoaa('https://noaa.test/a'), (e: Error & { status?: number }) => e.status === undefined);
  });
  assert.equal(asked, 1);
});

test('where pins overlap, the one with the most snow is on top', () => {
  const pins = [11, 6.8, null, 0].map((snow5dIn) => ({ snow5dIn }) as ResortLeaderboardItem);
  assert.deepEqual(inDrawingOrder(pins, 'snow5d').map((p) => p.snow5dIn), [null, 0, 6.8, 11]);
});

test('each region button shows all of its resorts', () => {
  const inside = ({ lat, lon }: Resort, [west, south, east, north]: number[]) => lon > west && lon < east && lat > south && lat < north;
  const outside = RESORTS.filter((r) => !MAP_REGIONS.some(({ bounds }) => inside(r, bounds)));
  assert.deepEqual(outside.map((r) => r.id), ['alyeska']);
});
