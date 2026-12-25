import type {
  AvalancheForecasterBrief,
  HourlyForecastPoint,
  NwsAlert,
  Resort,
  RoadAccessStatus,
  RoadCheckpoint,
} from '../../shared/types.ts';
import { MAX_ROAD_STATUS_AGE_MS } from '../../shared/roadStatus.ts';
import { cache } from './cache.ts';
import { round1 } from './snowEngine.ts';

export interface CaltransCcEntry {
  cc?: {
    inService?: string;
    recordTimestamp?: { recordDate?: string; recordTime?: string };
    location?: {
      route?: string;
      locationName?: string;
      direction?: string;
    };
    statusData?: {
      status?: string;
      statusDescription?: string;
    };
  };
}

type District = 'd3' | 'd9' | 'd10';

interface CheckpointSpec {
  district: District;
  route: string;
  match: RegExp;
  label: string;
}

interface CorridorSpec {
  corridorName: string;
  checkpoints: CheckpointSpec[];
  /** Approaches this feed does not cover. */
  coverageNote?: string;
  links: { label: string; url: string }[];
}

const QUICKMAP = { label: 'Caltrans QuickMap', url: 'https://quickmap.dot.ca.gov/' };

// Every resort lists the roads that actually reach it. A resort without an entry gets no road card.
const CALTRANS_CORRIDORS: Record<string, CorridorSpec> = {
  'palisades-tahoe': {
    corridorName: 'I-80 Donner Pass & SR-89 to Olympic Valley',
    checkpoints: [
      { district: 'd3', route: 'I-80', match: /^Kingvale/i, label: 'I-80 · Kingvale (west of Donner Summit)' },
      { district: 'd3', route: 'I-80', match: /Donner Lake Interchange/i, label: 'I-80 · Donner Lake Interchange' },
      { district: 'd3', route: 'I-80', match: /^Truckee/i, label: 'I-80 · Truckee' },
      { district: 'd3', route: 'SR-89', match: /^Olympic Valley/i, label: 'SR-89 · Olympic Valley' },
      { district: 'd3', route: 'SR-89', match: /^Tahoe City/i, label: 'SR-89 · Tahoe City' },
    ],
    links: [
      QUICKMAP,
      { label: 'Palisades Mountain Cams', url: 'https://www.palisadestahoe.com/mountain-information/webcams' },
      { label: 'CHP Traffic Incidents', url: 'https://cad.chp.ca.gov/' },
    ],
  },
  heavenly: {
    corridorName: 'US-50 Echo Summit & SR-89 Luther Pass',
    checkpoints: [
      { district: 'd3', route: 'US-50', match: /^Strawberry/i, label: 'US-50 · Strawberry' },
      { district: 'd3', route: 'US-50', match: /^Twin Bridges/i, label: 'US-50 · Twin Bridges (west of Echo Summit)' },
      { district: 'd3', route: 'US-50', match: /^Meyers/i, label: 'US-50 · Meyers' },
      { district: 'd3', route: 'SR-89', match: /^Luther Pass/i, label: 'SR-89 · Luther Pass' },
    ],
    coverageNote:
      'Nevada approaches (US-50 Spooner Summit and SR-207 Kingsbury Grade) are not in this feed. Check NV Roads.',
    links: [
      QUICKMAP,
      { label: 'NV Roads', url: 'https://www.nvroads.com/' },
      { label: 'CHP Traffic Incidents', url: 'https://cad.chp.ca.gov/' },
    ],
  },
  kirkwood: {
    corridorName: 'SR-88 Carson Spur & Carson Pass',
    checkpoints: [
      { district: 'd10', route: 'SR-88', match: /^Silver Lake/i, label: 'SR-88 · Silver Lake' },
      { district: 'd10', route: 'SR-88', match: /Carson Spur/i, label: 'SR-88 · Carson Spur' },
      { district: 'd10', route: 'SR-88', match: /^Kirkwood(?!.*Carson Spur)/i, label: 'SR-88 · Kirkwood' },
      { district: 'd10', route: 'SR-88', match: /Carson Pass/i, label: 'SR-88 · Carson Pass' },
    ],
    links: [QUICKMAP, { label: 'CHP Traffic Incidents', url: 'https://cad.chp.ca.gov/' }],
  },
  mammoth: {
    corridorName: 'SR-203 & US-395 to Mammoth Lakes',
    checkpoints: [
      { district: 'd9', route: 'SR-203', match: /Main Lodge/i, label: 'SR-203 · Main Lodge' },
      { district: 'd9', route: 'SR-203', match: /^Old Mammoth/i, label: 'SR-203 · Old Mammoth Rd' },
      { district: 'd9', route: 'US-395', match: /^Jct\. 203/i, label: 'US-395 · SR-203 junction' },
      { district: 'd9', route: 'US-395', match: /^Crestview/i, label: 'US-395 · Crestview (north)' },
      { district: 'd9', route: 'US-395', match: /^Toms Place/i, label: 'US-395 · Toms Place (south)' },
    ],
    links: [QUICKMAP, { label: 'CHP Traffic Incidents', url: 'https://cad.chp.ca.gov/' }],
  },
};

