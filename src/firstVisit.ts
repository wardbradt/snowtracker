/** The answers that the service worker keeps for later without a connection. */
const SAVED = /^\/api\/(leaderboard|resort\/|custom-forecast|daily-snow|avalanche)/;

type Loaded = Pick<PerformanceEntry, 'name' | 'startTime'>;

/** Reports every file and answer the page has loaded, the earlier ones too. */
export function watchLoads(seen: (loaded: Loaded) => void): void {
  new PerformanceObserver((list) => list.getEntries().forEach(seen)).observe({ type: 'resource', buffered: true });
}

/**
 * On the first visit the page asks for its data before the service worker is ready, so nothing would be there
 * offline the next day. Once the worker has taken over, this asks again for that data and the resort list.
 * The browser still has the answers, so this costs no second download.
 */
export function saveFirstVisit(
  worker: Pick<ServiceWorkerContainer, 'controller' | 'addEventListener'>,
  watch: (seen: (loaded: Loaded) => void) => void,
  load: (path: string) => Promise<unknown>,
  now = () => performance.now()
): void {
  if (worker.controller) return;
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
      if (startTime < readyAt && SAVED.test(pathname)) save(pathname + search);
    });
  };
  worker.addEventListener('controllerchange', saveAll, { once: true });
}
