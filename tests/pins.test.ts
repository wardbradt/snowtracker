import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeFirstChairBrief } from '../server/services/mountainOps.ts';
import { fetchAvalancheForecasterBrief } from '../server/services/forecasters.ts';
import { fetchResortDetail } from '../server/services/openMeteo.ts';
import { cleanSavedPins } from '../src/utils/savedPins.ts';
import { hours, json, resort, withFetch } from './helpers.ts';

const pin = (lat: number, lon: number, region: 'colorado' | 'europe') => ({
  ...resort('snowbird'), id: `custom-${lat}-${lon}`, isCustom: true, country: '', region, lat, lon,
});

const farZone = {
  id: 1,
  geometry: { type: 'Polygon', coordinates: [[[-106, 39], [-105, 39], [-105, 40], [-106, 40], [-106, 39]]] },
  properties: { name: 'Far', center: 'Far', center_id: 'CAIC', state: 'CO', danger: 'low', danger_level: 1, color: '#0f0' },
};

test('a pin says so when a bulletin that may cover it could not be read', async () => {
  // Avalanche Canada is down. The other feeds answer, but have no zone near either pin.
  await withFetch(
    [
      [/avalanche\.org/, json({ features: [farZone] })],
      [/avalanche\.ca/, json({}, 503)],
      [/slf\.ch/, json({ features: [{ properties: { regions: [{ regionID: 'CH-4222', name: 'Zermatt' }] }, geometry: farZone.geometry }] })],
      [/gitlab\.com/, json({ features: [{ properties: { id: 'AT-07-10' }, geometry: farZone.geometry }] })],
      [/avalanche\.report/, json({ bulletins: [{ regions: [{ regionID: 'AT-07-10', name: 'Tyrol' }] }] })],
    ],
    async () => {
      const canada = await fetchAvalancheForecasterBrief(pin(50.1, -122.9, 'colorado'));
      assert.equal(canada?.danger, 'unavailable');
      assert.equal(canada?.centerName, 'Avalanche Canada');
      assert.equal(await fetchAvalancheForecasterBrief(pin(45.9, 6.9, 'europe')), null);
    }
  );
});

test('the morning briefing carries the snow level of that morning', () => {
  const hourly = hours(30, { snowLevelFt: 7000 });
  hourly[21].snowLevelFt = 4000;
  // Hour 12 is now, so the next 9 AM is 21 hours later.
  hourly.forEach((h, i) => (h.time = `2026-01-1${i < 12 ? 0 : 1}T${String((i + 12) % 24).padStart(2, '0')}:00`));
  const brief = computeFirstChairBrief({ hourly, nowIndex: 0, resort: resort('snowbird'), snotel: null });
  assert.equal(brief?.firstChairSnowLevelFt, 4000);
});

test('the morning briefing of a pin does not speak of lifts, groomed runs or trees', () => {
  const brief = (place: ReturnType<typeof resort>, patch: object) =>
    computeFirstChairBrief({ hourly: hours(48, patch), nowIndex: 12, resort: place, snotel: null })!;
  const cases = [{}, { snowIn: 0.1 }, { snowIn: 0.2 }, { snowIn: 0.6 }, { windGustMph: 60, snowIn: 0.5 }, { windGustMph: 60 },
    { rainIn: 0.1, precipIn: 0.1, tempF: 40 }, { rainIn: 0.1, precipIn: 0.1, snowLevelFt: 14_000 }];
  for (const patch of cases) {
    const { verdict, summary } = brief(pin(47.09, 11.03, 'europe'), patch);
    assert.doesNotMatch(`${verdict} ${summary}`, /lift|chair|groomer|tree|mid-mountain|summit/i, JSON.stringify(patch));
  }
  assert.equal(brief(pin(47, 11, 'europe'), {}).verdict, 'No New Snow');
  const windy = brief(resort('taos'), { windGustMph: 46 });
  assert.equal(windy.verdict, 'Wind Watch');
  assert.match(windy.summary, /^Gusty morning \(46 mph gusts\) with no new snow overnight — expect upper lift delays/);
  assert.equal(brief(resort('taos'), { windGustMph: 60, snowIn: 0.5 }).verdict, 'Storm Skiing / Wind Watch');
});

test("a visitor's pin name is not shown to someone else who opens the same spot", async () => {
  const time = Array.from({ length: 11 * 24 }, (_, i) =>
    new Date(Math.floor(Date.now() / 86_400_000 - 1) * 86_400_000 + i * 3_600_000).toISOString().slice(0, 16)
  );
  const model = (name: string, value: number) => ({ [`${name}_gfs_seamless`]: time.map(() => value) });
  const forecast = {
    utc_offset_seconds: 0,
    hourly: {
      time,
      ...model('temperature_2m', 20), ...model('relative_humidity_2m', 80), ...model('precipitation', 0),
      ...model('snowfall', 0), ...model('wind_speed_10m', 5),
    },
  };
  await withFetch(
    [[/open-meteo\.com\/v1\/forecast\?.*relative_humidity/, json(forecast)], [/./, json({}, 503)]],
    async () => {
      const at = pin(45.9, 6.9, 'europe');
      const first = await fetchResortDetail({ ...at, name: 'Our secret couloir' });
      const second = await fetchResortDetail({ ...at, name: 'Pin 45.90' });
      assert.equal(first.resort.name, 'Our secret couloir');
      assert.equal(second.resort.name, 'Pin 45.90');
    }
  );
});

test('pins saved by earlier versions lose their false country and height', () => {
  const place = { id: 'a', name: 'A', lat: 36.6, lon: 137.6 };
  const [mapPin, town, deadSea] = cleanSavedPins([
    { ...place, country: 'Custom', countryCode: 'US', elevationFt: 8038 },
    { ...place, country: 'Norway', countryCode: 'NO', elevationFt: -32805 },
    { ...place, country: 'Israel', countryCode: 'IL', elevationFt: -1400 },
  ]);
  assert.deepEqual([mapPin.countryCode, mapPin.elevationFt], ['', 8038]);
  assert.deepEqual([town.countryCode, town.elevationFt], ['NO', null]);
  assert.equal(deadSea.elevationFt, -1400);
});
