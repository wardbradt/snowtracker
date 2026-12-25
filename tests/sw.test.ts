import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadWorker(fetchImpl: () => Promise<Response>, clients: object = { claim() {} }) {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: Request | string) => new URL(typeof r === 'string' ? r : r.url, 'https://app.test/').href;
  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    return {
      put: async (r: Request, res: Response) => void store.set(key(r), res),
      delete: async (r: Request) => store.delete(key(r)),
      keys: async () => [...store.keys()].map((url) => new Request(url)),
      addAll: async () => undefined,
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (r: Request) => {
      for (const store of stores.values()) {
        const hit = store.get(key(r));
        if (hit) return hit.clone();
      }
    },
  };
  const handlers: Record<string, (event: unknown) => void> = {};
  const state = { fetch: fetchImpl };
  const context = {
    self: { clients, location: { origin: 'https://app.test' }, addEventListener: (n: string, h: never) => (handlers[n] = h) },
    caches,
    fetch: () => state.fetch(),
    // Run the slow-connection timer at once so the test does not wait for it.
    setTimeout: (fn: () => void) => setTimeout(fn, 5),
    Response,
    Headers,
    URL,
  };
  vm.runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  return {
    open,
    async activate(): Promise<void> {
      let work: Promise<unknown> | undefined;
      handlers.activate({ waitUntil: (p: Promise<unknown>) => (work = p) });
      await work;
    },
    setFetch: (f: () => Promise<Response>) => (state.fetch = f),
    async tapNotification(path: string): Promise<void> {
      let work: Promise<unknown> | undefined;
      handlers.notificationclick({
        notification: { close() {}, data: { path } },
        waitUntil: (p: Promise<unknown>) => (work = p),
      });
      await work;
    },
    async get(path: string, mode = 'cors'): Promise<Response> {
      let answer: Promise<Response> | undefined;
      const work: Promise<unknown>[] = [];
      handlers.fetch({
        // Node cannot create a request in navigate mode.
        request: Object.defineProperty(new Request('https://app.test' + path), 'mode', { value: mode }),
        respondWith: (p: Promise<Response>) => (answer = p),
        waitUntil: (p: Promise<unknown>) => work.push(p),
      });
      const res = await answer!;
      await Promise.race([Promise.all(work), new Promise((r) => setTimeout(r, 20))]);
      return res;
    },
  };
}

const live = async () => Response.json({ generatedAt: '2026-01-10T00:00:00Z' });

test('saved forecasts are marked so the app can say so', async () => {
  const sw = loadWorker(live);
  const first = await sw.get('/api/leaderboard');
  assert.equal(first.headers.has('X-WardSnow-Saved'), false);
  const outages = [
    async () => Promise.reject(new TypeError('offline')),
    async () => new Response('bad gateway', { status: 502 }),
    () => new Promise<Response>(() => {}),
  ];
  for (const outage of outages) {
    sw.setFetch(outage);
    const res = await sw.get('/api/leaderboard');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('X-WardSnow-Saved'), '1');
    assert.equal((await res.json()).generatedAt, '2026-01-10T00:00:00Z');
  }
});

test('the app opens from its saved copy when the connection fails or hangs', async () => {
  const sw = loadWorker(async () => new Response('<app>'));
  await sw.get('/', 'navigate');
  for (const outage of [async () => Promise.reject(new TypeError('offline')), () => new Promise<Response>(() => {})]) {
    sw.setFetch(outage);
    assert.equal(await (await sw.get('/resort/alta', 'navigate')).text(), '<app>');
  }
});

test('an outage without a saved copy is an error', async () => {
  const sw = loadWorker(async () => Promise.reject(new TypeError('offline')));
  const res = await sw.get('/api/resort/alta');
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /offline/);
});

test('tapping a powder alert opens the resort, in the open tab when there is one', async () => {
  const went: string[] = [];
  const openWindow = async (path: string) => void went.push(`new ${path}`);
  const tab = { focus: async () => {}, navigate: async (path: string) => void went.push(`tab ${path}`) };
  const stuck = { focus: async () => {}, navigate: async () => Promise.reject(new TypeError('not controlled')) };
  for (const tabs of [[tab], [], [stuck]]) {
    await loadWorker(live, { matchAll: async () => tabs, openWindow }).tapNotification('/resort/alta');
  }
  assert.deepEqual(went, ['tab /resort/alta', 'new /resort/alta', 'new /resort/alta']);
});

test('answers saved by the first version of the app are not used, because their format is different', async () => {
  const sw = loadWorker(async () => Promise.reject(new TypeError('offline')));
  await (await sw.open('wardsnow-api-v1')).put(new Request('https://app.test/api/avalanche'), Response.json({ zones: [] }));
  await sw.activate();
  assert.equal((await sw.get('/api/avalanche')).status, 503);
});
