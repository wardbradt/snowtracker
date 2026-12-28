export type RegionId =
  | 'utah'
  | 'colorado'
  | 'tahoe-sierra'
  | 'northern-rockies'
  | 'pnw'
  | 'southwest'
  | 'northeast'
  | 'mid-atlantic'
  | 'midwest'
  | 'southern-california'
  | 'canada-alaska'
  | 'europe'
  | 'japan';

export type CountryCode =
  | 'US'
  | 'CA'
  | 'FR'
  | 'CH'
  | 'AT'
  | 'IT'
  | 'AD'
  | 'DE'
  | 'NO'
  | 'SE'
  | 'ES'
  | 'JP'
  | (string & {});

export type UnitSystem = 'imperial' | 'metric';

export type PassType = 'Ikon' | 'Epic' | 'Indy' | 'Independent';

export type ElevationBand = 'base' | 'mid' | 'summit';

export type WeatherModelId =
  | 'ncep_nbm_conus'
  | 'ecmwf_ifs'
  | 'ecmwf_aifs025_single'
  | 'gfs_seamless'
  | 'gem_seamless'
  | 'icon_seamless'
  | 'meteoswiss_icon_seamless'
  | 'meteofrance_seamless'
  | 'jma_seamless';

export interface SnotelStationRef {
  triplet: string;
  name: string;
  elevationFt: number;
  distanceMi: number;
}

export interface Resort {
  id: string;
  name: string;
  searchAliases?: string[];
  state: string;
  country: CountryCode;
  region: RegionId;
  regionLabel: string;
  pass: PassType;
  lat: number;
  lon: number;
  /** Among the lifts, for resorts whose lat/lon lies in the valley, where other weather alerts and avalanche areas apply. */
  mountainPoint?: { lat: number; lon: number };
  baseElevationFt: number;
  midElevationFt: number;
  summitElevationFt: number;
  verticalFt: number;
  nwsOffice?: string;
  snotel?: SnotelStationRef;
  secondarySnotels?: SnotelStationRef[];
  eawsRegionId?: string;
  avyFallback?: {
    centerName: string;
    zoneName: string;
    link: string;
  };
  webcamUrl?: string;
  isCustom?: boolean;
}

export interface PowderQuality {
  score: number; // 0-100
  label:
    | 'Blower Pow'
    | 'Cold Dry Powder'
    | 'Creamy Powder'
    | 'Dense / Sierra Cement'
    | 'Wind-Affected'
    | 'Wet / Mixed'
    | 'Rain / No Snow'
    | 'Dry / No Snow'
    | 'Little New Snow';
  color: string;
  avgSlr: number;
  summary: string;
}

export interface HourlyForecastPoint {
  time: string;
  tempF: number;
  feelsLikeF: number;
  wetBulbF: number;
  precipIn: number;
  precipProbPct: number | null;
  snowIn: number; // APEX wet-bulb Kuchera SLR-adjusted snow
  rawModelSnowIn: number;
  rainIn: number;
  slr: number;
  windMph: number;
  /** The strongest gust of any model. */
  windGustMph: number;
  /** Halfway between that and the weighted mean, the closest to measured daily peaks. See docs/auto-improve.md. */
  windGustLikelyMph: number;
  windDirDeg: number | null;
  freezingLevelFt: number;
  snowLevelFt: number;
  cloudCoverPct: number | null;
  humidityPct: number;
  weatherCode: number | null;
  cumulativeSnowIn: number;
}

export interface EnsembleDayProbability {
  date: string;
  dayName: string;
  memberCount: number;
  meanIn: number;
  p10In: number;
  p50In: number;
  p90In: number;
  chanceSnowPct: number; // >= 0.2"
  chance2InPct: number; // >= 2"
  chance6InPct: number; // >= 6"
  chance12InPct: number; // >= 12"
}

export interface EnsembleStormOdds {
  meanIn: number;
  p10In: number;
  p50In: number;
  p90In: number;
  chance2InPct: number;
  chance6InPct: number;
  chance12InPct: number;
  chance24InPct: number;
}

export interface EnsembleSummary {
  memberCount: number;
  next5d: EnsembleStormOdds;
  next10d: EnsembleStormOdds;
}

export interface ElevationBandSummary {
  band: ElevationBand;
  label: string;
  elevationFt: number;
  tempNowF: number;
  wetBulbNowF: number;
  snow5dIn: number | null;
  snow10dIn: number | null;
  snow15dIn: number | null;
}

/** How closely the models agree. Null when fewer than two models cover the period. */
export type Confidence = 'High' | 'Medium' | 'Low';

