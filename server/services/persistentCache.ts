import fs from 'node:fs/promises';
import path from 'node:path';

interface Envelope<T> {
  updatedAt: number;
  data: T;
}

const BUCKET = process.env.GCS_CACHE_BUCKET?.trim() || '';
const localCacheDir = () => path.resolve(process.cwd(), process.env.SNOW_CACHE_DIR?.trim() || '.cache');

// Every snapshot is read before a refresh and written after it. When the storage hangs, waiting for each of
// them adds up to half a minute, so after one timeout nothing is asked of it for a while.
const STORAGE_PAUSE_MS = 60_000;
let storagePausedUntil = 0;
const pauseStorage = () => {
  storagePausedUntil = Date.now() + STORAGE_PAUSE_MS;
};

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getGcpAccessToken(): Promise<string | null> {
  if (!BUCKET || Date.now() < storagePausedUntil) return null;
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.token;
  }
  try {
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { access_token: string; expires_in: number };
    cachedToken = {
      token: json.access_token,
      expiresAt: Date.now() + Math.max(60, (json.expires_in ?? 3000) - 120) * 1000,
    };
    return cachedToken.token;
  } catch {
    pauseStorage();
    return null;
  }
}

async function readPersistent<T>(objectName: string): Promise<Envelope<T> | null> {
  if (BUCKET) {
    const token = await getGcpAccessToken();
    if (!token) return null;
    try {
      const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
        BUCKET
      )}/o/${encodeURIComponent(objectName)}?alt=media`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(4000),
      });
      // A file that is there but could not be read must not be replaced by one made without it.
      if (!res.ok && res.status !== 404) pauseStorage();
      if (!res.ok) return null;
      return (await res.json()) as Envelope<T>;
    } catch {
      pauseStorage();
      return null;
    }
  }

  // Local filesystem fallback during dev
  try {
    const file = path.join(localCacheDir(), objectName);
    const raw = await fs.readFile(file, 'utf8');
    return JSON.parse(raw) as Envelope<T>;
  } catch {
    return null;
  }
}

async function writePersistent<T>(objectName: string, envelope: Envelope<T>): Promise<void> {
  const payload = JSON.stringify(envelope);

  if (BUCKET) {
    const token = await getGcpAccessToken();
    if (!token) return;
    try {
      const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(
        BUCKET
      )}/o?uploadType=media&name=${encodeURIComponent(objectName)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: payload,
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) console.warn(`Saving ${objectName} failed: ${res.status}`);
    } catch (err) {
      // Non-fatal: the in-memory copy is still current.
      pauseStorage();
      console.warn(`Saving ${objectName} failed:`, err instanceof Error ? err.message : err);
    }
    return;
  }

  try {
    await fs.mkdir(localCacheDir(), { recursive: true });
    await fs.writeFile(path.join(localCacheDir(), objectName), payload, 'utf8');
  } catch {
    // Ignore local disk write error
  }
}

/** Cached data together with the time it was fetched from its source. */
export interface Snapshot<T> {
  data: T;
  updatedAt: number;
}

export interface SnapshotLimits {
  /** Younger than this is served as is. */
  freshMs: number;
  /** Younger than this is served at once while a refresh runs in the background. */
  maxStaleMs: number;
  /** When the refresh fails, older data than this is an error instead of a fallback. */
  maxFallbackMs: number;
}

export interface SnapshotStore {
  read(name: string): Promise<Envelope<unknown> | null>;
  write(name: string, envelope: Envelope<unknown>): Promise<void>;
}

const RETRY_DELAY_MS = 60 * 1000;

export class PersistentSwrCache {
  private mem = new Map<string, Envelope<unknown>>();
  private inflight = new Map<string, Promise<Snapshot<unknown>>>();
  private failures = new Map<string, { error: unknown; retryAt: number }>();

  constructor(private store: SnapshotStore = { read: readPersistent, write: writePersistent }) {}

  private refresh<T>(
    name: string,
    loader: (previous: T | null) => Promise<T>,
    previous: Envelope<T> | null
  ): Promise<Snapshot<T>> {
    const pending = this.inflight.get(name);
    if (pending) return pending as Promise<Snapshot<T>>;

    const promise = (async () => {
      try {
        const data = await loader(previous?.data ?? null);
        const envelope: Envelope<T> = { updatedAt: Date.now(), data };
        this.mem.set(name, envelope);
        this.failures.delete(name);
        await this.store.write(name, envelope);
        return envelope;
      } catch (error) {
        console.warn(`Refresh of ${name} failed:`, error instanceof Error ? error.message : error);
        this.failures.set(name, { error, retryAt: Date.now() + RETRY_DELAY_MS });
        throw error;
      } finally {
        this.inflight.delete(name);
      }
    })();

    this.inflight.set(name, promise);
    return promise;
  }

  /** The newest copy known to this instance or written by another one. */
  private async newest<T>(name: string): Promise<Envelope<T> | null> {
    const mem = (this.mem.get(name) as Envelope<T> | undefined) ?? null;
    const saved = (await this.store.read(name)) as Envelope<T> | null;
    if (!saved || saved.data === undefined || (mem && mem.updatedAt >= saved.updatedAt)) return mem;
    this.mem.set(name, saved);
    return saved;
  }

  /** The saved copy, even when this instance has a newer one. For files that collect data over time. */
  async stored<T>(name: string): Promise<T | null> {
    return ((await this.store.read(name))?.data as T | undefined) ?? null;
  }

  /** Read an optional snapshot without starting a refresh when the upstream budget is in use. */
  async saved<T>(name: string, maxAgeMs: number): Promise<Snapshot<T> | null> {
    const current = await this.newest<T>(name);
    return current && Date.now() - current.updatedAt < maxAgeMs ? current : null;
  }

  /** Always returns the time the data was fetched, so callers can show its real age. */
  async getOrRefresh<T>(
    name: string,
    limits: SnapshotLimits,
    loader: (previous: T | null) => Promise<T>
  ): Promise<Snapshot<T>> {
    const now = Date.now();
    const mem = this.mem.get(name) as Envelope<T> | undefined;
    if (mem && now - mem.updatedAt < limits.freshMs) return mem;

    const current = await this.newest<T>(name);
    const age = current ? now - current.updatedAt : Infinity;
    if (current && age < limits.freshMs) return current;

    const failure = this.failures.get(name);
    const waiting = failure !== undefined && failure.retryAt > now;
    if (current && age < limits.maxStaleMs) {
      if (!waiting) this.refresh(name, loader, current).catch(() => {});
      return current;
    }

    try {
      if (waiting) throw failure.error;
      return await this.refresh(name, loader, current);
    } catch (err) {
      if (current && age < limits.maxFallbackMs) return current;
      throw err;
    }
  }

  async forceRefresh<T>(
    name: string,
    loader: (previous: T | null) => Promise<T>
  ): Promise<Snapshot<T>> {
    return this.refresh(name, loader, await this.newest<T>(name));
  }
}

export const persistentCache = new PersistentSwrCache();
