import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { saveFirstVisit } from '../src/firstVisit.ts';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

function loadWorker(fetchImpl: Fetch, clients: object = { claim() {} }) {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: Request | string) => new URL(typeof r === 'string' ? r : r.url, 'https://app.test/').href;
  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    return {
      // Like a browser, which stores nothing when the body breaks off.
      put: async (r: Request, res: Response) => void store.set(key(r), new Response(await res.blob(), res)),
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
  const state = { fetch: fetchImpl, passed: 0 };
  const context = {
    self: { clients, skipWaiting() {}, location: { origin: 'https://app.test' }, addEventListener: (n: string, h: never) => (handlers[n] = h) },
    caches,
    fetch: (r: Request | string, init?: RequestInit) => state.fetch(key(r), init),
    Date: { now: () => Date.now() + state.passed },
    // Run the slow-connection timer at once so the test does not wait for it.
    setTimeout: (fn: () => void) => setTimeout(fn, 5),
    clearTimeout,
    Blob,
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
    setFetch: (f: Fetch) => (state.fetch = f),
    wait: (ms: number) => (state.passed += ms),
    async install(): Promise<void> {
      let work: Promise<unknown> | undefined;
      handlers.install({ waitUntil: (p: Promise<unknown>) => (work = p) });
      await work;
    },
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

/** An answer that starts and then breaks off, or stops arriving. */
const partial = (start: string, end: 'cut' | 'stall') =>
  new Response(
    new ReadableStream({
      start: (c) => c.enqueue(new TextEncoder().encode(start)),
      pull: (c) => (end === 'cut' ? c.error(new TypeError('network error')) : new Promise(() => {})),
    })
  );

test('an answer that breaks off or stalls halfway neither reaches the page nor replaces the saved copy', async () => {
  const sw = loadWorker(live);
  await sw.get('/api/avalanche');
  for (const end of ['cut', 'stall'] as const) {
    sw.setFetch(async () => partial('{"generatedAt":"2026-01-11', end));
    const res = await sw.get('/api/avalanche');
    assert.equal(res.headers.get('X-WardSnow-Saved'), '1', end);
    assert.equal((await res.json()).generatedAt, '2026-01-10T00:00:00Z');
    sw.setFetch(async () => Promise.reject(new TypeError('offline')));
    assert.equal((await sw.get('/api/avalanche')).status, 200, `after ${end}`);
  }
});

test('an update is saved only when all its files are, so the app always starts offline', async () => {
  const page = (build: string) => `<script src="/assets/index-${build}.js"></script><link href="/assets/index-${build}.css">`;
  const site = (build: string, script: () => Response): Fetch => async (url) =>
    new Response(url.endsWith('.js') ? script().body : url.endsWith('.css') ? `css ${build}` : page(build));
  const offline = async () => Promise.reject(new TypeError('offline'));
  const sw = loadWorker(site('old', () => new Response('old app')));
  await sw.install();

  for (const end of ['cut', 'stall'] as const) {
    sw.setFetch(site('new', () => partial('new a', end)));
    await sw.get('/', 'navigate');
    sw.setFetch(offline);
    assert.equal(await (await sw.get('/', 'navigate')).text(), page('old'), end);
    assert.equal(await (await sw.get('/assets/index-old.js')).text(), 'old app');
  }
});

test('a complete update replaces the saved app, also when the page did not ask for its files', async () => {
  const sw = loadWorker(async (url) => new Response(url.includes('/assets/') ? 'old app' : '<script src="/assets/index-old.js">'));
  await sw.install();
  let requests = 0;
  sw.setFetch(async (url) => {
    if (url.includes('/assets/')) requests++;
    return new Response(url.includes('/assets/') ? 'new app' : '<script src="/assets/index-new.js">');
  });
  await sw.get('/', 'navigate');
  assert.equal(requests, 1);
  sw.setFetch(async () => Promise.reject(new TypeError('offline')));
  assert.equal(await (await sw.get('/', 'navigate')).text(), '<script src="/assets/index-new.js">');
  assert.equal(await (await sw.get('/assets/index-new.js')).text(), 'new app');
});

test('the page and the worker share a download, and reloading the page starts a stuck one again', { timeout: 10_000 }, async () => {
  const asked: (string | undefined)[] = [];
  const sw = loadWorker(async (_, init) => {
    asked.push(init?.cache);
    return asked.length === 1 ? partial('new a', 'stall') : new Response('new app');
  });
  await Promise.all([sw.get('/assets/index-new.js'), sw.get('/assets/index-new.js')]);
  assert.equal(asked.length, 1);
  sw.wait(5000);
  assert.equal(await (await sw.get('/assets/index-new.js')).text(), 'new app');
  // Chrome would wait for the stuck download if this request could use the HTTP cache.
  assert.deepEqual(asked, [undefined, 'no-store']);
});

test('reloading the page does not start a slow download again', { timeout: 10_000 }, async () => {
  let requests = 0;
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const sw = loadWorker(async () => {
    requests++;
    return new Response(new ReadableStream({ start: (c) => void (stream = c) }));
  });
  const send = async (text: string) => {
    stream.enqueue(new TextEncoder().encode(text));
    await new Promise((r) => setTimeout(r, 5));
  };
  const first = await sw.get('/assets/index-new.js');
  for (const part of ['new', ' ', 'app']) {
    sw.wait(2000);
    await send(part);
  }
  const reloaded = await sw.get('/assets/index-new.js');
  stream.close();
  assert.deepEqual(await Promise.all([first.text(), reloaded.text()]), ['new app', 'new app']);
  assert.equal(requests, 1);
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

test('the page asks again for its data when a new worker takes over, so that it is saved', () => {
  const worker = new EventTarget();
  const asked: string[] = [];
  let report = (_path: string, _startTime: number) => {};
  saveFirstVisit(
    worker as unknown as ServiceWorkerContainer,
    (seen) => (report = (path, startTime) => seen({ name: 'https://app.test' + path, startTime })),
    async (path) => void asked.push(path),
    () => 1_000_000
  );
  // Later visits go through the same worker from the start, and nothing is asked for twice.
  assert.deepEqual(asked, []);
  worker.dispatchEvent(new Event('controllerchange'));
  for (const path of ['/api/leaderboard', '/api/avalanche', '/api/avalanche', '/api/radar', '/assets/a.js']) report(path, 999_000);
  report('/api/resort/alta?band=mid', 999_900); // still on its way when the worker took over
  report('/api/resort/vail?band=mid', 1_000_100); // the new worker saves this one itself
  report('/api/resort/taos?band=mid', 1000); // opened a quarter of an hour ago
  assert.deepEqual(asked, ['/api/leaderboard', '/api/avalanche', '/api/resort/alta?band=mid']);
});

test('an update saves the new page, not the copy that the browser kept of the old one', async () => {
  const sw = loadWorker(live);
  const modes: Record<string, string | undefined> = {};
  sw.setFetch(async (url, init) => {
    modes[new URL(url).pathname] = init?.cache;
    return new Response('<app>');
  });
  await sw.install();
  assert.equal(modes['/index.html'], 'no-cache');
});
