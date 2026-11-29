import type {
  AvalancheZone,
  CustomLocationResult,
  DailySnowReport,
  ElevationBand,
  MeteorologistPost,
  RadarFrame,
  ResortDetailResponse,
  ResortLeaderboardItem,
} from '../shared/types.ts';

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  return res.json() as Promise<T>;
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
  elevationFt: number;
  band?: ElevationBand;
}): Promise<ResortDetailResponse> {
  const q = new URLSearchParams({
    lat: String(params.lat),
    lon: String(params.lon),
    name: params.name,
    state: params.state ?? '',
    country: params.country ?? 'US',
    elevationFt: String(params.elevationFt),
    band: params.band ?? 'mid',
  });
  return fetchJson(`/api/custom-forecast?${q.toString()}`);
}

export async function searchCustomLocations(
  query: string
): Promise<CustomLocationResult[]> {
  if (!query || query.trim().length < 2) return [];
  const data = await fetchJson<{ results: CustomLocationResult[] }>(
    `/api/geocode?q=${encodeURIComponent(query)}`
  );
  return data.results;
}

export async function getPointElevation(lat: number, lon: number): Promise<number> {
  const data = await fetchJson<{ elevationFt: number }>(
    `/api/elevation?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}`
  );
  return data.elevationFt;
}

export async function getDailySnowReports(): Promise<{
  reports: DailySnowReport[];
  generatedAt: string;
}> {
  return fetchJson('/api/daily-snow');
}

export async function getAvalancheZones(): Promise<{
  zones: AvalancheZone[];
  generatedAt: string;
}> {
  return fetchJson('/api/avalanche');
}

export async function getRadarFrames(): Promise<{ frames: RadarFrame[] }> {
  return fetchJson('/api/radar');
}
