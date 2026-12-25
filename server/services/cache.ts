interface CacheEntry {
  value: unknown;
  storedAt: number;
  expiresAt: number;
}

const HOUR = 60 * 60 * 1000;
/** After a failure, wait this long before asking the upstream again. */
const RETRY_DELAY_MS = 30 * 1000;
/** A refresh that takes longer than this goes on in the background when there is an old answer to show. */
const PATIENCE_MS = 4000;
const MAX_ENTRIES = 600;

/** Rejects when there is no answer in time. The request goes on, so its answer can still be cached for the next page. */
export function atMost<T>(ms: number, promise: Promise<T>, onLate?: () => void): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onLate?.();
      reject(new Error(`No answer within ${ms} ms`));
    }, ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export class TtlCache {
  private store = new Map<string, CacheEntry>();
  private inflight = new Map<string, Promise<unknown>>();
  private failures = new Map<string, { error: unknown; retryAt: number }>();

  /**
   * Loaders should throw when the upstream fails, so that a failure is never cached as an empty
   * result. A failed or slow refresh serves the previous value until it is `maxStaleMs` past expiry.
   */
  async getOrSet<T>(
    key: string,
    ttlMs: number | (() => number),
    loader: () => Promise<T>,
    maxStaleMs = 2 * HOUR,
    retryDelayMs = RETRY_DELAY_MS
  ): Promise<T> {
    const now = Date.now();
    const existing = this.store.get(key);
    if (existing && existing.expiresAt > now) return existing.value as T;

    const stale = existing && now - existing.expiresAt < maxStaleMs ? existing : undefined;
    const inTime = (refresh: Promise<T>): Promise<T> =>
      stale ? atMost(PATIENCE_MS, refresh).catch(() => stale.value as T) : refresh;

    const pending = this.inflight.get(key);
    if (pending) return inTime(pending as Promise<T>);

    const failure = this.failures.get(key);
    if (failure && failure.retryAt > now) {
      if (stale) return stale.value as T;
      throw failure.error;
    }

    const promise = loader()
      .then((value) => {
        const storedAt = Date.now();
        this.failures.delete(key);
        this.store.delete(key);
        this.store.set(key, { value, storedAt, expiresAt: storedAt + (typeof ttlMs === 'number' ? ttlMs : ttlMs()) });
        this.trim();
        return value;
      })
      .catch((error) => {
        this.failures.set(key, { error, retryAt: Date.now() + retryDelayMs });
        if (stale) return stale.value as T;
        throw error;
      })
      .finally(() => this.inflight.delete(key));

    this.inflight.set(key, promise);
    return inTime(promise);
  }

  // Custom pins create a key per location, so the oldest entries are dropped to bound memory.
  private trim(): void {
    for (const map of [this.store, this.failures]) {
      for (const key of map.keys()) {
        if (map.size <= MAX_ENTRIES) break;
        map.delete(key);
      }
    }
  }

  clear(): void {
    this.store.clear();
    this.inflight.clear();
    this.failures.clear();
  }
}

export const cache = new TtlCache();
