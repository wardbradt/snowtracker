import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, withFetch } from './helpers.ts';
import { RESORTS } from '../shared/resorts.ts';
import { cache } from '../server/services/cache.ts';
import { fetchLeaderboard, joinSeries } from '../server/services/openMeteo.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (ms: number, length: number) => new Date(ms).toISOString().slice(0, length);

/** Every place gets the same weather: `inches` of snow a day from one model, in UTC. */
function place(from: number, to: number, inches: number) {
  const midnight = Math.floor(Date.now() / DAY) * DAY;
  const days = Array.from({ length: to - from }, (_, i) => iso(midnight + (from + i) * DAY, 10));
  const hours = Array.from({ length: (to - from) * 24 }, (_, i) => iso(midnight + from * DAY + i * HOUR, 16));
  const daily = (field: string, value: number) => ({ [`${field}_ecmwf_ifs025`]: days.map(() => value) });
  return {
    utc_offset_seconds: 0,
    current: { time: iso(Date.now(), 16), temperature_2m: 20, relative_humidity_2m: 80, wind_speed_10m: 5 },
    daily: {
      time: days,
      ...daily('snowfall_sum', inches), ...daily('precipitation_sum', inches / 10),
      ...daily('temperature_2m_max', 25), ...daily('temperature_2m_min', 15), ...daily('wind_speed_10m_max', 5),
    },
    hourly: { time: hours, snowfall_ecmwf_ifs025: hours.map(() => inches / 24) },
  };
}
const many = (body: () => unknown) => () => json(Array.from({ length: 30 }, body))();

// Open-Meteo weights each location by days and variables across models / ensemble members.
function listCost(calls: string[]) {
  return calls.filter((url) => url.includes('open-meteo.com')).reduce((total, url) => {
    const params = new URL(url).searchParams;
    const fields = (key: string) => params.get(key)?.split(',').length ?? 0;
    const variables = fields('current') + fields('hourly') + fields('daily');
    const models = url.includes('ensemble-api') ? 31 : fields('models');
    const days = Number(params.get('past_days')) + Number(params.get('forecast_days'));
    return total + fields('latitude') * Math.max(1, variables * models / 10 * Math.max(1, days / 14));
  }, 0);
}

test('joined series keep the newer values and fill what a side does not have', () => {
  assert.deepEqual(
    joinSeries({ time: ['1', '2', '3'], a: [1, 2, 3], b: [7, 8, 9] }, { time: ['3', '4'], a: [30, 40], c: [5, 6] }),
    { time: ['1', '2', '3', '4'], a: [1, 2, 30, 40], b: [7, 8, null, null], c: [null, null, 5, 6] }
  );
});

test('the scheduled refresh fills the list that visitors get, and slow data is not fetched each time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 20, 22, 30) });
  await withFetch(
    [
      [/ensemble-api/, many(() => ({ daily: { time: [], snowfall_sum: [] } }))],
      [/past_days=16/, many(() => place(-16, 1, 2))],
      [/api\.open-meteo\.com/, many(() => place(-1, 15, 5))],
      [/./, json({}, 404)],
    ],
    async (calls) => {
      const count = (re: RegExp) => calls.filter((url) => re.test(url)).length;
      let checked = 0;
      const checkBudget = () => {
        const cost = listCost(calls.slice(checked));
        checked = calls.length;
        assert.ok(cost <= 600, `Open-Meteo minute limit exceeded: ${cost}`);
        return cost;
      };
      const cold = await fetchLeaderboard(true);
      const forecastCost = checkBudget();
      assert.deepEqual(new Set(cold.data.map((item) => item.resort.id)), new Set(RESORTS.map((r) => r.id)));
      assert.equal(count(/past_days=16|ensemble-api/), 0);
      assert.deepEqual(await fetchLeaderboard(), cold);
      t.mock.timers.tick(60_000);
      const { data } = await fetchLeaderboard();
      const historyCost = checkBudget();
      assert.equal(count(/ensemble-api/), 0);
      const groups = count(/api\.open-meteo\.com.*past_days=1&/);
      assert.ok(groups > 0);
      assert.equal(count(/past_days=16/), groups);
      const european = calls.filter((url) => /meteoswiss/.test(url));
      assert.equal(european.length, 2 * Math.ceil(RESORTS.filter((r) => r.region === 'europe').length / 30));
      assert.ok(european.every((url) => /ecmwf_ifs025,icon_seamless,gfs_seamless/.test(url)), 'every model of the blend');

      const zermatt = data.find((i) => i.resort.id === 'zermatt')!;
      const past = zermatt.timeline.past15.map((d) => d.snowIn!);
      assert.ok(past.every((v) => v !== null));
      // The last day comes from the new forecast, the ones before from the saved past.
      assert.ok(past[14] > past[13] && past[13] === past[0]);
      // 360 hours up to 6 AM today: 31 since midnight yesterday at 5" a day, and 329 before at 2".
      // The report uses the same daily snowfall as the bars, not the models' raw 5 and 2 inches.
      const expected = (31 * past[14] + 329 * past[0]) / 24;
      assert.ok(Math.abs(zermatt.timeline.report.totals[15]! - expected) < 0.06, `${zermatt.timeline.report.totals[15]}, bars ${expected}`);

      // At 22:30 one of the 24 hours of today is still to come.
      const perDay = zermatt.timeline.next15[0].snowIn!;
      assert.ok(Math.abs(zermatt.snow5dIn! - perDay * (4 + 1 / 24)) < 0.06, `${zermatt.snow5dIn} from ${perDay} a day`);
      assert.ok(zermatt.snow5dMaxIn === null || zermatt.snow5dMaxIn < perDay * 4.1);

      t.mock.timers.tick(60_000);
      await fetchLeaderboard();
      const americaCost = checkBudget();
      assert.ok(count(/ensemble-api/) > 0 && count(/ensemble-api/) < groups);
      t.mock.timers.tick(60_000);
      await fetchLeaderboard();
      const abroadCost = checkBudget();
      assert.ok(12 * forecastCost + 2 * (historyCost + americaCost + abroadCost) < 10_000);
      assert.equal(count(/ensemble-api/), groups);
      // The hour advances without another full weather request.
      t.mock.timers.tick(HOUR - 3 * 60_000);
      const nextHour = await fetchLeaderboard();
      assert.equal(nextHour.updatedAt, cold.updatedAt);
      assert.ok(nextHour.data.find((i) => i.resort.id === 'zermatt')!.snow5dIn! < zermatt.snow5dIn!);
      assert.equal(count(/past_days=1&/), groups);
      // Two hours later local dates have moved on in UTC. Only the forecast is fetched again.
      t.mock.timers.tick(HOUR);
      const later = (await fetchLeaderboard(true)).data.find((i) => i.resort.id === 'zermatt')!;
      assert.equal(count(/past_days=1&/), 2 * groups);
      assert.equal(count(/past_days=16/), groups);
      assert.equal(count(/ensemble-api/), groups);
      assert.equal(later.timeline.next15[0].date, '2027-01-21');
      assert.ok(later.timeline.past15.every((d) => d.snowIn !== null));
      assert.notEqual(later.snow15dIn, null);
      // Before 6 AM the 15 days of the report start 16 days ago.
      assert.equal(later.timeline.report.cutoff, '2027-01-20T06:00');
      assert.notEqual(later.timeline.report.totals[15], null);
    }
  );
});

