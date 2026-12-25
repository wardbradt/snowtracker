import type {
  AvalancheForecasterBrief,
  HourlyForecastPoint,
  NwsAlert,
  Resort,
  RoadAccessStatus,
} from '../../shared/types.ts';
import { caltransRoadStatus, readCaltransFeed, type CaltransCcEntry, type District } from '../../shared/roadStatus.ts';
import { atMost, cache } from './cache.ts';
import { round1 } from './snowEngine.ts';

// Caltrans refuses connections from many cloud addresses, and which one this server has is chance. The browser
// reads the feed itself when the server has no reading, so the page doesn't wait long for it.
const PATIENCE_MS = 2000;
const RETRY_DELAY_MS = 5 * 60 * 1000;

const fetchDistrict = (district: District): Promise<CaltransCcEntry[]> =>
  atMost(
    PATIENCE_MS,
    cache.getOrSet(
      `road:caltrans-cc:${district}`,
      5 * 60 * 1000,
      () => readCaltransFeed(district, { headers: { 'User-Agent': 'SnowTracker/1.0' }, signal: AbortSignal.timeout(5000) }),
      undefined,
      RETRY_DELAY_MS
    )
  );

function forecastNext12h(hourly: HourlyForecastPoint[], nowIndex: number): RoadAccessStatus['forecast'] {
  // Snowfall is stamped at the end of its hour, so the current stamp is already past.
  const next12 = hourly.slice(nowIndex + 1, nowIndex + 13);
  if (next12.length < 12) return null;
  return {
    snow12hIn: round1(next12.reduce((a, h) => a + h.snowIn, 0)),
    peakSnowRateIn: round1(Math.max(...next12.map((h) => h.snowIn))),
    peakGustMph: Math.round(Math.max(...next12.map((h) => h.windGustMph))),
  };
}

// UDOT has no open feed for SR-210, so this card is a forecast and must never read as live road status.
export function buildLittleCottonwoodRoadStatus(params: {
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  /** Null when they could not be checked. */
  alerts: NwsAlert[] | null;
  avyBrief: AvalancheForecasterBrief | null;
}): RoadAccessStatus {
  const { hourly, nowIndex, alerts, avyBrief } = params;
  const forecast = forecastNext12h(hourly, nowIndex);
  const hasWinterWarning = (alerts ?? []).some((a) => /winter|blizzard|avalanche|snow|\bice\b/i.test(a.event));
  const expired = Boolean(avyBrief?.expiresAt && Date.parse(avyBrief.expiresAt) < Date.now());
  const dangerLevel = avyBrief && !expired && avyBrief.dangerLevel >= 1 ? avyBrief.dangerLevel : null;
  const highAvy = dangerLevel !== null && dangerLevel >= 3;

  let overallStatus: RoadAccessStatus['overallStatus'];
  let severity: RoadAccessStatus['severity'];
  let summary: string;
  if ((forecast && (forecast.peakSnowRateIn >= 1.2 || forecast.snow12hIn >= 8)) || (hasWinterWarning && highAvy)) {
    overallStatus = 'High closure risk';
    severity = 'restricted';
    summary = `${
      highAvy ? 'Heavy snow or a winter alert with elevated avalanche danger' : 'Heavy snow is forecast'
    }. Traction law, avalanche control closures or Interlodge are likely.`;
  } else if ((forecast && (forecast.peakSnowRateIn >= 0.35 || forecast.snow12hIn >= 2.5)) || hasWinterWarning || highAvy) {
    overallStatus = 'Delays possible';
    severity = 'caution';
    // https://cottonwoodcanyons.udot.utah.gov/traction-law/
    summary =
      'Conditions favor slow canyon traffic and UDOT traction law: M+S or 3PMSF tires on 4WD and AWD, 3PMSF tires on 2WD, or traction devices such as chains.';
  } else if (!forecast || dangerLevel === null || alerts === null) {
    overallStatus = 'Risk unknown';
    severity = 'unknown';
    summary = !forecast
      ? 'The forecast needed to estimate canyon road risk is unavailable.'
      : dangerLevel === null
      ? 'Little snow is forecast, but no avalanche rating is available for the slide paths above the road.'
      : 'Little snow is forecast, but NWS alerts could not be checked.';
  } else {
    overallStatus = 'Low forecast risk';
    severity = 'clear';
    summary = 'Little snow is forecast in the canyon over the next 12 hours.';
  }

  return {
    corridorName: 'SR-210 Little Cottonwood Canyon',
    overallStatus,
    severity,
    isLive: false,
    summary: `${summary} This is an estimate, not live road status. Check UDOT before you drive.`,
    coverageNote: null,
    forecast,
    checkpoints: [
      {
        route: 'UAC',
        location: 'Avalanche danger (Salt Lake zone)',
        status: dangerLevel === null ? 'Unknown' : avyBrief!.danger.toUpperCase(),
        description:
          dangerLevel === null
            ? 'No current rating from the Utah Avalanche Center.'
            : avyBrief!.bottomLine?.slice(0, 140) || 'See the Utah Avalanche Center forecast.',
        severity: dangerLevel === null ? 'unknown' : dangerLevel >= 3 ? 'restricted' : dangerLevel === 2 ? 'caution' : 'clear',
      },
    ],
    officialLinks: [
      { label: 'UDOT Cottonwood Canyons', url: 'https://cottonwoodcanyons.udot.utah.gov/' },
      { label: 'UDOT Traffic Cameras', url: 'https://www.udottraffic.utah.gov/' },
    ],
    sourceLabel: 'Forecast estimate from snow, NWS alerts and avalanche danger',
    observedAt: null,
  };
}

export async function fetchRoadAccessForResort(params: {
  resort: Resort;
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  /** Null when they could not be checked. */
  alerts: NwsAlert[] | null;
  avyBrief: AvalancheForecasterBrief | null;
}): Promise<RoadAccessStatus | null> {
  const { resort, hourly, nowIndex, alerts, avyBrief } = params;
  if (resort.id === 'snowbird' || resort.id === 'alta') {
    return buildLittleCottonwoodRoadStatus({ hourly, nowIndex, alerts, avyBrief });
  }
  return caltransRoadStatus(resort.id, forecastNext12h(hourly, nowIndex), fetchDistrict);
}
