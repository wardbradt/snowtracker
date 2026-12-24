import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cache } from '../server/services/cache.ts';
import { fetchResortDetail } from '../server/services/openMeteo.ts';
import { json, resort, withFetch } from './helpers.ts';

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 24, 18);

const readings = (status: string, at: number) => {
  const local = (options: Intl.DateTimeFormatOptions, locale: string) =>
    new Date(at).toLocaleString(locale, { timeZone: 'America/Los_Angeles', ...options });
  const recordTimestamp = {
    recordDate: local({ year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA'),
    recordTime: local({ hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }, 'en-GB'),
  };
  return {
    data: [['SR-203', 'Main Lodge'], ['SR-203', 'Old Mammoth Rd'], ['US-395', 'Jct. 203'], ['US-395', 'Crestview'], ['US-395', 'Toms Place']].map(
      ([route, locationName]) => ({
        cc: { inService: 'true', recordTimestamp, location: { route, locationName }, statusData: { status, statusDescription: status } },
      })
    ),
  };
};

function forecast() {
  const time = Array.from({ length: 11 * 24 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 23, i)).toISOString().slice(0, 16)
  );
  const field = (name: string, value: number) => ({ [`${name}_gfs_seamless`]: time.map(() => value) });
  return {
    utc_offset_seconds: 0,
    hourly: {
      time,
      ...field('temperature_2m', 20),
      ...field('relative_humidity_2m', 80),
      ...field('precipitation', 0),
      ...field('snowfall', 0),
      ...field('wind_speed_10m', 5),
    },
  };
}

test('new chain controls and warnings reach a page whose forecast cannot be refreshed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: START });
  cache.clear();
  let stormStarted = false;
  const blizzard = { id: 'b', geometry: null, properties: { event: 'Blizzard Warning', severity: 'Extreme', urgency: 'Immediate' } };
  await withFetch(
    [
      [/v1\/forecast\?.*relative_humidity/, () => (stormStarted ? json({}, 404) : json(forecast()))()],
      [/ccStatusD09/, () => json(readings(stormStarted ? 'R-2' : 'R-0', Date.now() - 5 * MINUTE))()],
      [/alerts\/active/, () => json({ features: stormStarted ? [blizzard] : [] })()],
      [/./, json({}, 404)],
    ],
    async () => {
      const load = () => fetchResortDetail(resort('mammoth'), 'mid');
      const before = await load();
      assert.equal(before.roadAccess?.severity, 'clear');
      assert.deepEqual(before.alerts, []);

      stormStarted = true;
      t.mock.timers.setTime(START + 40 * MINUTE);
      const after = await load();
      assert.equal(after.generatedAt, before.generatedAt, 'the forecast itself is the saved one');
      assert.equal(after.roadAccess?.severity, 'restricted');
      assert.deepEqual(after.alerts.map((a) => a.event), ['Blizzard Warning']);
    }
  );
});
