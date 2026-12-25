/** The answers that the service worker keeps for later without a connection. */
const SAVED = /^\/api\/(leaderboard|resort\/|custom-forecast|daily-snow|avalanche)/;

type Loaded = Pick<PerformanceEntry, 'name' | 'startTime'>;

/** Reports every file and answer the page has loaded, the earlier ones too. */
export function watchLoads(seen: (loaded: Loaded) => void): void {
  new PerformanceObserver((list) => list.getEntries().forEach(seen)).observe({ type: 'resource', buffered: true });
}

/** Pages shown longer ago are not asked for again: their answers would need a new forecast. */
const RECENT_MS = 10 * 60_000;

/**
 * On the first visit the page asks for its data before the service worker is ready, so nothing would be there
 * offline the next day. The same happens when an updated worker takes over and deletes what the old one saved.
 * Then this asks again for that data and the resort list. The browser mostly still has the answers.
 */
export function saveFirstVisit(
  worker: Pick<ServiceWorkerContainer, 'addEventListener'>,
  watch: (seen: (loaded: Loaded) => void) => void,
  load: (path: string) => Promise<unknown>,
  now = () => performance.now()
): void {
  const saveAll = () => {
    const readyAt = now();
    const asked = new Set<string>();
    const save = (path: string) => {
      if (asked.has(path)) return;
      asked.add(path);
      load(path).catch(() => undefined);
    };
    save('/api/leaderboard');
    // An answer that was still on its way is reported when it arrives.
    watch(({ name, startTime }) => {
      const { pathname, search } = new URL(name);
      if (startTime < readyAt && startTime > readyAt - RECENT_MS && SAVED.test(pathname)) save(pathname + search);
    });
  };
  worker.addEventListener('controllerchange', saveAll);
}