export interface DailyForecastPoint {
  date: string;
  dayName: string;
  snowIn: number; // APEX Blend
  /** Lowest and highest model. Null when fewer than two models cover the day. */
  snowMinIn: number | null;
  snowMaxIn: number | null;
  /** The four parts of the calendar day add up to `snowIn`. Its night is split at midnight. */
  earlySnowIn: number; // midnight to 6 AM
  amSnowIn: number;
  pmSnowIn: number;
  eveningSnowIn: number; // 6 PM to midnight
  /** From the blended temperature, so it can be 0 although one warmer model has rain. */
  rainIn: number;
  /** How many models in `modelSnow` have 0.1" of rain or more. */
  rainyModels: number;
  precipIn: number;
  tempHighF: number;
  tempLowF: number;
  /** Like the gust, the strongest that any model expects. */
  windMaxMph: number;
  windGustMaxMph: number;
  /** During rain and snow when there is any, otherwise the mean of the day. */
  snowLevelAvgFt: number;
  /** While it rains. Null on a day without rain. */
  rainLevelFt: number | null;
  avgSlr: number;
  powderQuality: PowderQuality;
  confidence: Confidence | null;
  weatherCode: number | null;
  modelSnow: Partial<Record<WeatherModelId, number>>;
}

export interface ModelSummary {
  id: WeatherModelId | 'apex';
  name: string;
  shortName: string;
  description: string;
  color: string;
  total24hIn: number | null;
  total72hIn: number | null;
  total5dIn: number | null;
  total10dIn: number | null;
  dailySnow: (number | null)[];
}

/** `not-covered` is anywhere outside the US, where NWS issues no alerts. */
export type NwsAlertStatus = 'ok' | 'failed' | 'not-covered';

export interface NwsAlert {
  id: string;
  event: string;
  severity: string;
  urgency: string;
  headline: string;
  description: string;
  onset?: string;
  expires?: string;
  senderName?: string;
}

export interface SnotelDayPoint {
  date: string;
  snowDepthIn: number | null;
  sweIn: number | null;
  medianSweIn: number | null;
  tempF: number | null;
  /** Precipitation gauge, accumulated since October 1. */
  gaugeIn?: number | null;
  /** Rain and melted snow of the day, corrected by SNOTEL for snow that the gauge missed. */
  precipIn?: number | null;
  lowF?: number | null;
  highF?: number | null;
}

export interface SnotelHourPoint {
  time: string;
  snowDepthIn: number | null;
  sweIn: number | null;
  tempF: number | null;
}

export interface SnotelData {
  station: SnotelStationRef;
  currentSnowDepthIn: number | null;
  change24hIn: number | null;
  change72hIn: number | null;
  overnightGainIn: number | null;
  seasonSnowIn: number | null;
  currentSweIn: number | null;
  medianSweIn: number | null;
  percentOfNormal: number | null;
  currentTempF: number | null;
  medianPeakSweIn: number | null;
  medianPeakDate: string | null;
  medianMeltoutDate: string | null;
  lastUpdated: string | null;
  history: SnotelDayPoint[];
  seasonHistory: SnotelDayPoint[];
  hourlyHistory: SnotelHourPoint[];
}

export interface StationSnapshot {
  station: SnotelStationRef;
  snowDepthIn: number | null;
  change24hIn: number | null;
  sweIn: number | null;
  percentOfNormal: number | null;
  tempF: number | null;
  lastUpdated: string | null;
}

export interface FirstChairBrief {
  targetLabel: string; // e.g., "Tomorrow (Fri 12/25) · 9:00 AM"
  overnightWindowLabel: string; // "4 PM → 8 AM"
  overnightForecastSnowIn: number;
  overnightActualSnotelIn: number | null;
  firstChairTempF: number;
  firstChairWindMph: number;
  firstChairGustMph: number;
  firstChairSnowLevelFt: number;
  visibilityLabel: 'Bluebird / Clear' | 'Partly Cloudy' | 'Flat Light / Overcast' | 'Storm / Low Vis' | 'Visibility unknown';
  verdict:
    | 'Powder Alert — Early Alarm'
    | 'Great Refill Day'
    | 'Storm Skiing / Wind Watch'
    | 'Wind Watch'
    | 'Cruiser / Groomer Day'
    | 'Warm / Watch Snow Line'
    | 'Little New Snow'
    | 'No New Snow';
  verdictColor: string;
  summary: string;
}

export interface LiftZoneWindHold {
  zoneName: string;
  elevationFt: number;
  lifts: string;
  currentRisk: 'Low' | 'Elevated' | 'Likely Hold';
  next24hRisk: 'Low' | 'Elevated' | 'Likely Hold';
  peakGust24hMph: number;
  /** The same peak in the windiest model. */
  strongestGust24hMph: number;
  holdThresholdMph: number;
  clearingWindow: string;
}

