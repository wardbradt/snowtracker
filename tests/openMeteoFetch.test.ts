import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { json, resort, withFetch } from './helpers.ts';
import { fetchOpenMeteo, RateLimitError } from '../server/services/openMeteoFetch.ts';
import { atMost } from '../server/services/cache.ts';
import { fetchResortDetail } from '../server/services/openMeteo.ts';

const minutely = json({ error: true, reason: 'Minutely API request limit exceeded. Please try again in one minute.' }, 429);
const daily = json({ error: true, reason: 'Daily API request limit exceeded. Please try again tomorrow.' }, 429);

test('a rate limit stops all requests to that host until it has passed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await withFetch([[/a\.test/, minutely], [/b\.test/, json({})]], async (calls) => {
    await assert.rejects(fetchOpenMeteo('https://a.test/1'), { message: /Try again in a minute/ });
    await assert.rejects(fetchOpenMeteo('https://a.test/2'), RateLimitError);
    assert.equal(calls.length, 1);
    assert.equal((await fetchOpenMeteo('https://b.test/')).status, 200);

    t.mock.timers.tick(61_000);
    await assert.rejects(fetchOpenMeteo('https://a.test/3'), RateLimitError);
    assert.equal(calls.filter((url) => url.includes('a.test')).length, 2);
  });
});

test('too many requests at the same time is over soon', async () => {
  await withFetch([[/e\.test/, json({ error: true, reason: 'Too many concurrent requests' }, 429)]], async () => {
    await assert.rejects(fetchOpenMeteo('https://e.test/'), { message: /Try again in a minute/ });
  });
});

test('an hourly or daily limit is given more time', async () => {
  await withFetch([[/c\.test/, daily]], async () => {
    await assert.rejects(fetchOpenMeteo('https://c.test/'), { message: /Try again in 10 minutes/ });
  });
});

test('a server error is still tried again', async () => {
  let n = 0;
  await withFetch([[/d\.test/, () => (n++ ? json({})() : json({}, 502)())]], async () => {
    assert.equal((await fetchOpenMeteo('https://d.test/')).status, 200);
  });
});

test('a resort page with a missing part is asked for again after 2 minutes, a whole one after 15', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const time = Array.from({ length: 11 * 24 }, (_, i) =>
    new Date(Math.floor(Date.now() / 86_400_000 - 1) * 86_400_000 + i * 3_600_000).toISOString().slice(0, 16)
  );
  const model = (name: string, value: number) => ({ [`${name}_ecmwf_ifs025`]: time.map(() => value) });
  const hourly = {
    time,
    ...model('temperature_2m', 20), ...model('relative_humidity_2m', 80), ...model('precipitation', 0),
    ...model('snowfall', 0), ...model('wind_speed_10m', 5),
  };
  const days = json({ utc_offset_seconds: 0, daily: { time: [] }, hourly: { time: [] } });
  let historyWorks = false;
  await withFetch(
    [
      [/open-meteo\.com\/v1\/forecast\?.*relative_humidity/, json({ utc_offset_seconds: 0, hourly })],
      [/past_days=16/, () => (historyWorks ? days() : json({}, 404)())],
      [/ensemble-api/, days],
      [/./, json({}, 404)],
    ],
    async (calls) => {
      const loads = () => calls.filter((url) => url.includes('past_days=16')).length;
      const niseko = resort('niseko');
      await fetchResortDetail(niseko);
      await fetchResortDetail(niseko);
      assert.equal(loads(), 1);

      historyWorks = true;
      t.mock.timers.tick(3 * 60_000);
      await fetchResortDetail(niseko);
      assert.equal(loads(), 2);

      t.mock.timers.tick(10 * 60_000);
      await fetchResortDetail(niseko);
      assert.equal(loads(), 2);
    }
  );
});

test('a request that hangs is given up within its budget', async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = ((_: unknown, init: RequestInit) => {
    calls++;
    return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
  }) as typeof fetch;
  const start = performance.now();
  // AbortSignal.timeout does not keep Node running.
  const alive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(fetchOpenMeteo('https://hangs.test/', 100, 400), { name: 'TimeoutError' });
  } finally {
    clearInterval(alive);
    globalThis.fetch = real;
  }
  assert.equal(calls, 1);
  assert.ok(performance.now() - start < 1000);
});

test('a page stops waiting for an optional part, whose answer can still arrive', async () => {
  let done = false;
  const slow = new Promise<string>((resolve) => setTimeout(() => { done = true; resolve('late'); }, 60));
  let late = 0;
  await assert.rejects(atMost(10, slow, () => late++), /No answer within 10 ms/);
  assert.equal(late, 1);
  assert.equal(done, false);
  assert.equal(await slow, 'late');
  assert.equal(await atMost(1000, Promise.resolve('in time')), 'in time');
});

test('an answer can still be read when its time limit has passed meanwhile', async () => {
  // A real connection, because only there the limit also applies to the body.
  const server = http.createServer((_, res) => res.end(JSON.stringify({ snow: 'x'.repeat(200_000) })));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetchOpenMeteo(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, 300, 300);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(((await res.json()) as { snow: string }).snow.length, 200_000);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
