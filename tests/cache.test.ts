import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { TtlCache } from '../server/services/cache.ts';
import { PersistentSwrCache, type SnapshotStore } from '../server/services/persistentCache.ts';
import { json, withFetch } from './helpers.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const fail = async (): Promise<string> => {
  throw new Error('upstream down');
};

function clock(run: (tick: (ms: number) => void) => Promise<void>) {
  return async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 10) });
    try {
      await run((ms) => mock.timers.tick(ms));
    } finally {
      mock.timers.reset();
    }
  };
}

test('a failed load is not cached, and the upstream is not asked again at once', clock(async (tick) => {
  const cache = new TtlCache();
  let calls = 0;
  const load = async () => {
    calls++;
    return fail();
  };
  await assert.rejects(cache.getOrSet('k', MIN, load));
  await assert.rejects(cache.getOrSet('k', MIN, load));
  assert.equal(calls, 1);
  tick(31_000);
  assert.equal(await cache.getOrSet('k', MIN, async () => 'ok'), 'ok');
}));

test('stale values cover short outages only', clock(async (tick) => {
  const cache = new TtlCache();
  await cache.getOrSet('k', MIN, async () => 'old');
  tick(30 * MIN);
  assert.equal(await cache.getOrSet('k', MIN, fail, HOUR), 'old');
  tick(HOUR);
  await assert.rejects(cache.getOrSet('k', MIN, fail, HOUR));
}));

test('memory stays bounded when many locations are requested', async () => {
  const cache = new TtlCache();
  for (let i = 0; i < 700; i++) await cache.getOrSet('pin' + i, HOUR, async () => i);
  let reloaded = false;
  await cache.getOrSet('pin0', HOUR, async () => {
    reloaded = true;
    return 0;
  });
  assert.equal(reloaded, true);
  assert.equal(await cache.getOrSet('pin699', HOUR, async () => -1), 699);
});

const limits = { freshMs: 25 * MIN, maxStaleMs: 3 * HOUR, maxFallbackMs: 24 * HOUR };
function memoryStore(): SnapshotStore & { files: Map<string, never> } {
  const files = new Map<string, never>();
  return {
    files,
    read: async (n) => files.get(n) ?? null,
    write: async (n, e) => void files.set(n, e as never),
  };
}

test('snapshots report when the data was fetched, not when it was served', clock(async (tick) => {
  const start = Date.now();
  const cache = new PersistentSwrCache(memoryStore());
  await cache.getOrRefresh('s', limits, async () => 'a');
  tick(2 * HOUR);
  const served = await cache.getOrRefresh('s', limits, fail);
  assert.deepEqual(served, { data: 'a', updatedAt: start });
}));

test('old snapshots wait for new data, fall back when it fails, and expire', clock(async (tick) => {
  const cache = new PersistentSwrCache(memoryStore());
  await cache.getOrRefresh('s', limits, async () => 'a');
  tick(4 * HOUR);
  assert.equal((await cache.getOrRefresh('s', limits, fail)).data, 'a');
  tick(2 * MIN);
  assert.equal((await cache.getOrRefresh('s', limits, async () => 'b')).data, 'b');
  tick(25 * HOUR);
  await assert.rejects(cache.getOrRefresh('s', limits, fail), /upstream down/);
}));

test('an instance picks up a newer snapshot written by another one', clock(async (tick) => {
  const store = memoryStore();
  const web = new PersistentSwrCache(store);
  const cron = new PersistentSwrCache(store);
  await web.getOrRefresh('s', limits, async () => 'a');
  tick(40 * MIN);
  await cron.forceRefresh('s', async () => 'b');
  tick(MIN);
  assert.equal((await web.getOrRefresh('s', limits, fail)).data, 'b');
}));

test('a refresh that hangs does not keep people waiting when there is an old answer', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 0, 10) });
  try {
    const cache = new TtlCache();
    await cache.getOrSet('page', 15 * MIN, async () => 'old');
    mock.timers.tick(16 * MIN);
    let finish = (_: string) => {};
    const slow = () => new Promise<string>((resolve) => (finish = resolve));
    const first = cache.getOrSet('page', 15 * MIN, slow);
    const second = cache.getOrSet('page', 15 * MIN, slow);
    mock.timers.tick(4000);
    assert.deepEqual(await Promise.all([first, second]), ['old', 'old']);

    finish('new');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await cache.getOrSet('page', 15 * MIN, fail), 'new');

    // Without an old answer there is nothing to show, so the first visitor waits.
    let waiting = true;
    const only = cache.getOrSet('other', 15 * MIN, slow).finally(() => (waiting = false));
    mock.timers.tick(10_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(waiting, true);
    finish('late');
    assert.equal(await only, 'late');
  } finally {
    mock.timers.reset();
  }
});

test('storage that does not answer is asked once, not for every snapshot', async () => {
  process.env.GCS_CACHE_BUCKET = 'bucket';
  // The query gives this test its own copy of the module, which reads the variable when it loads.
  const copy = '../server/services/persistentCache.ts?bucket';
  const { PersistentSwrCache: Cache } = (await import(copy)) as typeof import('../server/services/persistentCache.ts');
  delete process.env.GCS_CACHE_BUCKET;
  const limits = { freshMs: 0, maxStaleMs: 0, maxFallbackMs: 0 };
  const calls = await withFetch(
    [
      [/metadata\.google\.internal/, json({ access_token: 't', expires_in: 3000 })],
      [/storage\.googleapis\.com/, async () => Promise.reject(new DOMException('timeout', 'TimeoutError'))],
    ],
    async (urls) => {
      const cache = new Cache();
      for (const name of ['a.json', 'b.json', 'c.json']) {
        assert.equal((await cache.getOrRefresh(name, limits, async () => name)).data, name);
      }
      return urls;
    }
  );
  assert.equal(calls.filter((url) => url.includes('storage.googleapis.com')).length, 1);
});