export interface RoadCheckpoint {
  route: string;
  location: string;
  direction?: string;
  status: string; // e.g. R-0, R-1, R-2, ROAD CLOSED, Unknown
  description: string;
  severity: RoadSeverity;
}

/** 'unknown' means there is no current reading. It must never be shown as clear. */
export type RoadSeverity = 'clear' | 'caution' | 'restricted' | 'unknown';

export interface RoadAccessStatus {
  corridorName: string;
  overallStatus:
    | 'No chain controls'
    | 'Chain controls possible'
    | 'Chain controls active'
    | 'Restricted or closed'
    | 'Status unknown'
    | 'Low forecast risk'
    | 'Delays possible'
    | 'High closure risk'
    | 'Risk unknown';
  severity: RoadSeverity;
  isLive: boolean; // false when the card is a forecast estimate
  summary: string;
  coverageNote: string | null;
  forecast: { snow12hIn: number; peakSnowRateIn: number; peakGustMph: number } | null;
  checkpoints: RoadCheckpoint[];
  officialLinks: { label: string; url: string }[];
  sourceLabel: string;
  observedAt: string | null; // ISO time of the oldest reading shown
}

export interface AspectGuidance {
  prevailingWindDir: string;
  loadedAspects: string;
  scouredAspects: string;
  surfaceNote: string;
  snowLineStatus: 'All Mountain Snow' | 'Mid-to-Summit Snow' | 'Summit Only / Base Rain' | 'Too Warm to Snow';
}

export interface MeteorologistPost {
  source: string;
  author: string;
  region: 'utah' | 'tahoe-sierra' | 'north-america';
  title: string;
  link: string;
  publishedAt: string | null;
  excerpt: string;
}

export interface AvalancheForecasterBrief {
  centerName: string;
  zoneName: string;
  author: string | null;
  danger: string;
  dangerLevel: number;
  color: string;
  bottomLine: string | null;
  weatherDiscussion: string | null;
  weatherIssuedAt: string | null;
  publishedAt: string | null;
  expiresAt: string | null;
  /** Set when the resort is outside the zone and the nearest one is shown instead. */
  outsideZoneKm: number | null;
  link: string;
}

export interface LocalForecasterHub {
  apexSynthesis: {
    headline: string;
    bullets: string[];
    generatedBy: 'APEX Meteorologist Engine' | 'Gemini + APEX';
  };
  nwsDiscussion: DailySnowReport | null;
  avalancheBrief: AvalancheForecasterBrief | null;
  /** Null when a blog for this region exists but could not be loaded. */
  localBlogPosts: MeteorologistPost[] | null;
}

export interface SnowTimelineDay {
  date: string; // YYYY-MM-DD
  snowIn: number | null; // Mid-mountain snowfall, null when no source has data for the day
  summitSnowIn: number | null; // Summit snowfall (elevation-adjusted)
  /** Measured by the resort itself. Other past days are estimates from a station or the models. */
  reported?: boolean;
}

export interface SnowReport {
  cutoff: string;
  /** Where the last 24 hours come from. */
  source: 'Reported' | 'SNOTEL' | 'Modeled';
  totals: Record<1 | 2 | 3 | 7 | 15, number | null>;
}

export interface SnowTimeline30d {
  report: SnowReport;
  past15: SnowTimelineDay[]; // 15 days oldest -> most recent (today/yesterday)
  next15: SnowTimelineDay[]; // 15 days starting today -> +14 days
  /** How much of today's snow falls after the current hour, from 0 to 1. Totals ahead count only that. */
  todayLeftShare: number | null;
  last24hIn: number | null;
  last24hSource: SnowReport['source'];
  last24hTimestamp: string;
  midElevationFt: number;
  summitElevationFt: number;
}

export interface ResortLeaderboardItem {
  resort: Resort;
  /** From the current hour, not from midnight. */
  snow24hIn: number | null;
  snow48hIn: number | null;
  snow72hIn: number | null;
  snow5dIn: number | null;
  snow10dIn: number | null;
  snow15dIn: number | null;
  snow5dSummitIn: number | null;
  snow10dSummitIn: number | null;
  snow15dSummitIn: number | null;
  seasonSnowIn: number | null;
  past15dSnowIn: number | null;
  snow5dMinIn: number | null;
  snow5dMaxIn: number | null;
  overnightRefillIn: number | null;
  daily5d: { date: string; snowIn: number | null }[];
  timeline: SnowTimeline30d;
  tempNowF: number | null;
  wetBulbNowF: number | null;
  windNowMph: number | null;
  snowLevelNowFt: number | null;
  powderQuality: PowderQuality | null;
  confidence: Confidence | null;
  snotelDepthIn: number | null;
  snotelChange24hIn: number | null;
  snotelPctNormal: number | null;
  /** Null when US alerts could not be checked, and outside the US. */
  activeAlertCount: number | null;
  topAlertEvent: string | null;
}

