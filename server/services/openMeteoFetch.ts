const MINUTE = 60 * 1000;

/** Open-Meteo refused a request because too many were sent. */
export class RateLimitError extends Error {
  constructor(waitMs: number) {
    const minutes = Math.max(1, Math.ceil(waitMs / MINUTE));
    super(
      `The weather data service is limiting requests. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`
    );
  }
}

const pausedUntil = new Map<string, number>();

function checkPause(host: string): void {
  const waitMs = (pausedUntil.get(host) ?? 0) - Date.now();
  if (waitMs > 0) throw new RateLimitError(waitMs);
}

/**
 * Fetches from Open-Meteo. Server and network errors are tried twice more, as long as `budgetMs` allows,
 * because someone is waiting for the page. After a 429, the host is left alone for a while, because
 * every further request counts against the same limit.
 */
export async function fetchOpenMeteo(url: string, timeoutMs = 12000, budgetMs = 20000): Promise<Response> {
  const { host } = new URL(url);
  const deadline = Date.now() + budgetMs;
  let lastRes: Response | null = null;
  let lastErr: unknown = null;

  for (const delay of [0, 1200, 3000]) {
    if (delay > 0) {
      if (Date.now() + delay + 1000 > deadline) break;
      await new Promise((r) => setTimeout(r, delay));
    }
    checkPause(host);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(Math.min(timeoutMs, Math.max(1, deadline - Date.now()))) });
      // Read here, because the timeout also ends a body that has arrived but is read later.
      lastRes = new Response(await res.arrayBuffer(), { status: res.status });
    } catch (err) {
      lastErr = err;
      continue;
    }
    if (lastRes.status === 429) {
      // The limits are per minute, hour and day, and on requests at the same time. The answer names the one reached.
      const reason = await lastRes.text().catch(() => '');
      console.warn(`${host} is limiting requests: ${reason.slice(0, 200)}`);
      pausedUntil.set(host, Date.now() + (/minute|concurrent/i.test(reason) ? 1 : 10) * MINUTE);
      checkPause(host);
    }
    if (lastRes.status < 500) return lastRes;
  }
  if (lastRes) return lastRes;
  throw lastErr;
}