test('a saved list still gets new warnings', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 1, 10, 18) });
  cache.clear();
  let later = false;
  const blizzard = {
    properties: { event: 'Blizzard Warning', severity: 'Extreme', urgency: 'Immediate', geocode: { UGC: ['CAZ073'] } },
    geometry: null,
  };
  await withFetch(
    [
      [/alerts\/active/, () => json({ features: later ? [blizzard] : [] })()],
      [/api\.weather\.gov\/points/, json({ properties: { forecastZone: 'https://api.weather.gov/zones/forecast/CAZ073' } })],
      [/ensemble-api/, many(() => ({ daily: { time: [], snowfall_sum: [] } }))],
      [/past_days=16/, many(() => place(-16, 1, 2))],
      [/api\.open-meteo\.com/, () => (later ? json({}, 404)() : many(() => place(-1, 15, 5))())],
      [/./, json({}, 404)],
    ],
    async () => {
      const mammoth = async () => {
        const { data, updatedAt } = await fetchLeaderboard();
        return { ...data.find((i) => i.resort.id === 'mammoth')!, updatedAt };
      };
      const before = await mammoth();
      assert.equal(before.activeAlertCount, 0);

      later = true;
      t.mock.timers.tick(5 * HOUR);
      const after = await mammoth();
      assert.equal(after.updatedAt, before.updatedAt, 'the forecast itself is the saved one');
      assert.equal(after.topAlertEvent, 'Blizzard Warning');
    }
  );
});

test('the list opens without past snow when only that cannot be loaded', async (t) => {
  // Later than any saved list or past can be used.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 2, 10, 18) });
  await withFetch(
    [
      [/ensemble-api/, json({}, 404)],
      [/past_days=16/, json({}, 404)],
      [/api\.open-meteo\.com/, many(() => place(-1, 15, 5))],
      [/./, json({}, 404)],
    ],
    async () => {
      await fetchLeaderboard();
      t.mock.timers.tick(60_000);
      const zermatt = (await fetchLeaderboard()).data.find((i) => i.resort.id === 'zermatt')!;
      assert.ok(zermatt.snow5dIn! > 5);
      assert.equal(zermatt.past15dSnowIn, null);
      assert.equal(zermatt.timeline.past15[0].snowIn, null);
      assert.equal(zermatt.timeline.report.totals[15], null);
    }
  );
});

test('an answer without data does not replace the last list with an empty one', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 3, 10, 18) });
  const forecast = (answer: () => Response) =>
    [
      [/ensemble-api/, many(() => ({ daily: { time: [], snowfall_sum: [] } }))],
      [/past_days=16/, many(() => place(-16, 1, 2))],
      [/api\.open-meteo\.com/, answer],
      [/./, json({}, 404)],
    ] as [RegExp, () => Response][];
  cache.clear();
  await withFetch(forecast(many(() => place(-1, 15, 5))), () => fetchLeaderboard(true));
  t.mock.timers.tick(2 * HOUR);
  for (const answer of [json({}), json([])]) {
    // A failed refresh is tried again after a minute.
    t.mock.timers.tick(2 * 60_000);
    await withFetch(forecast(answer), async () => {
      await assert.rejects(fetchLeaderboard(true));
      assert.equal((await fetchLeaderboard()).data.length, RESORTS.length);
    });
  }
});