export interface MountainWebcam {
  id: string;
  name: string;
  imageUrl: string;
  source: string;
  category: 'snow-stake' | 'mountain' | 'highway';
  /** When the picture was taken. Missing when the image server does not say. */
  updatedAt?: string;
}

export interface LiveResortReport {
  /** 'SkiUtah', 'SnoCountry', the resort's name when it is from its own website, or how an estimate was made. */
  source: string;
  isOfficial: boolean;
  operatingStatus: 'Open' | 'Closed' | 'Unknown';
  /** ISO time. Without a zone it is the resort's own local time. Estimates use a plain label. */
  updatedAt: string | null;
  overnightIn: number | null;
  snow24hIn: number | null;
  snow48hIn: number | null;
  /** When the resort measures the summit separately. The figures above are then for mid-mountain. */
  summit24hIn?: number | null;
  summit48hIn?: number | null;
  baseDepthIn: number | null;
  /** The deepest reading, when the resort reports a range. */
  baseDepthMaxIn?: number | null;
  seasonTotalIn: number | null;
  liftsOpen: number | null;
  liftsTotal: number | null;
  trailsOpen: number | null;
  trailsTotal: number | null;
  acresOpen: number | null;
  acresTotal: number | null;
  openPct: number | null;
  surfaceCondition: string | null;
  resortComments: string | null;
}

export interface ResortDetailResponse {
  resort: Resort;
  elevationBand: ElevationBand;
  queriedElevationFt: number;
  localTimeIso: string;
  generatedAt: string;
  current: {
    tempF: number;
    wetBulbF: number;
    windMph: number;
    windGustMph: number;
    windDirDeg: number | null;
    freezingLevelFt: number;
    snowLevelFt: number;
    weatherCode: number | null;
    humidityPct: number;
  };
  totals: {
    next24hIn: number | null;
    next48hIn: number | null;
    next72hIn: number | null;
    next5dIn: number | null;
    next10dIn: number | null;
    next15dIn: number | null;
    next5dMinIn: number | null;
    next5dMaxIn: number | null;
  };
  firstChair: FirstChairBrief | null;
  windHolds: LiftZoneWindHold[];
  roadAccess: RoadAccessStatus | null;
  aspectGuidance: AspectGuidance | null;
  powderQuality5d: PowderQuality | null;
  confidence5d: Confidence | null;
  timeline: SnowTimeline30d;
  /** The outlook at the selected elevation. The timeline itself is for mid-mountain. */
  days11to15: { date: string; snowIn: number | null }[];
  daily: DailyForecastPoint[];
  hourly: HourlyForecastPoint[];
  models: ModelSummary[];
  ensembleDaily: EnsembleDayProbability[];
  ensembleSummary: EnsembleSummary | null;
  elevationComparison: ElevationBandSummary[];
  liveReport: LiveResortReport | null;
  webcams: MountainWebcam[];
  snotel: SnotelData | null;
  multiStations: StationSnapshot[];
  alerts: NwsAlert[];
  alertsStatus: NwsAlertStatus;
  localForecasters: LocalForecasterHub;
}

export interface DailySnowReport {
  officeId: string;
  regionName: string;
  subRegions: string;
  issuingOffice: string;
  issuedAt: string;
  headline: string;
  keyTakeaways: string[];
  sections: {
    title: string;
    body: string;
  }[];
  rawText: string;
  resortIds: string[];
}

export type AvalancheFeedId = 'us' | 'canada' | 'slf' | 'euregio';

export interface AvalancheFeedStatus {
  id: AvalancheFeedId;
  name: string;
  link: string;
  /** stale: the feed failed and its last zones are shown. failed: it has no zones to show. */
  state: 'ok' | 'stale' | 'failed';
  updatedAt: string | null;
}

export interface AvalancheReport {
  zones: AvalancheZone[];
  feeds: AvalancheFeedStatus[];
}

export interface AvalancheZone {
  id: string;
  feed: AvalancheFeedId;
  name: string;
  center: string;
  centerId: string;
  state: string;
  continent?: 'US' | 'Canada' | 'Europe';
  danger: string;
  dangerLevel: number;
  color: string;
  travelAdvice: string;
  weatherSummary?: string | null;
  link: string;
  centerLink: string;
  startDate: string | null;
  endDate: string | null;
  offSeason: boolean;
  /** An issued product ("warning", "watch" or "special"). Only the US feed reports these. */
  warning: string | null;
  geometry: unknown;
}

export interface RadarFrame {
  time: number;
  path: string;
  tileUrl: string;
}

export interface CustomLocationResult {
  id: string;
  name: string;
  admin1?: string;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
  /** Null when unknown. The forecast then looks it up. */
  elevationFt: number | null;
}
