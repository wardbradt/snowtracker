import type {
  AvalancheReport,
  CustomLocationResult,
  DailySnowReport,
  ElevationBand,
  MeteorologistPost,
  RadarFrame,
  ResortDetailResponse,
  ResortLeaderboardItem,
} from '../shared/types.ts';

/** Set by the service worker when it answers from its saved copy instead of the network. */
export const SAVED_HEADER = 'X-WardSnow-Saved';

let onSource: (endpoint: string, saved: boolean) => void = () => {};
/** Reports for every answer whether it was a saved copy. The endpoint is the part after /api/. */
export function watchDataSource(listener: (endpoint: string, saved: boolean) => void): () => void {
  onSource = listener;
  return () => {
    onSource = () => {};
  };
}

const TIMEOUT_MS = 45_000;

function connectionError(err: unknown): Error {
  return new Error(
    err instanceof Error && err.name === 'TimeoutError'
      ? 'The connection is too slow right now. Try again when the signal is better.'
      : 'Could not reach WardSnow. Check your connection and try again.'
  );
}

/**
 * Asks the server every time. Otherwise Refresh could show an answer from up to 18 minutes ago, for example
 * one that says warnings could not be checked. An answer that has not changed is not sent again.
 */
async function fetchJson<T>(url: string, cache: RequestCache = 'no-cache'): Promise<T> {
  const res = await fetch(url, { cache, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch((err) => {
    throw connectionError(err);
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? `The server returned an error (${res.status}).`);
  }
  onSource(url.split(/[/?]/)[2], res.headers.has(SAVED_HEADER));
  // The time limit covers the body too.
  return res.json().catch((err) => {
    throw connectionError(err);
  });
}

export async function getLeaderboard(): Promise<{
  items: ResortLeaderboardItem[];
  generatedAt: string;
}> {
  return fetchJson('/api/leaderboard');
}

export async function getForecasterBlogs(): Promise<{ posts: MeteorologistPost[] }> {
  return fetchJson('/api/forecaster-blogs');
}

export async function getResortDetail(
  resortId: string,
  band: ElevationBand = 'mid'
): Promise<ResortDetailResponse> {
  return fetchJson(`/api/resort/${encodeURIComponent(resortId)}?band=${band}`);
}

export async function getCustomForecast(params: {
  lat: number;
  lon: number;
  name: string;
  state?: string;
  country?: string;
  /** Left out when unknown, so the server looks it up. */
  elevationFt: number | null;
  band?: ElevationBand;
}): Promise<ResortDetailResponse> {
  const q = new URLSearchParams({
    lat: String(params.lat),
    lon: String(params.lon),
    name: params.name,
    state: params.state ?? '',
    country: params.country ?? '',
    ...(params.elevationFt === null ? {} : { elevationFt: String(params.elevationFt) }),
    band: params.band ?? 'mid',
  });
  return fetchJson(`/api/custom-forecast?${q.toString()}`);
}

export async function searchCustomLocations(
  query: string
): Promise<CustomLocationResult[]> {
  if (!query || query.trim().length < 2) return [];
  const data = await fetchJson<{ results: CustomLocationResult[] }>(
    `/api/geocode?q=${encodeURIComponent(query)}`,
    'default'
  );
  return data.results;
}

export async function getPointElevation(lat: number, lon: number): Promise<number> {
  const data = await fetchJson<{ elevationFt: number }>(
    `/api/elevation?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}`,
    'default'
  );
  return data.elevationFt;
}

export async function getDailySnowReports(): Promise<{
  reports: DailySnowReport[];
  generatedAt: string;
}> {
  return fetchJson('/api/daily-snow');
}

export async function getAvalancheReport(): Promise<AvalancheReport & { generatedAt: string }> {
  return fetchJson('/api/avalanche');
}

export async function getRadarFrames(): Promise<{ frames: RadarFrame[] }> {
  return fetchJson('/api/radar');
}
