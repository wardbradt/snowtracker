const SHELL_CACHE = 'wardsnow-shell-v1';
// Change this name when the format of the answers changes. The app cannot read answers saved in an older format.
const API_CACHE = 'wardsnow-api-v2';

// Slow mountain connections: after this long, show the saved copy if there is one.
const API_TIMEOUT_MS = 8000;
const PAGE_TIMEOUT_MS = 4000;
const MAX_API_ENTRIES = 80;
const MAX_ASSET_ENTRIES = 60;

const SHELL_ASSETS = ['/', '/index.html', '/manifest.json', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting())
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
  const keys = (await cache.keys()).filter((r) => !SHELL_ASSETS.includes(new URL(r.url).pathname));
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((r) => cache.delete(r)));
}

// The app reads this header to tell people they are looking at saved data.
async function asSaved(cached) {
  const headers = new Headers(cached.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  headers.set('X-WardSnow-Saved', '1');
  return new Response(await cached.blob(), { status: 200, headers });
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

async function answerApi(request, network) {
  const cached = await caches.match(request);
  try {
    if (!cached) return await network;
    const res = await withTimeout(network, API_TIMEOUT_MS);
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
    const network = fetch(request);
    event.respondWith(answerApi(request, network));
    event.waitUntil(
      network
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
    event.respondWith(answerPage(network));
    event.waitUntil(
      network
        .then(async (res) => {
          if (!res.ok) return;
          const copy = res.clone();
          await (await caches.open(SHELL_CACHE)).put('/index.html', copy);
        })
        .catch(() => undefined)
    );
    return;
  }

  // Stale-while-revalidate for built static assets
  if (url.pathname.startsWith('/assets/') || SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const net = fetch(request)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((c) => c.put(request, copy)).then(() => trimCache(SHELL_CACHE, MAX_ASSET_ENTRIES));
            }
            return res;
          })
          .catch(() => cached);
        return cached || net;
      })
    );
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
