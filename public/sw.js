const SHELL_CACHE = 'wardsnow-shell-v1';
// Change this name when the format of the answers changes. The app cannot read answers saved in an older format.
const API_CACHE = 'wardsnow-api-v2';

// Slow mountain connections: after this long, show the saved copy if there is one.
// It counts again from each part of an answer that arrives, up to the second limit.
const API_TIMEOUT_MS = 8000;
const API_TOTAL_TIMEOUT_MS = 30000;
const PAGE_TIMEOUT_MS = 4000;
const MAX_API_ENTRIES = 80;
const MAX_ASSET_ENTRIES = 60;

const SHELL_FILES = ['/manifest.json', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.allSettled([
      caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_FILES)),
      // The browser may keep the page of the version before for an hour.
      fetch('/index.html', { cache: 'no-cache' }).then(savePage),
    ]).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== API_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Oldest entries first. The shell files themselves are never trimmed.
async function trimCache(name, max) {
  const cache = await caches.open(name);
  const keep = ['/index.html', ...SHELL_FILES];
  const keys = (await cache.keys()).filter((r) => !keep.includes(new URL(r.url).pathname));
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((r) => cache.delete(r)));
}

// Files on their way, so that the page and the worker don't both load the same one. A file that has received
// nothing for this long is stuck, and the next request for it starts again.
const loading = new Map();
const STUCK_FILE_MS = 3000;

/** `answer` must be cloned before it is read. `saved` ends when the whole file is in the cache. */
function loadFile(path) {
  let file = loading.get(path);
  if (!file || Date.now() - file.aliveAt > STUCK_FILE_MS) {
    // Without `no-store`, Chrome waits for the stuck download instead of starting again.
    const answer = fetch(path, file ? { cache: 'no-store' } : {});
    const started = { answer, aliveAt: Date.now() };
    started.saved = answer.then(async (res) => {
      if (!res.ok) throw new Error(`${path} answered ${res.status}`);
      const whole = await readWhole(res.clone(), () => (started.aliveAt = Date.now()));
      await (await caches.open(SHELL_CACHE)).put(path, whole);
      await trimCache(SHELL_CACHE, MAX_ASSET_ENTRIES);
    });
    const done = () => loading.get(path) === started && loading.delete(path);
    started.saved.then(done, done);
    loading.set(path, started);
    file = started;
  }
  return file;
}

// Saves the page only once every file it names is saved. After an update that arrives halfway, the app
// could not start without a connection.
async function savePage(res) {
  if (!res.ok) return;
  const page = res.clone();
  const html = await res.text();
  const files = [...new Set(html.match(/\/assets\/[^"'\s>]+/g))];
  await Promise.all(files.map(async (path) => (await caches.match(path)) || loadFile(path).saved));
  await (await caches.open(SHELL_CACHE)).put('/index.html', page);
}

function rebuild(res, body, extra = {}) {
  const headers = new Headers(res.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return new Response(body, { status: 200, headers });
}

// The app reads this header to tell people they are looking at saved data.
const asSaved = async (cached) => rebuild(cached, await cached.blob(), { 'X-WardSnow-Saved': '1' });

// Reads an answer to its end, so that one that breaks off halfway counts as a failure.
async function readWhole(network, onPart) {
  const res = await network;
  onPart();
  if (!res.ok || !res.body) return res;
  const reader = res.body.getReader();
  const parts = [];
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    parts.push(part.value);
    onPart();
  }
  return rebuild(res, new Blob(parts));
}

/** `expired` fails when `restart` was not called for `ms`, or after `totalMs`. */
function timeLimit(ms, totalMs) {
  let fail;
  let timer;
  const expired = new Promise((_, reject) => (fail = () => reject(new Error('timeout'))));
  expired.catch(() => undefined);
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(fail, ms);
  };
  restart();
  setTimeout(fail, totalMs);
  return { expired, restart };
}

function withTimeout(network, ms) {
  return Promise.race([
    network,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

// A connection that hangs is as common in the mountains as one that fails.
async function answerPage(network) {
  const cached = await caches.match('/index.html');
  return cached ? withTimeout(network, PAGE_TIMEOUT_MS).catch(() => cached) : network;
}

async function answerApi(request, whole, expired) {
  const cached = await caches.match(request);
  try {
    if (!cached) return await whole;
    const res = await Promise.race([whole, expired]);
    return res.status >= 500 ? asSaved(cached) : res;
  } catch {
    if (cached) return asSaved(cached);
    return new Response(
      JSON.stringify({ error: 'You are offline and this page has not been saved yet.' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with offline cache fallback for forecast API endpoints
  if (
    url.pathname.startsWith('/api/leaderboard') ||
    url.pathname.startsWith('/api/resort/') ||
    url.pathname.startsWith('/api/custom-forecast') ||
    url.pathname.startsWith('/api/daily-snow') ||
    url.pathname.startsWith('/api/avalanche') ||
    url.pathname.startsWith('/api/elevation')
  ) {
    const limit = timeLimit(API_TIMEOUT_MS, API_TOTAL_TIMEOUT_MS);
    const whole = readWhole(fetch(request), limit.restart);
    event.respondWith(answerApi(request, whole, limit.expired).then((res) => res.clone()));
    event.waitUntil(
      whole
        .then(async (res) => {
          if (!res.ok) return;
          const copy = res.clone();
          const cache = await caches.open(API_CACHE);
          await cache.delete(request);
          await cache.put(request, copy);
          await trimCache(API_CACHE, MAX_API_ENTRIES);
        })
        .catch(() => undefined)
    );
    return;
  }

  // SPA navigation fallback when offline
  if (request.mode === 'navigate') {
    const network = fetch(request);
    event.respondWith(answerPage(network.then((res) => res.clone())));
    event.waitUntil(network.then(savePage).catch(() => undefined));
    return;
  }

  // Stale-while-revalidate for built static assets
  if (url.pathname.startsWith('/assets/') || SHELL_FILES.includes(url.pathname)) {
    const { answer, saved } = loadFile(url.pathname);
    event.respondWith(caches.match(request).then((cached) => cached || answer.then((res) => res.clone())));
    event.waitUntil(saved.catch(() => undefined));
  }
});

// Opens the resort a powder alert is about, in the tab that is already open if there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data?.path || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (tabs) => {
      const tab = tabs[0];
      if (!tab) return self.clients.openWindow(path);
      await tab.focus();
      return tab.navigate(path).catch(() => self.clients.openWindow(path));
    })
  );
});
