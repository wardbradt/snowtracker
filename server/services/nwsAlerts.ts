import { RESORTS } from '../../shared/resorts.ts';
import type { NwsAlert, NwsAlertStatus, Resort } from '../../shared/types.ts';
import { cache } from './cache.ts';
import { distanceToAreaKm } from './geo.ts';
import { NWS_HEADERS } from './nws.ts';
import { persistentCache } from './persistentCache.ts';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const API = 'https://api.weather.gov';

interface AlertFeature {
  id: string;
  geometry: unknown;
  properties: {
    event: string;
    severity: string;
    urgency: string;
    headline?: string;
    description?: string;
    onset?: string;
    expires?: string;
    senderName?: string;
    geocode?: { UGC?: string[] };
  };
}

const toAlert = ({ id, properties: p }: AlertFeature): NwsAlert => ({
  id,
  event: p.event,
  severity: p.severity,
  urgency: p.urgency,
  headline: p.headline ?? p.event,
  description: p.description ?? '',
  onset: p.onset,
  expires: p.expires,
  senderName: p.senderName,
});

/** The feed of active alerts also holds alerts that were replaced, for days. */
const isCurrent = (f: AlertFeature) => f.properties.urgency !== 'Past';

const nwsFetch = (path: string) =>
  fetch(`${API}${path}`, { headers: NWS_HEADERS, signal: AbortSignal.timeout(10000) });

/** Every active alert at a point. `not-covered` means NWS does not forecast there. */
export async function fetchNwsAlertsForPoint(
  lat: number,
  lon: number
): Promise<{ status: NwsAlertStatus; alerts: NwsAlert[] }> {
  const point = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  try {
    return await cache.getOrSet(
      `nws:alerts:${point}`,
      10 * MINUTE,
      async () => {
        const res = await nwsFetch(`/alerts/active?status=actual&point=${point}`);
        if (res.status === 400 && /out of bounds/i.test(await res.clone().text())) {
          return { status: 'not-covered' as const, alerts: [] };
        }
        if (!res.ok) throw new Error(`NWS alerts answered ${res.status}`);
        const { features } = (await res.json()) as { features: AlertFeature[] };
        return { status: 'ok' as const, alerts: byImportance(features.filter(isCurrent).map(toAlert)) };
      },
      // Warnings change quickly, so an old answer is worse than saying the check failed.
      20 * MINUTE
    );
  } catch {
    return { status: 'failed', alerts: [] };
  }
}

const SEVERITY = ['Extreme', 'Severe', 'Moderate', 'Minor'];
const SNOW_EVENT = /winter|snow|blizzard|avalanche|ice storm|squall/i;

/** The NWS passes the alerts of avalanche centers on with an unknown severity. For skiers a warning is the most urgent one. */
function severityOf({ event, severity }: NwsAlert): string {
  if (!/avalanche/i.test(event)) return severity;
  return /warning/i.test(event) ? 'Extreme' : /watch/i.test(event) ? 'Severe' : 'Moderate';
}

/** Most severe first. When they are equal, a warning comes before a watch, and snow before the rest. */
function byImportance(alerts: NwsAlert[]): NwsAlert[] {
  const rank = (a: NwsAlert) =>
    (SEVERITY.indexOf(severityOf(a)) + 5) % 5 * 4 + (/watch/i.test(a.event) ? 2 : 0) + (SNOW_EVENT.test(a.event) ? 0 : 1);
  return [...alerts].sort((a, b) => rank(a) - rank(b));
}

const US_RESORTS = RESORTS.filter((r) => r.country === 'US');
const alertPoint = (r: Resort) => r.mountainPoint ?? r;
const pointKey = (r: Resort) => `${alertPoint(r).lat},${alertPoint(r).lon}`;
type ZonesByPoint = Record<string, string[]>;

/**
 * The NWS forecast zone and county of each US resort. NWS redraws its zones now and then, so they are
 * looked up weekly instead of being written down here.
 */
async function fetchResortZones(): Promise<ZonesByPoint> {
  const loader = (onlyMissing: boolean) => async (previous: ZonesByPoint | null) => {
    const zones: ZonesByPoint = {};
    const queue = [...US_RESORTS];
    const worker = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const key = pointKey(r);
        const known = previous?.[key];
        if (known) zones[key] = known;
        if (known && onlyMissing) continue;
        try {
          const { lat, lon } = alertPoint(r);
          const res = await nwsFetch(`/points/${lat.toFixed(4)},${lon.toFixed(4)}`);
          if (!res.ok) continue;
          const { properties: p } = (await res.json()) as {
            properties: { forecastZone?: string; county?: string };
          };
          const codes = [p.forecastZone, p.county].flatMap((url) => url?.split('/').at(-1) ?? []);
          if (codes.length > 0) zones[key] = codes;
        } catch {
          // Left out, so this resort's alerts count as unchecked and the lookup is tried again.
        }
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    if (Object.keys(zones).length === 0) throw new Error('No NWS zone could be looked up');
    return zones;
  };

  const name = 'nws-zones-v1.json';
  const limits = { freshMs: 7 * DAY, maxStaleMs: 60 * DAY, maxFallbackMs: 365 * DAY };
  const { data } = await persistentCache.getOrRefresh(name, limits, loader(false));
  if (US_RESORTS.every((r) => data[pointKey(r)])) return data;
  return persistentCache.forceRefresh(name, loader(true)).then((s) => s.data, () => data);
}

// Floods are included because they close the roads to a resort.
const SKIER_EVENT = /winter|snow|blizzard|avalanche|wind|cold|ice storm|squall|flood/i;

/** Alerts that matter to skiers, for the resorts inside each alert's own area. */
export function matchAlerts(
  features: AlertFeature[],
  zones: ZonesByPoint,
  resorts: Resort[] = US_RESORTS
): Map<string, NwsAlert[]> {
  const relevant = features.filter((f) => isCurrent(f) && SKIER_EVENT.test(f.properties.event));
  const byResort = new Map<string, NwsAlert[]>();
  for (const r of resorts) {
    const codes = zones[pointKey(r)];
    if (!codes) continue;
    const hits = relevant.filter((f) =>
      // Short warnings name whole counties but draw a smaller polygon, so the polygon decides.
      f.geometry
        ? distanceToAreaKm(alertPoint(r).lat, alertPoint(r).lon, f.geometry) === 0
        : f.properties.geocode?.UGC?.some((code) => codes.includes(code))
    );
    const unique = new Map(hits.map((f) => [f.properties.event, toAlert(f)]));
    byResort.set(r.id, byImportance([...unique.values()]));
  }
  return byResort;
}

/** Active alerts by resort id. A US resort that is not in the map could not be checked. */
export async function fetchResortAlerts(): Promise<Map<string, NwsAlert[]>> {
  try {
    return await cache.getOrSet(
      'nws:resort-alerts',
      15 * MINUTE,
      async () => {
        const states = [...new Set(US_RESORTS.map((r) => r.state))].join(',');
        const [res, zones] = await Promise.all([
          nwsFetch(`/alerts/active?status=actual&area=${states}`),
          fetchResortZones(),
        ]);
        if (!res.ok) throw new Error(`NWS alerts answered ${res.status}`);
        const { features } = (await res.json()) as { features: AlertFeature[] };
        return matchAlerts(features, zones);
      },
      20 * MINUTE
    );
  } catch (err) {
    console.warn('NWS alerts could not be checked:', err instanceof Error ? err.message : err);
    return new Map();
  }
}
