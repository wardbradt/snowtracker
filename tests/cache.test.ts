import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { TtlCache } from '../server/services/cache.ts';
import { PersistentSwrCache, type SnapshotStore } from '../server/services/persistentCache.ts';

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