async function fetchDistrict(district: District): Promise<CaltransCcEntry[]> {
  const num = district.slice(1).padStart(2, '0');
  return cache.getOrSet(`road:caltrans-cc:${district}`, 5 * 60 * 1000, async () => {
    const res = await fetch(`https://cwwp2.dot.ca.gov/data/${district}/cc/ccStatusD${num}.json`, {
      headers: { 'User-Agent': 'SnowTracker/1.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Caltrans ${district} ${res.status}`);
    const json = (await res.json()) as { data?: CaltransCcEntry[] };
    if (!json.data?.length) throw new Error(`Caltrans ${district} returned no checkpoints`);
    return json.data;
  });
}

/** Caltrans stamps records in Pacific wall-clock time without an offset. */
export function pacificToEpoch(date?: string, time?: string): number | null {
  if (!date || !time) return null;
  for (const offset of ['-08:00', '-07:00']) {
    const ms = Date.parse(`${date}T${time}${offset}`);
    if (!Number.isFinite(ms)) return null;
    const wall = new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' });
    if (wall === time) return ms;
  }
  return null;
}

const SEVERITY_RANK = { clear: 0, unknown: 1, caution: 2, restricted: 3 } as const;

function worst<T extends { severity: RoadCheckpoint['severity'] }>(items: T[]): T | undefined {
  return items.reduce<T | undefined>(
    (a, b) => (a && SEVERITY_RANK[a.severity] >= SEVERITY_RANK[b.severity] ? a : b),
    undefined
  );
}

function readEntry(entry: CaltransCcEntry, now: number): Pick<RoadCheckpoint, 'status' | 'description' | 'severity'> {
  const unknown = (description: string) => ({ status: 'Unknown', description, severity: 'unknown' as const });
  const cc = entry.cc;
  const recorded = pacificToEpoch(cc?.recordTimestamp?.recordDate, cc?.recordTimestamp?.recordTime);
  if (cc?.inService !== 'true') return unknown('Checkpoint is out of service.');
  if (recorded === null || now - recorded > MAX_ROAD_STATUS_AGE_MS) return unknown('Latest reading is out of date.');
  const status = cc.statusData?.status?.trim();
  if (!status) return unknown('Caltrans has not reported a status here.');
  const severity = status === 'R-0' ? 'clear' : status === 'R-1' ? 'caution' : 'restricted';
  return { status, severity, description: cc.statusData?.statusDescription?.trim() || status };
}

export function summarizeCorridor(
  corridor: CorridorSpec,
  feeds: Partial<Record<District, CaltransCcEntry[]>>,
  now: number
): { checkpoints: RoadCheckpoint[]; observedAt: string | null } {
  let oldest: number | null = null;
  const checkpoints = corridor.checkpoints.map((spec): RoadCheckpoint => {
    const base = { route: spec.route, location: spec.label };
    const feed = feeds[spec.district];
    if (!feed) {
      return { ...base, status: 'Unknown', description: 'Caltrans feed is unavailable.', severity: 'unknown' };
    }
    const entries = feed.filter(
      (e) => e.cc?.location?.route === spec.route && spec.match.test(e.cc?.location?.locationName ?? '')
    );
    // One place has a sensor per direction and vehicle class. Show the most restrictive one.
    const readings = entries.map((e) => ({ ...readEntry(e, now), entry: e }));
    const reading = worst(readings);
    if (!reading) {
      return { ...base, status: 'Unknown', description: 'Not in the current Caltrans feed.', severity: 'unknown' };
    }
    for (const { entry, severity } of readings) {
      if (severity === 'unknown') continue;
      const t = pacificToEpoch(entry.cc?.recordTimestamp?.recordDate, entry.cc?.recordTimestamp?.recordTime);
      if (t !== null && (oldest === null || t < oldest)) oldest = t;
    }
    return { ...base, status: reading.status, description: reading.description, severity: reading.severity };
  });
  return { checkpoints, observedAt: oldest === null ? null : new Date(oldest).toISOString() };
}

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

export async function fetchCaltransRoadStatus(
  corridor: CorridorSpec,
  hourly: HourlyForecastPoint[],
  nowIndex: number,
  now = Date.now()
): Promise<RoadAccessStatus> {
  const districts = [...new Set(corridor.checkpoints.map((c) => c.district))];
  const feeds: Partial<Record<District, CaltransCcEntry[]>> = {};
  await Promise.all(
    districts.map(async (d) => {
      try {
        feeds[d] = await fetchDistrict(d);
      } catch (err) {
        console.warn('Chain control feed failed:', err instanceof Error ? err.message : err);
      }
    })
  );
  const { checkpoints, observedAt } = summarizeCorridor(corridor, feeds, now);
  const forecast = forecastNext12h(hourly, nowIndex);
  const top = worst(checkpoints)?.severity ?? 'unknown';
  const unknownCount = checkpoints.filter((c) => c.severity === 'unknown').length;
  const at = (severity: RoadCheckpoint['severity']) =>
    checkpoints.filter((c) => c.severity === severity).map((c) => `${c.location} (${c.status})`).join(', ');

  let overallStatus: RoadAccessStatus['overallStatus'];
  let severity: RoadAccessStatus['severity'] = top;
  let summary: string;
  if (top === 'restricted') {
    overallStatus = 'Restricted or closed';
    summary = `Caltrans reports R-2 or stricter controls, or a closure: ${at('restricted')}.`;
  } else if (top === 'caution') {
    overallStatus = 'Chain controls active';
    summary = `Caltrans reports R-1 controls: ${at('caution')}.`;
  } else if (top === 'unknown') {
    overallStatus = 'Status unknown';
    summary =
      unknownCount === checkpoints.length
        ? 'Live chain control status is unavailable. Check QuickMap before you drive.'
        : `No current status for ${at('unknown').replaceAll(' (Unknown)', '')}. The other checkpoints report no controls. Check QuickMap before you drive.`;
  } else if (forecast && forecast.peakSnowRateIn >= 0.8) {
    overallStatus = 'Chain controls possible';
    severity = 'caution';
    summary = 'No chain controls are reported now. Heavy snow is forecast at the elevation below in the next 12 hours, so controls are likely.';
  } else {
    overallStatus = 'No chain controls';
    summary = `Caltrans reports no chain controls at these ${checkpoints.length} checkpoints.`;
  }
  if (unknownCount > 0 && (top === 'restricted' || top === 'caution')) {
    summary += ` ${unknownCount} of ${checkpoints.length} checkpoints have no current status.`;
  }

  return {
    corridorName: corridor.corridorName,
    overallStatus,
    severity,
    isLive: true,
    summary,
    coverageNote: corridor.coverageNote ?? null,
    forecast,
    checkpoints,
    officialLinks: corridor.links,
    sourceLabel: 'Caltrans chain control feed',
    observedAt,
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
  const corridor = CALTRANS_CORRIDORS[resort.id];
  if (corridor) return fetchCaltransRoadStatus(corridor, hourly, nowIndex);
  if (resort.id === 'snowbird' || resort.id === 'alta') {
    return buildLittleCottonwoodRoadStatus({ hourly, nowIndex, alerts, avyBrief });
  }
  return null;
}
