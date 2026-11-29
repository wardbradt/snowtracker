import fs from 'node:fs/promises';
import path from 'node:path';

interface Envelope<T> {
  updatedAt: number;
  data: T;
}

const BUCKET = process.env.GCS_CACHE_BUCKET?.trim() || '';
const LOCAL_CACHE_DIR = path.resolve(process.cwd(), '.cache');

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getGcpAccessToken(): Promise<string | null> {
  if (!BUCKET) return null;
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
      if (!res.ok) return null;
      return (await res.json()) as Envelope<T>;
    } catch {
      return null;
    }
  }

  // Local filesystem fallback during dev
  try {
    const file = path.join(LOCAL_CACHE_DIR, objectName);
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
      await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: payload,
        signal: AbortSignal.timeout(6000),
      });
    } catch {
      // Non-fatal: in-memory cache still holds fresh data
    }
    return;
  }

  try {
    await fs.mkdir(LOCAL_CACHE_DIR, { recursive: true });
    await fs.writeFile(path.join(LOCAL_CACHE_DIR, objectName), payload, 'utf8');
  } catch {
    // Ignore local disk write error
  }
}

class PersistentSwrCache {
  private mem = new Map<string, Envelope<unknown>>();
  private inflight = new Map<string, Promise<unknown>>();

  private triggerRefresh<T>(objectName: string, loader: () => Promise<T>): Promise<T> {
    const pending = this.inflight.get(objectName);
    if (pending) return pending as Promise<T>;

    const promise = loader()
      .then(async (data) => {
        const envelope: Envelope<T> = { updatedAt: Date.now(), data };
        this.mem.set(objectName, envelope);
        await writePersistent(objectName, envelope);
        this.inflight.delete(objectName);
        return data;
      })
      .catch((err) => {
        this.inflight.delete(objectName);
        throw err;
      });

    this.inflight.set(objectName, promise);
    return promise;
  }

  /**
   * Stale-While-Revalidate persistent cache:
   * 1) Fresh in-memory -> instant (~1ms)
   * 2) Stale in-memory -> instant + async background refresh
   * 3) Persistent GCS/disk snapshot -> ~40ms + async background refresh if stale
   * 4) Cold empty cache -> awaits loader once, writes to GCS + memory
   */
  async getOrRefresh<T>(
    objectName: string,
    freshTtlMs: number,
    maxStaleMs: number,
    loader: () => Promise<T>
  ): Promise<T> {
    const now = Date.now();

    // 1 & 2. Check memory
    const memEntry = this.mem.get(objectName) as Envelope<T> | undefined;
    if (memEntry) {
      const age = now - memEntry.updatedAt;
      if (age < freshTtlMs) return memEntry.data;
      if (age < maxStaleMs) {
        this.triggerRefresh(objectName, loader).catch(() => {});
        return memEntry.data;
      }
    }

    // 3. Check persistent GCS / local snapshot (survives Cloud Run cold starts!)
    const persisted = await readPersistent<T>(objectName);
    if (persisted && persisted.data !== undefined) {
      this.mem.set(objectName, persisted);
      const age = now - persisted.updatedAt;
      if (age < freshTtlMs) {
        return persisted.data;
      }
      if (age < maxStaleMs) {
        this.triggerRefresh(objectName, loader).catch(() => {});
        return persisted.data;
      }
    }

    // 4. Completely cold: load synchronously, fall back to stale persisted if upstream fails
    try {
      return await this.triggerRefresh(objectName, loader);
    } catch (err) {
      if (persisted?.data !== undefined) return persisted.data;
      if (memEntry?.data !== undefined) return memEntry.data;
      throw err;
    }
  }

  async forceRefresh<T>(objectName: string, loader: () => Promise<T>): Promise<T> {
    return this.triggerRefresh(objectName, loader);
  }
}

export const persistentCache = new PersistentSwrCache();
