import type {
  AspectGuidance,
  AvalancheForecasterBrief,
  FirstChairBrief,
  HourlyForecastPoint,
  LiftZoneWindHold,
  NwsAlert,
  Resort,
  RoadAccessStatus,
  RoadCheckpoint,
  SnotelData,
} from '../../shared/types.ts';
import { cache } from './cache.ts';
import { round1 } from './snowEngine.ts';

function compassFromDeg(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function oppositeCompass(deg: number): string {
  return compassFromDeg((deg + 180) % 360);
}

/**
 * Computes the skier's 5:30 AM First Chair Briefing:
 * Specifically tracks 4:00 PM -> 8:00 AM overnight refill + 9:00 AM first-chair conditions.
 */
export function computeFirstChairBrief(params: {
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  resort: Resort;
  snotel: SnotelData | null;
}): FirstChairBrief {
  const { hourly, nowIndex, resort, snotel } = params;
  const current = hourly[nowIndex] ?? hourly[0];
  const currentHour = Number(current.time.slice(11, 13));

  // Find next 9:00 AM (today if before 9 AM, else tomorrow 9 AM)
  let firstChairIdx = nowIndex;
  for (let i = nowIndex; i < Math.min(hourly.length, nowIndex + 36); i++) {
    const h = Number(hourly[i].time.slice(11, 13));
    if (h === 9 && (i > nowIndex || currentHour < 9)) {
      firstChairIdx = i;
      break;
    }
  }
  const fc = hourly[firstChairIdx] ?? current;
  const isToday = fc.time.slice(0, 10) === current.time.slice(0, 10);

  // Overnight window: 4 PM (16:00) prior to firstChairIdx through 8 AM (08:00)
  const start4pmIdx = Math.max(0, firstChairIdx - 17);
  const end8amIdx = Math.max(start4pmIdx, firstChairIdx - 1);
  let overnightSnow = 0;
  for (let i = start4pmIdx; i <= end8amIdx; i++) {
    overnightSnow += hourly[i]?.snowIn ?? 0;
  }
  overnightSnow = round1(overnightSnow);

  let visibilityLabel: FirstChairBrief['visibilityLabel'] = 'Partly Cloudy';
  if (fc.snowIn >= 0.2 || fc.weatherCode >= 71) visibilityLabel = 'Storm / Low Vis';
  else if (fc.cloudCoverPct >= 80) visibilityLabel = 'Flat Light / Overcast';
  else if (fc.cloudCoverPct <= 30) visibilityLabel = 'Bluebird / Clear';

  let verdict: FirstChairBrief['verdict'] = 'Cruiser / Groomer Day';
  let verdictColor = '#60a5fa';
  let summary = '';

  if (fc.snowLevelFt > resort.midElevationFt + 400 && fc.rainIn > 0.02) {
    verdict = 'Warm / Watch Snow Line';
    verdictColor = '#f97316';
    summary = `Snow line near ${fc.snowLevelFt.toLocaleString()} ft — stay high above mid-mountain for best snow.`;
  } else if (overnightSnow >= 6 && fc.windGustMph < 45) {
    verdict = 'Powder Alert — Early Alarm';
    verdictColor = '#22d3ee';
    summary = `${overnightSnow}" overnight refill expected by 8 AM with ${Math.round(fc.tempF)}°F temps at first chair.`;
  } else if (fc.windGustMph >= 45 || (overnightSnow >= 4 && fc.windGustMph >= 38)) {
    verdict = 'Storm Skiing / Wind Watch';
    verdictColor = '#eab308';
    summary = `Gusty morning (${Math.round(fc.windGustMph)} mph gusts) with ${overnightSnow}" overnight — expect upper lift delays and stick to tree runs.`;
  } else if (overnightSnow >= 2) {
    verdict = 'Great Refill Day';
    verdictColor = '#38bdf8';
    summary = `Fresh ${overnightSnow}" soft surface overnight; ${visibilityLabel.toLowerCase()} with ${Math.round(fc.tempF)}°F at 9 AM.`;
  } else {
    summary = `Dry overnight (${overnightSnow}"), ${visibilityLabel.toLowerCase()}, ${Math.round(fc.tempF)}°F and ${Math.round(fc.windMph)} mph winds at first chair.`;
  }

  return {
    targetLabel: isToday ? 'Today · 9:00 AM' : 'Tomorrow · 9:00 AM',
    overnightWindowLabel: '4 PM → 8 AM',
    overnightForecastSnowIn: overnightSnow,
    overnightActualSnotelIn: snotel?.overnightGainIn ?? null,
    firstChairTempF: Math.round(fc.tempF),
    firstChairWindMph: Math.round(fc.windMph),
    firstChairGustMph: Math.round(fc.windGustMph),
    firstChairSnowLevelFt: fc.snowLevelFt,
    visibilityLabel,
    verdict,
    verdictColor,
    summary,
  };
}

interface LiftZoneSpec {
  zoneName: string;
  elevationFt: number;
  lifts: string;
  holdThresholdMph: number;
  elevationScale: number; // Wind multiplier relative to queried elevation
}

function getLiftZonesForResort(resort: Resort): LiftZoneSpec[] {
  if (resort.id === 'snowbird') {
    return [
      {
        zoneName: 'Hidden Peak & Aerial Tram',
        elevationFt: 11000,
        lifts: 'Aerial Tram, Little Cloud',
        holdThresholdMph: 45,
        elevationScale: 1.25,
      },
      {
        zoneName: 'Mineral Basin & Baldy',
        elevationFt: 10500,
        lifts: 'Mineral Basin Express, Baldy Express',
        holdThresholdMph: 48,
        elevationScale: 1.15,
      },
      {
        zoneName: 'Peruvian & Gad 2',
        elevationFt: 9600,
        lifts: 'Peruvian Express, Gad 2',
        holdThresholdMph: 52,
        elevationScale: 1.0,
      },
      {
        zoneName: 'Lower Protected (Creekside)',
        elevationFt: 8200,
        lifts: 'Gadzoom, Wilbere, Mid-Gad',
        holdThresholdMph: 58,
        elevationScale: 0.72,
      },
    ];
  }

  if (resort.id === 'palisades-tahoe') {
    return [
      {
        zoneName: 'Upper Ridge (Siberia & Granite)',
        elevationFt: 8900,
        lifts: 'Siberia Express, Granite Chief, Summit (Alpine)',
        holdThresholdMph: 42,
        elevationScale: 1.28,
      },
      {
        zoneName: 'KT-22 & Headwall',
        elevationFt: 8200,
        lifts: 'KT-22 Express, Headwall, Gold Coast Funitel',
        holdThresholdMph: 46,
        elevationScale: 1.12,
      },
      {
        zoneName: 'Base-to-Base Gondola',
        elevationFt: 8000,
        lifts: 'Base to Base Gondola (Olympic ↔ Alpine)',
        holdThresholdMph: 40,
        elevationScale: 1.1,
      },
      {
        zoneName: 'Lower Protected (Olympic Valley)',
        elevationFt: 6700,
        lifts: 'Red Dog, Resort Chair, Treeline Cirque',
        holdThresholdMph: 55,
        elevationScale: 0.72,
      },
    ];
  }

  return [
    {
      zoneName: 'Summit & Exposed Bowls',
      elevationFt: resort.summitElevationFt,
      lifts: 'Upper summit & ridge lifts',
      holdThresholdMph: 45,
      elevationScale: 1.22,
    },
    {
      zoneName: 'Mid-Mountain',
      elevationFt: resort.midElevationFt,
      lifts: 'Main mid-mountain chairs',
      holdThresholdMph: 50,
      elevationScale: 1.0,
    },
    {
      zoneName: 'Lower Protected / Base',
      elevationFt: resort.baseElevationFt,
      lifts: 'Base & sheltered tree chairs',
      holdThresholdMph: 58,
      elevationScale: 0.72,
    },
  ];
}

export function computeLiftWindHolds(params: {
  resort: Resort;
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  queriedElevationFt: number;
}): LiftZoneWindHold[] {
  const { resort, hourly, nowIndex, queriedElevationFt } = params;
  const zones = getLiftZonesForResort(resort);
  const next24 = hourly.slice(nowIndex, nowIndex + 24);
  const next12 = hourly.slice(nowIndex, nowIndex + 12);
  const cur = next24[0] ?? hourly[0];

  // Normalize multiplier if user already queried summit or base
  const midRatio = resort.midElevationFt / Math.max(1000, queriedElevationFt);
  const baseFactor = Math.max(0.82, Math.min(1.18, midRatio));

  const classify = (gust: number, threshold: number): 'Low' | 'Elevated' | 'Likely Hold' => {
    if (gust >= threshold) return 'Likely Hold';
    if (gust >= threshold * 0.78) return 'Elevated';
    return 'Low';
  };

  return zones.map((z) => {
    const scale = z.elevationScale * baseFactor;
    const curGust = Math.round(cur.windGustMph * scale);
    const max12 = Math.round(
      Math.max(...next12.map((h) => h.windGustMph * scale), curGust)
    );
    const max24 = Math.round(
      Math.max(...next24.map((h) => h.windGustMph * scale), curGust)
    );

    const currentRisk = classify(curGust, z.holdThresholdMph);
    const next12hRisk = classify(max12, z.holdThresholdMph);

    let clearingWindow = 'Winds favorable all day';
    if (next12hRisk !== 'Low') {
      const clearPt = next24.find(
        (h, idx) => idx > 1 && h.windGustMph * scale < z.holdThresholdMph * 0.75
      );
      if (clearPt) {
        const hr = Number(clearPt.time.slice(11, 13));
        const label = hr === 0 ? '12 AM' : hr === 12 ? '12 PM' : hr > 12 ? `${hr - 12} PM` : `${hr} AM`;
        clearingWindow = `Gusts ease below threshold around ${label}`;
      } else {
        clearingWindow = 'Elevated ridge gusts persist through next 24h';
      }
    }

    return {
      zoneName: z.zoneName,
      elevationFt: z.elevationFt,
      lifts: z.lifts,
      currentRisk,
      next12hRisk,
      peakGust24hMph: max24,
      holdThresholdMph: z.holdThresholdMph,
      clearingWindow,
    };
  });
}

export function computeAspectGuidance(params: {
  resort: Resort;
  hourly: HourlyForecastPoint[];
  nowIndex: number;
}): AspectGuidance {
  const { resort, hourly, nowIndex } = params;
  const slice = hourly.slice(nowIndex, nowIndex + 36);
  const snowyHours = slice.filter((h) => h.snowIn >= 0.05);
  const target = snowyHours.length > 0 ? snowyHours : slice.slice(0, 12);

  // Average wind vector
  let sinSum = 0;
  let cosSum = 0;
  let maxTemp = -99;
  let minTemp = 99;
  let avgSnowLvl = 0;
  for (const h of target) {
    const rad = (h.windDirDeg * Math.PI) / 180;
    sinSum += Math.sin(rad);
    cosSum += Math.cos(rad);
    if (h.tempF > maxTemp) maxTemp = h.tempF;
    if (h.tempF < minTemp) minTemp = h.tempF;
    avgSnowLvl += h.snowLevelFt;
  }
  const avgDeg = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
  avgSnowLvl = Math.round(avgSnowLvl / Math.max(1, target.length));

  const prevailingWindDir = compassFromDeg(avgDeg);
  const loadedAspects = oppositeCompass(avgDeg);
  const scouredAspects = prevailingWindDir;

  let snowLineStatus: AspectGuidance['snowLineStatus'] = 'All Mountain Snow';
  if (avgSnowLvl > resort.midElevationFt + 300) {
    snowLineStatus = 'Summit Only / Base Rain';
  } else if (avgSnowLvl > resort.baseElevationFt + 300) {
    snowLineStatus = 'Mid-to-Summit Snow';
  }

  let surfaceNote: string;
  if (snowyHours.length >= 4 && maxTemp <= 31) {
    surfaceNote = `Cold storm winds from the ${prevailingWindDir} will fill in leeward ${loadedAspects}-facing bowls & chutes with soft drifts.`;
  } else if (maxTemp >= 36 && minTemp <= 28) {
    surfaceNote = `Diurnal freeze-thaw cycle (${Math.round(minTemp)}°–${Math.round(maxTemp)}°F): firm/crusty early on S/SE slopes; follow the sun mid-morning or stay on N-facing chalk.`;
  } else if (maxTemp >= 35) {
    surfaceNote = `Mild temps near ${Math.round(maxTemp)}°F — higher N/NE aspects preserve the driest snow.`;
  } else {
    surfaceNote = `Cold winter snowpack holds well across all aspects; sheltered ${loadedAspects} trees stay softest.`;
  }

  return {
    prevailingWindDir,
    loadedAspects,
    scouredAspects,
    surfaceNote,
    snowLineStatus,
  };
}

interface CaltransCcEntry {
  cc?: {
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

async function fetchCaltransTahoeRoadStatus(
  hourly: HourlyForecastPoint[],
  nowIndex: number
): Promise<RoadAccessStatus> {
  const keyCheckpoints = await cache.getOrSet(
    'road:caltrans-d3-tahoe',
    5 * 60 * 1000,
    async (): Promise<{ checkpoints: RoadCheckpoint[]; updatedAt: string }> => {
      try {
        const res = await fetch('https://cwwp2.dot.ca.gov/data/d3/cc/ccStatusD03.json', {
          headers: { 'User-Agent': 'SnowTracker/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return { checkpoints: [], updatedAt: new Date().toISOString() };
        const json = (await res.json()) as { data?: CaltransCcEntry[] };
        const entries = json.data ?? [];

        const interestingNames = [
          { route: 'SR-89', match: /Olympic Valley/i, label: 'SR-89 · Olympic Valley (Palisades)' },
          { route: 'SR-89', match: /Tahoe City/i, label: 'SR-89 · Tahoe City' },
          { route: 'I-80', match: /DLI|Donner Lake/i, label: 'I-80 · Donner Lake Interchange' },
          { route: 'I-80', match: /Kingvale/i, label: 'I-80 · Kingvale (Donner Summit W)' },
          { route: 'I-80', match: /Truckee/i, label: 'I-80 · Truckee' },
        ];

        const checkpoints: RoadCheckpoint[] = [];
        let latestTs = new Date().toISOString();

        for (const target of interestingNames) {
          const found = entries.find(
            (e) =>
              e.cc?.location?.route === target.route &&
              target.match.test(e.cc?.location?.locationName ?? '')
          );
          if (found?.cc) {
            const st = found.cc.statusData?.status ?? 'R-0';
            const desc = found.cc.statusData?.statusDescription ?? 'No chain controls';
            const severity: RoadCheckpoint['severity'] =
              st === 'R-0' ? 'clear' : st === 'R-1' ? 'caution' : 'restricted';
            if (found.cc.recordTimestamp?.recordDate && found.cc.recordTimestamp?.recordTime) {
              latestTs = `${found.cc.recordTimestamp.recordDate} ${found.cc.recordTimestamp.recordTime} PT`;
            }
            checkpoints.push({
              route: target.route,
              location: target.label,
              direction: found.cc.location?.direction,
              status: st,
              description: desc,
              severity,
            });
          }
        }
        return { checkpoints, updatedAt: latestTs };
      } catch {
        return { checkpoints: [], updatedAt: new Date().toISOString() };
      }
    }
  );

  const next12 = hourly.slice(nowIndex, nowIndex + 12);
  const peakSnowRate = Math.max(...next12.map((h) => h.snowIn), 0);
  const hasRestricted = keyCheckpoints.checkpoints.some((c) => c.severity === 'restricted');
  const hasCaution = keyCheckpoints.checkpoints.some((c) => c.severity === 'caution');

  let overallStatus: RoadAccessStatus['overallStatus'] = 'Clear / Normal';
  let severity: RoadAccessStatus['severity'] = 'clear';
  let summary = 'Live Caltrans sensors show R-0 (no active chain controls) on I-80 Donner Pass and SR-89 Olympic Valley.';

  if (hasRestricted) {
    overallStatus = 'High Closure / Delay Risk';
    severity = 'restricted';
    summary = 'Active R-2/R-3 chain controls or hold reported by Caltrans on I-80 / SR-89. Carry chains & expect Donner Pass delays.';
  } else if (hasCaution || peakSnowRate >= 0.8) {
    overallStatus = 'Traction / Chain Controls';
    severity = 'caution';
    summary = hasCaution
      ? 'Caltrans R-1 chain requirements active on Tahoe approaches.'
      : `Currently R-0, but forecast snowfall rates up to ${peakSnowRate.toFixed(1)}"/hr over the next 12h make I-80 Donner Pass chain controls likely.`;
  }

  return {
    corridorName: 'I-80 Donner Pass & CA-89 Olympic Valley',
    overallStatus,
    severity,
    summary,
    checkpoints: keyCheckpoints.checkpoints,
    officialLinks: [
      { label: 'Caltrans QuickMap Live Cams', url: 'https://quickmap.dot.ca.gov/' },
      { label: 'Palisades Mountain Cams', url: 'https://www.palisadestahoe.com/mountain-information/webcams' },
      { label: 'CHP Truckee Traffic', url: 'https://cad.chp.ca.gov/' },
    ],
    sourceLabel: 'Live Caltrans District 3 Chain Control Feed',
    updatedAt: keyCheckpoints.updatedAt,
  };
}

function buildLittleCottonwoodRoadStatus(params: {
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  alerts: NwsAlert[];
  avyBrief: AvalancheForecasterBrief | null;
}): RoadAccessStatus {
  const { hourly, nowIndex, alerts, avyBrief } = params;
  const next12 = hourly.slice(nowIndex, nowIndex + 12);
  const snow12h = round1(next12.reduce((a, h) => a + h.snowIn, 0));
  const peakRate = Math.max(...next12.map((h) => h.snowIn), 0);
  const peakGust = Math.max(...next12.map((h) => h.windGustMph), 0);
  const hasWinterWarning = alerts.some((a) => /winter storm|blizzard|avalanche/i.test(a.event));
  const highAvy = (avyBrief?.dangerLevel ?? 0) >= 3;

  let overallStatus: RoadAccessStatus['overallStatus'] = 'Clear / Normal';
  let severity: RoadAccessStatus['severity'] = 'clear';
  let summary = 'Low storm intensity in Little Cottonwood Canyon — normal SR-210 travel expected (always verify UDOT traction law before departing).';

  if (peakRate >= 1.2 || snow12h >= 8 || (hasWinterWarning && highAvy)) {
    overallStatus = 'High Closure / Delay Risk';
    severity = 'restricted';
    summary = `Heavy canyon snow rates (up to ${peakRate.toFixed(1)}"/hr, ${snow12h}" / 12h) + ${
      highAvy ? 'elevated UAC avy danger' : 'winter storm conditions'
    }. High risk of UDOT traction law, avalanche mitigation closure, or Interlodge.`;
  } else if (peakRate >= 0.35 || snow12h >= 2.5 || alerts.length > 0) {
    overallStatus = 'Traction / Chain Controls';
    severity = 'caution';
    summary = `Snow accumulating in LCC (${snow12h}" next 12h). Expect UDOT Traction Law (4WD/AWD w/ M+S or 3PMSF tires) and red-snake canyon delays.`;
  }

  const checkpoints: RoadCheckpoint[] = [
    {
      route: 'SR-210',
      location: 'Little Cottonwood Canyon Mouth → Snowbird',
      status: severity === 'clear' ? 'Standard' : severity === 'caution' ? 'Traction Risk' : 'Closure Risk',
      description: `Next 12h forecast: ${snow12h}" snow (peak ${peakRate.toFixed(1)}"/hr), ridge gusts ${Math.round(peakGust)} mph.`,
      severity,
    },
    {
      route: 'UAC',
      location: 'Canyon Slide Path Hazard (Salt Lake Zone)',
      status: avyBrief ? avyBrief.danger.toUpperCase() : 'Check UAC',
      description: avyBrief?.bottomLine?.slice(0, 140) || 'Check UDOT Cottonwood Canyons for live avalanche mitigation updates.',
      severity: (avyBrief?.dangerLevel ?? 0) >= 3 ? 'restricted' : (avyBrief?.dangerLevel ?? 0) === 2 ? 'caution' : 'clear',
    },
  ];

  return {
    corridorName: 'SR-210 Little Cottonwood Canyon (LCC)',
    overallStatus,
    severity,
    summary,
    checkpoints,
    officialLinks: [
      { label: 'UDOT Cottonwood Canyons Live', url: 'https://cottonwoodcanyons.udot.utah.gov/' },
      { label: 'UDOT SR-210 Cameras', url: 'https://www.udottraffic.utah.gov/' },
      { label: 'Snowbird Live Cams', url: 'https://www.snowbird.com/the-mountain/mountain-report/webcams/' },
    ],
    sourceLabel: 'APEX Canyon Risk Model (NWS + UAC + Snow Rate)',
    updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
}

export async function fetchRoadAccessForResort(params: {
  resort: Resort;
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  alerts: NwsAlert[];
  avyBrief: AvalancheForecasterBrief | null;
}): Promise<RoadAccessStatus | null> {
  const { resort, hourly, nowIndex, alerts, avyBrief } = params;
  if (resort.region === 'tahoe-sierra') {
    return fetchCaltransTahoeRoadStatus(hourly, nowIndex);
  }
  if (resort.id === 'snowbird' || resort.id === 'alta') {
    return buildLittleCottonwoodRoadStatus({ hourly, nowIndex, alerts, avyBrief });
  }
  return null;
}
