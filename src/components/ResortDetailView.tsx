import { withReportSnapshot } from '../utils/reportSnapshot.ts';
import { completeSum } from '../../shared/weatherExplorer.ts';
import { WeatherArchive, RunComparison } from './WeatherExplorer.tsx';
import { ReportSummary } from './SnowReports.tsx';
import React, { lazy, useEffect, useState } from 'react';
import {
  AlarmClock,
  AlertTriangle,
  ArrowLeft,
  Camera,
  Car,
  Check,
  Compass,
  Droplets,
  ExternalLink,
  Gauge,
  History,
  Layers,
  Map as MapIcon,
  Mountain,
  Newspaper,
  Share2,
  ShieldAlert,
  Snowflake,
  Sparkles,
  Star,
  Thermometer,
  TrendingUp,
  Wind,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { isNearResort } from '../../shared/stations.ts';
import type {
  CustomLocationResult,
  ElevationBand,
  ResortDetailResponse,
  ResortLeaderboardItem,
  RoadSeverity,
} from '../../shared/types.ts';
import { getCustomForecast, getResortDetail } from '../api.ts';
import {
  bandLabel,
  confidenceBadgeClass,
  convertElevation,
  convertSnow,
  noteOnDoubt,
  convertTemp,
  convertWind,
  formatClock,
  formatDistance,
  formatDepthChange,
  formatElevation,
  formatElevationShort,
  formatHourLabel,
  formatRain,
  formatShortDate,
  formatSnow,
  formatSnowInt,
  formatSnowRange,
  formatTemp,
  formatWind,
  formatWindShort,
  axisLabels,
  MI_TO_KM,
  snowBarColor,
  snowTextClass,
  snowUnitSuffix,
  textInUnits,
  weatherCodeLabel,
  windDirectionLabel,
  windUnitSuffix,
} from '../utils/weather.ts';
import { currentRating } from '../utils/avalanche.ts';
import { useRoadStatus } from '../utils/roads.ts';
import { useNow } from '../utils/useNow.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import { SnowTimelineChart } from './SnowTimelineChart.tsx';
import { HourlyForecastTable } from './HourlyForecastTable.tsx';
import { EnsembleProbabilityCard } from './EnsembleProbabilityCard.tsx';
import { PageBoundary } from './PageBoundary.tsx';
import { LiveOpsAndWebcamsCard } from './LiveOpsAndWebcamsCard.tsx';
import { useAutoRefresh } from '../utils/useAutoRefresh.ts';
import { AlertCoverageNotice } from './AlertCoverageNotice.tsx';
import { DataAge } from './DataAge.tsx';
import { CHART_GRID, CHART_TEXT, CHART_TOOLTIP, seriesColor } from '../utils/chartColors.ts';

const ResortTrailMapCard = lazy(() => import('./ResortTrailMapCard.tsx').then((m) => ({ default: m.ResortTrailMapCard })));

type DetailSubTab = 'history' | 'forecast' | 'map' | 'ops' | 'forecasters' | 'models' | 'snotel';

interface ResortDetailViewProps {
  boardItem?: ResortLeaderboardItem;
  /** The page shows a copy that the browser had saved. */
  isSavedCopy?: boolean;
  resortId?: string;
  customLocation?: CustomLocationResult;
  isFavorite: boolean;
  onToggleFavorite?: () => void;
  isCustomSaved?: boolean;
  onToggleCustomSaved?: () => void;
  onBack: () => void;
}

function riskPill(risk: 'Low' | 'Elevated' | 'Likely Hold'): string {
  if (risk === 'Likely Hold') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (risk === 'Elevated') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
}

function roadPill(sev: RoadSeverity): string {
  if (sev === 'restricted') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (sev === 'caution') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  if (sev === 'unknown') return 'bg-slate-700/60 text-slate-200 border-slate-500';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
}

export const ResortDetailView: React.FC<ResortDetailViewProps> = ({
  resortId,
  boardItem,
  isSavedCopy,
  customLocation,
  isFavorite,
  onToggleFavorite,
  isCustomSaved = false,
  onToggleCustomSaved,
  onBack,
}) => {
  const { units } = useUnits();
  const [band, setBand] = useState<ElevationBand>('mid');
  const [subTab, setSubTab] = useState<DetailSubTab>('forecast');
  const [snotelRange, setSnotelRange] = useState<'30d' | 'season'>('30d');
  const [response, setData] = useState<ResortDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedAlertId, setExpandedAlertId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const now = useNow();
  useAutoRefresh(response?.generatedAt ?? null, () => setAttempt((n) => n + 1), { saved: isSavedCopy });
  const savedAt = response && (isSavedCopy || error) ? response.generatedAt : null;
  const { roadAccess, isReadingRoads } = useRoadStatus(response, subTab === 'ops', now, savedAt);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const load = async () => {
      try {
        const res = customLocation
          ? await getCustomForecast({
              lat: customLocation.lat,
              lon: customLocation.lon,
              name: customLocation.name,
              state: customLocation.admin1 ?? customLocation.countryCode,
              country: customLocation.countryCode,
              elevationFt: customLocation.elevationFt,
              band,
            })
          : await getResortDetail(resortId!, band);
        if (!cancelled) setData(res);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [resortId, customLocation, band, attempt]);

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    });
  };

  if (loading && !response) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white mb-6 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-12 text-center">
          <Snowflake className="w-8 h-8 text-sky-400 animate-spin mx-auto mb-3" />
          <p className="text-slate-200 font-medium">
            Computing Wet-Bulb APEX forecast, hourly SNOTEL, wind holds & local meteorologists...
          </p>
        </div>
      </div>
    );
  }

  if (!response) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center">
        <p role="alert" className="text-rose-300 mb-4">{error ?? 'No forecast data available.'}</p>
        <button
          onClick={() => setAttempt((n) => n + 1)}
          className="mr-2 px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm cursor-pointer"
        >
          Try again
        </button>
        <button
          onClick={onBack}
          className="px-4 py-2 rounded-xl bg-slate-800 text-white text-sm cursor-pointer"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  const data = withReportSnapshot(response, boardItem);
  const boardSeason = boardItem?.timeline.report?.cutoff.slice(0, 10) === data.localTimeIso.slice(0, 10)
    ? boardItem.seasonSnowIn : null;
  const {
    resort,
    current,
    totals,
    firstChair,
    windHolds,
    aspectGuidance,
    daily,
    hourly,
    models,
    ensembleDaily = [],
    ensembleSummary = null,
    elevationComparison = [],
    liveReport = null,
    webcams = [],
    snotel,
    multiStations,
    alerts,
    alertsStatus,
    localForecasters,
  } = data;
  const wx = weatherCodeLabel(current.weatherCode);
  const avyBrief = localForecasters.avalancheBrief;
  const doubtNote = noteOnDoubt(daily, ensembleDaily, data.localTimeIso.slice(0, 10));
  const avyRating = avyBrief && currentRating(avyBrief, avyBrief.expiresAt);

  const firstChairSummaryText = firstChair && textInUnits(firstChair.summary, units);

  const hourly72 = hourly.slice(0, 72).map((h) => ({
    ...h,
    shortTime: `${formatShortDate(h.time.slice(0, 10))} ${formatHourLabel(h.time)}`,
    snowDisp: convertSnow(h.snowIn, units),
    cumSnowDisp: convertSnow(h.cumulativeSnowIn, units),
    snowLevelDisp: convertElevation(h.snowLevelFt, units),
    tempDisp: convertTemp(h.tempF, units),
    wetBulbDisp: convertTemp(h.wetBulbF, units),
    windDisp: convertWind(h.windMph, units),
    gustDisp: convertWind(h.windGustMph, units),
  }));

  const cumulativeModelChartData = daily.map((d, dayIdx) => {
    const row: Record<string, string | number> = {
      day: `${d.dayName} ${formatShortDate(d.date)}`,
    };
    for (const m of models) {
      const cum = completeSum(m.dailySnow.slice(0, dayIdx + 1));
      if (cum !== null) row[m.id] = convertSnow(cum, units);
    }
    return row;
  });

  const maxDailySnow = Math.max(4, ...daily.map((d) => d.snowIn));

  const hourlyStakeData = (snotel?.hourlyHistory ?? [])
    .filter((h) => h.snowDepthIn !== null)
    .map((h) => ({
      time: `${h.time.slice(5, 10)} ${h.time.slice(11, 16)}`,
      depth: convertSnow(h.snowDepthIn!, units),
      tempF: h.tempF,
    }));

  const activeSnotelSeries =
    snotelRange === 'season' && (snotel?.seasonHistory?.length ?? 0) > 0
      ? snotel!.seasonHistory
      : snotel?.history ?? [];

  const snotelHistoryChartData = activeSnotelSeries.map((h) => ({
    ...h,
    shortDate: formatShortDate(h.date),
    snowDepthDisp: h.snowDepthIn !== null ? convertSnow(h.snowDepthIn, units) : null,
    sweDisp: h.sweIn !== null ? convertSnow(h.sweIn, units) : null,
    medianSweDisp: h.medianSweIn !== null ? convertSnow(h.medianSweIn, units) : null,
  }));

  const sUnit = snowUnitSuffix(units);
  const wUnit = windUnitSuffix(units);
  const baseElevDisp = convertElevation(resort.baseElevationFt, units);
  const summitElevDisp = convertElevation(resort.summitElevationFt, units);
  const windHoldRefLine = convertWind(40, units);

  return (
    <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-6">
      {/* Top Breadcrumb + Resort Header + Elevation Band Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
        <div>
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-sm sm:text-xs font-medium text-slate-400 hover:text-sky-300 py-1.5 pr-3 -ml-1 mb-1 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> Back to Resorts
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              {resort.name}
            </h1>
            <span className="text-sm font-medium text-slate-400">
              {[resort.state, resort.regionLabel].filter(Boolean).join(' · ')}
            </span>
            {!resort.isCustom && (
              <span className="text-xs px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 border border-slate-700">
                {resort.pass}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-2.5">
            {onToggleFavorite && !resort.isCustom && (
              <button
                onClick={onToggleFavorite}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
                  isFavorite
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
                {isFavorite ? 'Favorited' : 'Favorite'}
              </button>
            )}
            {onToggleCustomSaved && resort.isCustom && (
              <button
                onClick={onToggleCustomSaved}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
                  isCustomSaved
                    ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${isCustomSaved ? 'fill-cyan-400 text-cyan-400' : ''}`} />
                {isCustomSaved ? 'Saved Pin' : 'Save Pin'}
              </button>
            )}
            <button
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 border border-slate-700 text-slate-300 hover:border-sky-500 hover:text-sky-300 transition cursor-pointer"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
              {copiedLink ? 'Link Copied!' : 'Share'}
            </button>
            {webcams.length > 0 ? (
              <button
                type="button"
                onClick={() => setSubTab('ops')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 hover:bg-cyan-500/25 transition cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" /> Live Cams ({webcams.length})
              </button>
            ) : resort.webcamUrl ? (
              <a
                href={resort.webcamUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 border border-slate-700 text-slate-300 hover:border-sky-500 hover:text-sky-300 transition"
              >
                <Camera className="w-3.5 h-3.5" /> Webcams
              </a>
            ) : null}
            {liveReport && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border ${
                  liveReport.isOfficial
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {liveReport.isOfficial
                  ? `Official Report${liveReport.trailsOpen !== null ? ` · ${liveReport.trailsOpen}/${liveReport.trailsTotal ?? '?'} runs` : ''}${liveReport.liftsOpen !== null ? ` · ${liveReport.liftsOpen}/${liveReport.liftsTotal ?? '?'} lifts` : ''}`
                  : `Est. (${liveReport.source})`}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {resort.isCustom
                ? `Pin at ${formatElevation(resort.midElevationFt, units)}`
                : `Base ${formatElevation(resort.baseElevationFt, units)} → Summit ${formatElevation(resort.summitElevationFt, units)} (${formatElevation(resort.verticalFt, units)} vert)`}
            </span>
            <span className="text-cyan-300 font-medium">
              Forecasting at {formatElevation(data.queriedElevationFt, units)} ({bandLabel(resort, data.elevationBand, units)}) · Local {data.localTimeIso.slice(11, 16)}
            </span>
            <DataAge at={data.generatedAt} />
          </p>
        </div>

        {/* Elevation Band Switcher — full-width 3-col on mobile */}
        <div className="w-full lg:w-auto grid grid-cols-3 lg:flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-2xl border border-slate-800">
          {(
            [
              { id: 'base', ft: resort.baseElevationFt },
              { id: 'mid', ft: resort.midElevationFt },
              { id: 'summit', ft: resort.summitElevationFt },
            ] as const
          ).map((b) => {
            const active = data.elevationBand === b.id;
            return (
              <button
                key={b.id}
                onClick={() => setBand(b.id)}
                aria-pressed={active}
                aria-busy={loading && band === b.id}
                className={`px-2.5 sm:px-3.5 py-2 rounded-xl text-center lg:text-left transition cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 border border-sky-400/40 text-white'
                    : loading && band === b.id
                    ? 'animate-pulse border border-sky-400/40 text-slate-200'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                <div className="text-xs font-semibold leading-tight">{bandLabel(resort, b.id, units)}</div>
                <div className="text-[11px] font-mono-num text-slate-400 mt-0.5">
                  {formatElevation(b.ft, units)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span>
            {band === data.elevationBand
              ? 'This forecast could not be refreshed. '
              : `The forecast for ${bandLabel(resort, band, units)} could not be loaded, so this is still ${bandLabel(resort, data.elevationBand, units)}. `}
            <DataAge at={data.generatedAt} staleAfterMinutes={0} />
          </span>
          <button
            onClick={() => setAttempt((n) => n + 1)}
            className="rounded-lg border border-amber-500/40 px-2.5 py-1 font-semibold cursor-pointer"
          >
            Try again
          </button>
        </div>
      )}

      {alertsStatus !== 'ok' && <AlertCoverageNotice status={alertsStatus} resort={resort} />}

      {/* Live NWS Weather Alerts Banner */}
      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((al) => {
            const isExpanded = expandedAlertId === al.id;
            return (
              <div
                key={al.id}
                className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3"
              >
                <button
                  onClick={() => setExpandedAlertId(isExpanded ? null : al.id)}
                  className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-amber-300 mr-2">
                        NWS {al.event}
                      </span>
                      <span className="text-xs text-amber-100/90">{al.headline}</span>
                    </div>
                  </div>
                  <span className="text-xs text-amber-300 shrink-0">
                    {isExpanded ? 'Hide' : 'Details'}
                  </span>
                </button>
                {isExpanded && al.description && (
                  <pre className="mt-3 pt-3 border-t border-amber-500/20 text-xs text-amber-100/80 whitespace-pre-wrap font-sans leading-relaxed">
                    {al.description}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ReportSummary data={data} />

      {/* 30-Day OpenSnow-Style Past + Future Snow Timeline */}
      {data.timeline && (
        <SnowTimelineChart timeline={data.timeline} />
      )}

      {/* 5:30 AM First Chair Quick Call Strip */}
      {firstChair && (
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900 to-sky-950/40 border border-slate-800 p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan-300">
              <AlarmClock className="w-3.5 h-3.5" /> {firstChair.targetLabel} Briefing
            </span>
            <span
              className="text-[11px] font-bold px-2 py-0.5 rounded-md border"
              style={{
                borderColor: `${firstChair.verdictColor}66`,
                backgroundColor: `${firstChair.verdictColor}18`,
                color: seriesColor(firstChair.verdictColor),
              }}
            >
              {firstChair.verdict}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{firstChairSummaryText}</p>
        </div>
        <div className="grid grid-cols-3 sm:flex items-center gap-2 sm:gap-5 shrink-0 font-mono-num text-xs border-t lg:border-t-0 pt-3 lg:pt-0 border-slate-800">
          <div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 uppercase">4p→8a Refill</div>
            <div className="text-sm sm:text-base font-extrabold text-cyan-300">
              {formatSnow(firstChair.overnightForecastSnowIn, units, true)}
            </div>
          </div>
          <div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 uppercase">9am Temp/Wind</div>
            <div className="text-xs sm:text-sm font-bold text-slate-200">
              {convertTemp(firstChair.firstChairTempF, units)}° · {convertWind(firstChair.firstChairWindMph, units)}g{formatWindShort(firstChair.firstChairGustMph, units)}
            </div>
          </div>
          <div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 uppercase">Snow Level</div>
            <div className="text-xs sm:text-sm font-bold text-sky-300">
              {formatElevation(firstChair.firstChairSnowLevelFt, units)}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Top KPI Cards — Balanced 2-col grid on mobile (no orphan cards), 6-col on desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5 sm:gap-3">
        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
          <div className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Next 24h
          </div>
          <div className={`text-2xl font-extrabold font-mono-num mt-1 ${snowTextClass(totals.next24hIn === null ? null : totals.next24hIn * 2)}`}>
            {formatSnow(totals.next24hIn, units, true)}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono-num">
            48h: {formatSnow(totals.next48hIn, units, true)}
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-sky-500/15 to-slate-900 border border-sky-500/30">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-sky-300 font-semibold">
              5-Day APEX
            </span>
            {data.confidence5d && (
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded border ${confidenceBadgeClass(
                  data.confidence5d
                )}`}
              >
                {data.confidence5d}
              </span>
            )}
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold font-mono-num text-cyan-300 mt-1">
            {formatSnow(totals.next5dIn, units, true)}
          </div>
          <div className="text-[11px] sm:text-xs text-slate-400 mt-0.5 font-mono-num">
            {formatSnowRange(totals.next5dMinIn, totals.next5dMaxIn, units)}
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
          <div className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            10d / 15d Forecast
          </div>
          <div className={`text-2xl font-extrabold font-mono-num mt-1 ${snowTextClass(totals.next10dIn === null ? null : totals.next10dIn * 0.7)}`}>
            {formatSnow(totals.next10dIn, units, true)}
            <span className="text-sm font-bold text-amber-300 ml-1">
              /{formatSnowInt(totals.next15dIn, units)}
            </span>
          </div>
          <div className="text-xs text-indigo-300 mt-1 font-mono-num">
            Season: {formatSnowInt((snotel && isNearResort(snotel.station) ? snotel.seasonSnowIn : null) ?? boardSeason, units)}
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800 col-span-1 lg:order-5">
          <div className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold flex items-center justify-between">
            <span>Right Now</span>
            <span>{wx.emoji}</span>
          </div>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span className="text-2xl font-extrabold font-mono-num text-white">
              {formatTemp(current.tempF, units)}
            </span>
            <span className="text-[10.5px] font-mono-num text-cyan-300">
              WB {convertTemp(current.wetBulbF, units)}°
            </span>
          </div>
          <div className="text-[10.5px] sm:text-[11px] text-slate-400 mt-1 space-y-0.5 font-mono-num">
            <div className="truncate">
              {convertWind(current.windMph, units)}g{formatWindShort(current.windGustMph, units)} {windDirectionLabel(current.windDirDeg)} · RH {current.humidityPct}%
            </div>
            {aspectGuidance && <div className="text-sky-300 truncate">{aspectGuidance.snowLineStatus}</div>}
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800 col-span-2 lg:col-span-2 lg:order-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              5-Day Powder Quality (Wet-Bulb SLR)
            </span>
            {data.powderQuality5d && (
              <span className="text-xs font-mono-num font-bold text-cyan-300 shrink-0">
                {data.powderQuality5d.avgSlr}:1 SLR
              </span>
            )}
          </div>
          {data.powderQuality5d ? (
            <>
              <div className="flex items-center gap-2 mt-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: data.powderQuality5d.color }}
                />
                <span className="text-base font-bold text-white">{data.powderQuality5d.label}</span>
                {data.powderQuality5d.score > 0 && (
                  <span className="text-xs font-mono-num text-slate-400">
                    ({data.powderQuality5d.score}/100)
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1 line-clamp-2">{textInUnits(data.powderQuality5d.summary, units)}</p>
            </>
          ) : (
            <p className="text-xs text-slate-400 mt-1.5">Not available without a full 5-day forecast.</p>
          )}
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 sm:gap-1.5 border-b border-slate-800 pb-1 overflow-x-auto no-scrollbar scroll-touch -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
        {(
          [
            { id: 'forecast', label: '15-Day & Hourly', icon: <Snowflake className="w-4 h-4" /> },
            { id: 'history', label: 'History', icon: <History className="w-4 h-4" /> },
            { id: 'models', label: 'Compare models', icon: <Layers className="w-4 h-4" /> },
            { id: 'map', label: '3D Trails & Slope', icon: <MapIcon className="w-4 h-4" /> },
            { id: 'ops', label: webcams.length > 0 ? `Ops & Cams (${webcams.length})` : 'Ops, Wind & Roads', icon: <Wind className="w-4 h-4" /> },
            { id: 'forecasters', label: 'Forecasters', icon: <Newspaper className="w-4 h-4" /> },
            {
              id: 'snotel',
              label: snotel ? `SNOTEL (${formatSnow(snotel.currentSnowDepthIn, units, true)})` : 'SNOTEL',
              icon: <Mountain className="w-4 h-4" />,
            },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 -mb-[5px] whitespace-nowrap transition cursor-pointer shrink-0 ${
              subTab === t.id
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'history' && <WeatherArchive data={data} />}

      {/* TAB 1: 15-DAY & HOURLY FORECAST */}
      {subTab === 'forecast' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Side-by-Side Base / Mid / Summit Elevation Comparison Strip */}
          {elevationComparison.length === 3 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
              {elevationComparison.map((eb) => {
                const isActive = data.elevationBand === eb.band;
                const belowSnowLine = eb.elevationFt < current.snowLevelFt;
                return (
                  <button
                    key={eb.band}
                    type="button"
                    onClick={() => setBand(eb.band)}
                    className={`text-left p-3 sm:p-3.5 rounded-2xl border transition cursor-pointer ${
                      isActive
                        ? 'bg-sky-500/12 border-sky-400/50 shadow-sm'
                        : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-white">{bandLabel(resort, eb.band, units)}</span>
                        <span className="text-[11px] font-mono-num text-slate-400">
                          {formatElevation(eb.elevationFt, units)}
                        </span>
                      </div>
                      <span
                        className={`text-[10px] font-mono-num px-1.5 py-0.5 rounded border ${
                          belowSnowLine
                            ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                            : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                        }`}
                      >
                        {formatTemp(eb.tempNowF, units)} · {belowSnowLine ? 'Near/Below SnwLvl' : 'All Snow'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 mt-2.5 pt-2 border-t border-slate-800/80 font-mono-num text-center">
                      <div>
                        <div className="text-[9.5px] uppercase text-slate-500 font-sans">5-Day</div>
                        <div className="text-sm font-extrabold text-cyan-300">
                          {formatSnow(eb.snow5dIn, units, true)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9.5px] uppercase text-slate-500 font-sans">10-Day</div>
                        <div className="text-sm font-bold text-sky-200">
                          {formatSnow(eb.snow10dIn, units, true)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9.5px] uppercase text-slate-500 font-sans">15-Day</div>
                        <div className="text-sm font-bold text-amber-300">
                          {formatSnow(eb.snow15dIn, units, true)}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
              <p className="sm:col-span-3 text-[11px] sm:text-xs text-slate-400">
                The other two heights are estimated from this one. Tap one for its own forecast.
              </p>
            </div>
          )}

          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-white">
                  15-Day Snowfall &amp; Conditions
                </h2>
                <p className="text-[11px] sm:text-xs text-slate-400">
                  Days 1–10 Multi-Model by time of day · Days 11–15 82-Member Ensemble Outlook at {formatElevation(data.queriedElevationFt, units)}
                </p>
              </div>
              {loading ? (
                <span className="text-xs text-sky-400 shrink-0">Updating...</span>
              ) : (
                <span className="sm:hidden text-[10px] font-medium text-slate-500 shrink-0">
                  Swipe →
                </span>
              )}
            </div>

            <div className="flex sm:grid sm:grid-cols-5 lg:grid-cols-10 gap-2.5 overflow-x-auto sm:overflow-visible snap-x snap-mandatory -mx-3.5 px-3.5 pb-1 sm:mx-0 sm:px-0 sm:pb-0 no-scrollbar scroll-touch">
              {daily.map((d, i) => {
                const left = i > 0 ? null : d.snowIn * (data.timeline.todayLeftShare ?? 1);
                const ensDay = ensembleDaily.find((e) => e.date === d.date);
                const barH =
                  d.snowIn > 0.05
                    ? Math.max(12, Math.min(100, (d.snowIn / maxDailySnow) * 100))
                    : 4;
                const dayWx = weatherCodeLabel(d.weatherCode);
                return (
                  <div
                    key={d.date}
                    className="w-[126px] sm:w-auto shrink-0 snap-start rounded-xl bg-slate-950/70 border border-slate-800/90 p-2.5 flex flex-col justify-between hover:border-slate-600 transition"
                  >
                    <div className="text-center">
                      <div className="text-xs font-bold text-slate-200">{d.dayName}</div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {formatShortDate(d.date)}
                      </div>
                      <div className="text-lg my-1">{dayWx.emoji}</div>
                    </div>

                    <div className="my-2 flex flex-col items-center">
                      <div className={`text-base font-extrabold font-mono-num ${snowTextClass(d.snowIn * 2)}`}>
                        {formatSnow(d.snowIn, units, true)}
                      </div>
                      <div className="text-[10px] font-mono-num text-slate-500 mb-1.5">
                        {formatSnowRange(d.snowMinIn, d.snowMaxIn, units)}
                      </div>
                      {left !== null && d.snowIn - left >= 0.5 && (
                        <div className="text-[10px] font-mono-num text-cyan-300 -mt-1.5 mb-1.5">
                          {formatSnow(left, units, true)} left
                        </div>
                      )}
                      <div className="w-full h-14 bg-slate-900 rounded-md flex items-end p-1">
                        <div
                          className="w-full rounded-sm transition-all"
                          style={{
                            height: `${barH}%`,
                            backgroundColor: snowBarColor(d.snowIn * 2),
                          }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1 text-[10px] font-mono-num border-t border-slate-800/80 pt-2">
                      {ensDay && (
                        <div className="flex justify-between text-cyan-300">
                          <span>Snow odds</span>
                          <span>{ensDay.chanceSnowPct}%</span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-400">
                        <span>Before 6a</span>
                        <span className="text-sky-300">{formatSnow(d.earlySnowIn, units, true)}</span>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>AM/PM</span>
                        <span className="text-slate-200">
                          {Math.round(convertSnow(d.amSnowIn, units))}/{Math.round(convertSnow(d.pmSnowIn, units))}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>After 6p</span>
                        <span className="text-sky-300">{formatSnow(d.eveningSnowIn, units, true)}</span>
                      </div>
                      <div className="flex justify-between text-cyan-300" title="Liquid equivalent of rain and snow">
                        <span>Liquid</span><span>{formatRain(d.precipIn, units)}</span>
                      </div>
                      {d.rainIn >= 0.05 && (
                        <div className="flex items-center justify-between text-amber-400">
                          <span className="flex items-center gap-0.5">
                            <Droplets className="w-2.5 h-2.5" /> Rain
                          </span>
                          <span>{formatRain(d.rainIn, units)}</span>
                        </div>
                      )}
                      {d.rainIn < 0.05 && d.rainyModels > 0 && (
                        <div
                          className="flex items-center justify-between text-amber-400"
                          title="The models together have no rain, but some of them do."
                        >
                          <span>Rain</span>
                          <span>
                            {d.rainyModels}/{Object.keys(d.modelSnow).length} models
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-300 pt-1 border-t border-slate-800/60">
                        <span className="text-rose-300">{convertTemp(d.tempHighF, units)}°</span>
                        <span className="text-sky-300">{convertTemp(d.tempLowF, units)}°</span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>SLR</span>
                        <span>{d.avgSlr}:1</span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>Wind</span>
                        <span>{formatWindShort(d.windMaxMph, units)}</span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>SnwLvl</span>
                        <span>{formatElevationShort(d.snowLevelAvgFt, units)}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {doubtNote && <p className="mt-3 text-xs text-amber-200">{doubtNote}</p>}

            {/* Days 11-15 Extended Ensemble Outlook */}
            {data.timeline?.next15 && data.timeline.next15.length > 10 && (
              <div className="mt-4 pt-4 border-t border-slate-800/80">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    Days 11–15 Extended Ensemble Outlook
                  </span>
                  <span className="text-[11px] text-slate-400">
                    ECMWF ENS + GEFS P10–P90 probabilistic guidance
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {data.timeline.next15.slice(10, 15).map((td) => {
                    const ens = ensembleDaily.find((e) => e.date === td.date);
                    // Pages saved before this field existed do not have it.
                    const val = data.days11to15?.find((d) => d.date === td.date)?.snowIn;
                    const [y, m, dayNum] = td.date.split('-').map(Number);
                    const wd = new Date(Date.UTC(y, m - 1, dayNum)).toLocaleDateString('en-US', {
                      weekday: 'short',
                      timeZone: 'UTC',
                    });
                    return (
                      <div
                        key={td.date}
                        className="rounded-xl bg-slate-950/60 border border-amber-500/20 p-2.5 flex flex-col justify-between"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-200">{wd}</span>
                          <span className="font-mono-num text-slate-500">{formatShortDate(td.date)}</span>
                        </div>
                        <div className="my-1.5 flex items-baseline justify-between font-mono-num">
                          <span className="text-lg font-extrabold text-amber-300">
                            {formatSnow(val, units, true)}
                          </span>
                          {ens && (
                            <span className="text-[11px] font-semibold text-cyan-300">
                              {ens.chanceSnowPct}% snow
                            </span>
                          )}
                        </div>
                        {ens && (
                          <div className="text-[10px] font-mono-num text-slate-400 flex items-center justify-between border-t border-slate-800/80 pt-1.5">
                            <span>P10–P90</span>
                            <span>
                              {formatSnow(ens.p10In, units, true)}–{formatSnow(ens.p90In, units, true)}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Interactive Hour-by-Hour Mountain Forecast Table */}
          <HourlyForecastTable
            hourly={hourly}
            baseElevationFt={resort.baseElevationFt}
            summitElevationFt={resort.summitElevationFt}
          />

          {/* 82-Member Snowfall Probabilities & P10/P50/P90 Storm Odds */}
          <EnsembleProbabilityCard
            ensembleDaily={ensembleDaily}
            ensembleSummary={ensembleSummary}
            next5dIn={totals.next5dIn}
            next10dIn={totals.next10dIn}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-3.5 sm:p-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5 mb-1">
                <TrendingUp className="w-4 h-4 text-cyan-400" />
                72-Hour Storm Timeline (From Local Now)
              </h3>
              <p className="text-xs text-slate-400 mb-3">
                Hourly snowfall rate ({units === 'metric' ? 'cm/hr' : 'in/hr'}) vs cumulative storm total ({units === 'metric' ? 'cm' : 'in'})
              </p>
              <div className="h-56 sm:h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={hourly72} margin={{ top: 8, right: 2, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} />
                    <XAxis dataKey="shortTime" tick={{ fill: CHART_TEXT, fontSize: 10 }} {...axisLabels(hourly72.map((h) => h.shortTime), 12)} />
                    <YAxis yAxisId="left" width={44} tick={{ fill: seriesColor('#38bdf8'), fontSize: 10 }} unit={sUnit} />
                    <YAxis yAxisId="right" width={44} orientation="right" tick={{ fill: seriesColor('#22d3ee'), fontSize: 10 }} unit={sUnit} />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar yAxisId="left" dataKey="snowDisp" name={`Hourly Snow (${units === 'metric' ? 'cm' : 'in'})`} fill={seriesColor('#0ea5e9')} radius={[3, 3, 0, 0]} />
                    <Area yAxisId="right" type="monotone" dataKey="cumSnowDisp" name={`Cumulative (${units === 'metric' ? 'cm' : 'in'})`} stroke={seriesColor('#22d3ee')} fill={seriesColor('#22d3ee')} fillOpacity={0.14} strokeWidth={2} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-3.5 sm:p-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5 mb-1">
                <Thermometer className="w-4 h-4 text-sky-400" />
                Wet-Bulb Snow Level vs Elevations (72h)
              </h3>
              <p className="text-xs text-slate-400 mb-3">
                {bandLabel(resort, 'base', units)} ({formatElevation(resort.baseElevationFt, units)}) ·{' '}
                {bandLabel(resort, 'summit', units)} ({formatElevation(resort.summitElevationFt, units)})
              </p>
              <div className="h-56 sm:h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={hourly72} margin={{ top: 8, right: 2, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} />
                    <XAxis dataKey="shortTime" tick={{ fill: CHART_TEXT, fontSize: 10 }} {...axisLabels(hourly72.map((h) => h.shortTime), 12)} />
                    <YAxis
                      yAxisId="elev"
                      width={40}
                      tick={{ fill: CHART_TEXT, fontSize: 10 }}
                      tickFormatter={(v: number) =>
                        units === 'metric' ? `${v}m` : `${(v / 1000).toFixed(0)}k`
                      }
                      domain={[
                        (min: number) => Math.max(0, Math.min(min, baseElevDisp) - (units === 'metric' ? 300 : 1000)),
                        (max: number) => Math.max(max, summitElevDisp) + (units === 'metric' ? 300 : 1000),
                      ]}
                    />
                    <YAxis yAxisId="temp" width={32} orientation="right" tick={{ fill: seriesColor('#fb7185'), fontSize: 10 }} unit="°" />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <ReferenceLine yAxisId="elev" y={baseElevDisp} stroke={seriesColor('#34d399')} strokeDasharray="4 4" label={{ value: bandLabel(resort, 'base', units), fill: seriesColor('#34d399'), fontSize: 10, position: 'insideBottomLeft' }} />
                    <ReferenceLine yAxisId="elev" y={summitElevDisp} stroke={seriesColor('#a78bfa')} strokeDasharray="4 4" label={{ value: bandLabel(resort, 'summit', units), fill: seriesColor('#a78bfa'), fontSize: 10, position: 'insideTopLeft' }} />
                    <Area yAxisId="elev" type="monotone" dataKey="snowLevelDisp" name={`Snow Level (${units === 'metric' ? 'm' : 'ft'})`} stroke={seriesColor('#38bdf8')} fill={seriesColor('#38bdf8')} fillOpacity={0.12} strokeWidth={2} />
                    <Line yAxisId="temp" type="monotone" dataKey="wetBulbDisp" name={`Wet-Bulb (${units === 'metric' ? '°C' : '°F'})`} stroke={seriesColor('#22d3ee')} dot={false} strokeWidth={1.8} />
                    <Line yAxisId="temp" type="monotone" dataKey="tempDisp" name={`Air Temp (${units === 'metric' ? '°C' : '°F'})`} stroke={seriesColor('#fb7185')} dot={false} strokeWidth={1.3} strokeDasharray="3 3" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: 3D TRAILS, SATELLITE & SLOPE ANGLE MAP */}
      {subTab === 'map' && (
        <PageBoundary>
          <ResortTrailMapCard resort={resort} />
        </PageBoundary>
      )}

      {/* TAB 2: LIVE OPS, WEBCAMS, WIND HOLDS, ROADS & ASPECT GUIDANCE */}
      {subTab === 'ops' && (
        <div className="space-y-6">
          {!resort.isCustom && (
            <LiveOpsAndWebcamsCard
              liveReport={liveReport}
              localTimeIso={data.localTimeIso}
              webcams={webcams}
              resortName={resort.name}
              webcamFallbackUrl={resort.webcamUrl}
            />
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Lift Zone Wind Holds. A map pin has no lifts. */}
            {windHolds.length > 0 && (
              <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Wind className="w-4 h-4 text-indigo-400" /> Zone-by-Zone Lift Wind Hold Predictor
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    The strongest gust we expect in the next 24 hours, scaled to each zone. “Likely Hold” means it reaches the lift's limit, “Elevated” that at least one model comes close to the limit or above it.
                  </p>
                </div>
                <div className="space-y-3">
                  {windHolds.map((z) => (
                    <div
                      key={z.zoneName}
                      className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-white">{z.zoneName}</div>
                          <div className="text-xs text-slate-400">{z.lifts}</div>
                        </div>
                        <span className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${riskPill(z.next24hRisk)}`}>
                          {z.next24hRisk}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num text-slate-400 pt-1 border-t border-slate-800/70">
                        <span>24h Peak Gust: <strong className="text-slate-200">{formatWind(z.peakGust24hMph, units)}</strong>{z.strongestGust24hMph > z.peakGust24hMph && `, up to ${formatWind(z.strongestGust24hMph, units)}`} (hold ~{formatWind(z.holdThresholdMph, units)})</span>
                        <span className="text-sky-300 font-sans">{z.clearingWindow}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Road & Canyon Access + Aspect Guide */}
            <div className="space-y-6">
              {roadAccess ? (
                <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-white flex items-center gap-2">
                        <Car className="w-4 h-4 text-sky-400" /> {roadAccess.corridorName}
                      </h2>
                      <p className="text-[11px] text-slate-400">
                        {roadAccess.sourceLabel}
                        {isReadingRoads ? ' · loading…' : roadAccess.observedAt && ` · read ${formatClock(roadAccess.observedAt)}`}
                      </p>
                    </div>
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${roadPill(roadAccess.severity)}`}>
                      {roadAccess.overallStatus}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{roadAccess.summary}</p>
                  {roadAccess.forecast && (
                    <p className="text-xs text-slate-400">
                      Next 12 hours at {formatElevation(data.queriedElevationFt, units)}: {formatSnow(roadAccess.forecast.snow12hIn, units)} of snow, up to{' '}
                      {formatSnow(roadAccess.forecast.peakSnowRateIn, units)} per hour, gusts to {formatWind(roadAccess.forecast.peakGustMph, units)}.
                    </p>
                  )}
                  {roadAccess.coverageNote && (
                    <p className="text-xs text-amber-200/90">{roadAccess.coverageNote}</p>
                  )}
                  <div className="space-y-2">
                    {roadAccess.checkpoints.map((cp, idx) => (
                      <div key={idx} className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800 flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-slate-200">{cp.location}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{cp.description}</div>
                        </div>
                        <span className={`text-[10px] font-bold font-mono-num px-2 py-0.5 rounded border shrink-0 ${roadPill(cp.severity)}`}>
                          {cp.status}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {roadAccess.officialLinks.map((lnk) => (
                      <a
                        key={lnk.url}
                        href={lnk.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-sky-300 hover:border-sky-400"
                      >
                        {lnk.label} <ExternalLink className="w-3 h-3" />
                      </a>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5">
                  <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <Car className="w-4 h-4 text-slate-400" /> Highway Access
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Road status is not available for this {resort.isCustom ? 'place' : 'resort'}. Live chain controls cover Palisades Tahoe, Heavenly, Kirkwood and Mammoth. Snowbird and Alta have a forecast-based risk estimate.
                  </p>
                </div>
              )}

              {/* Aspect Wind-Loading & Surface Guidance */}
              {aspectGuidance && (
              <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 space-y-3">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Compass className="w-4 h-4 text-cyan-400" /> Aspect Wind-Loading & Surface Guide
                </h2>
                <div className="grid grid-cols-3 gap-2.5 text-center font-mono-num">
                  <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
                    <div className="text-[10px] text-slate-500 uppercase">Storm Wind</div>
                    <div className="text-base font-bold text-white mt-0.5">{aspectGuidance.prevailingWindDir}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30">
                    <div className="text-[10px] text-cyan-300 uppercase">Wind-Loaded</div>
                    <div className="text-base font-bold text-cyan-300 mt-0.5">{aspectGuidance.loadedAspects}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
                    <div className="text-[10px] text-slate-500 uppercase">Scoured</div>
                    <div className="text-base font-bold text-amber-300 mt-0.5">{aspectGuidance.scouredAspects}</div>
                  </div>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{textInUnits(aspectGuidance.surfaceNote, units)}</p>
              </div>
              )}
            </div>
          </div>

          {/* 72h Wind & Gust Chart */}
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5 mb-3">
              <Wind className="w-4 h-4 text-indigo-400" /> 72-Hour Wind & Gusts at {formatElevation(data.queriedElevationFt, units)}
            </h3>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={hourly72} margin={{ top: 5, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} />
                  <XAxis dataKey="shortTime" tick={{ fill: CHART_TEXT, fontSize: 10 }} {...axisLabels(hourly72.map((h) => h.shortTime), 12)} />
                  <YAxis tick={{ fill: CHART_TEXT, fontSize: 11 }} unit={wUnit} />
                  <Tooltip contentStyle={CHART_TOOLTIP} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <ReferenceLine y={windHoldRefLine} stroke={seriesColor('#f59e0b')} strokeDasharray="3 3" label={{ value: resort.isCustom ? 'Strong wind' : 'Wind Hold Zone', fill: seriesColor('#f59e0b'), fontSize: 10, position: 'insideTopRight' }} />
                  <Line type="monotone" dataKey="windDisp" name={`Sustained, average of the models (${units === 'metric' ? 'km/h' : 'mph'})`} stroke={seriesColor('#818cf8')} dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="gustDisp" name={`Strongest gust of any model (${units === 'metric' ? 'km/h' : 'mph'})`} stroke={seriesColor('#f59e0b')} dot={false} strokeWidth={1.5} strokeDasharray="4 2" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LOCAL FORECASTERS (METEOROLOGIST HUB) */}
      {subTab === 'forecasters' && (
        <div className="space-y-6">
          {/* Plain-English APEX Meteorologist Briefing */}
          <div className="rounded-2xl bg-gradient-to-br from-cyan-500/10 via-slate-900 to-slate-900 border border-cyan-500/30 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan-300">
                <Sparkles className="w-3.5 h-3.5" /> {localForecasters.apexSynthesis.generatedBy} — Daily Briefing
              </span>
            </div>
            <h2 className="text-lg font-extrabold text-white">
              {textInUnits(localForecasters.apexSynthesis.headline, units)}
            </h2>
            <ul className="space-y-2">
              {localForecasters.apexSynthesis.bullets.map((b, i) => (
                <li key={i} className="text-sm text-slate-200 leading-relaxed flex items-start gap-2">
                  <span className="text-cyan-400 mt-0.5">•</span>
                  <span>{textInUnits(b, units)}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Avalanche Center Named Forecaster Brief */}
            {!avyBrief && (
              <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-5">
                <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-amber-400" /> No avalanche rating for this place
                </h3>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                  {resort.region === 'europe'
                    ? 'This app shows only some regions of the Alps, so another bulletin may cover it.'
                    : 'None of the bulletins this app reads covers it.'}{' '}
                  That does not mean the danger is low.{' '}
                  <a
                    href={resort.region === 'europe' ? 'https://www.avalanches.org/' : 'https://avalanche.org/'}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-sky-300 underline"
                  >
                    Look for a local bulletin
                  </a>
                </p>
              </div>
            )}
            {avyBrief && avyRating && (
              <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" /> {avyBrief.centerName}
                    </div>
                    <h3 className="text-base font-bold text-white mt-0.5">
                      {avyBrief.zoneName}
                      {avyBrief.author && (
                        <span className="text-xs font-normal text-slate-400 ml-2">
                          by {avyBrief.author}
                        </span>
                      )}
                    </h3>
                  </div>
                  <span
                    className="px-2.5 py-1 rounded-lg text-xs font-extrabold uppercase shrink-0"
                    style={{ backgroundColor: avyRating.color, color: avyRating.textColor }}
                  >
                    {avyRating.label}
                  </span>
                </div>

                <p className="text-xs text-slate-400">
                  {avyBrief.publishedAt && `Issued ${formatClock(avyBrief.publishedAt)}. `}
                  {avyBrief.expiresAt &&
                    `${avyRating.expired ? 'This bulletin expired' : 'Valid until'} ${formatClock(avyBrief.expiresAt)}. `}
                  {avyBrief.outsideZoneKm !== null &&
                    `${data.resort.name} is outside this forecast area. It is the nearest one, ${units === 'metric' ? `${avyBrief.outsideZoneKm} km` : `${Math.max(1, Math.round(avyBrief.outsideZoneKm / MI_TO_KM))} mi`} away.`}
                </p>

                {avyBrief.weatherDiscussion && (
                  <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/25 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                      Local Mountain Weather Discussion
                      {avyBrief.weatherIssuedAt && (
                        <span className="font-normal normal-case tracking-normal text-slate-300">
                          {' '}· issued {formatClock(avyBrief.weatherIssuedAt)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-line">
                      {avyBrief.weatherDiscussion}
                    </p>
                  </div>
                )}

                {avyBrief.bottomLine && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Forecaster Bottom Line
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                      {avyBrief.bottomLine}
                    </p>
                  </div>
                )}

                <a
                  href={avyBrief.link}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:text-sky-300"
                >
                  Read Full Official Bulletin <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {/* Local Independent Ski Meteorologist Blogs */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-5 space-y-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                  Independent Local Ski Meteorologists (Live RSS)
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Direct dispatches from regional mountain meteorology experts
                </p>
              </div>
              {!localForecasters.localBlogPosts?.length ? (
                <p className="text-xs text-slate-400">
                  {localForecasters.localBlogPosts
                    ? 'No regional meteorologist RSS blogs linked for this region yet.'
                    : 'The local forecaster blogs could not be loaded.'}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {localForecasters.localBlogPosts.map((post, idx) => (
                    <a
                      key={idx}
                      href={post.link}
                      target="_blank"
                      rel="noreferrer"
                      className="block p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 hover:border-sky-500/50 transition"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-sky-300 font-semibold">
                        <span>{post.source} · {post.author}</span>
                        <span className="font-mono-num text-slate-500">
                          {post.publishedAt && new Date(post.publishedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-white mt-1 flex items-center justify-between gap-2">
                        <span>{post.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </div>
                      <p className="text-xs text-slate-400 mt-1 line-clamp-3 leading-relaxed">
                        {post.excerpt}
                      </p>
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Local NWS Area Forecast Discussion */}
          {resort.nwsOffice && !localForecasters.nwsDiscussion && (
            <p className="rounded-2xl bg-slate-900/85 border border-slate-800 p-5 text-sm text-slate-400">
              The forecast discussion of the local NWS office could not be loaded.
            </p>
          )}
          {localForecasters.nwsDiscussion && (
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-mono-num uppercase tracking-wider px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30">
                    NOAA NWS {localForecasters.nwsDiscussion.issuingOffice} Meteorologist Discussion
                  </span>
                  <h3 className="text-base font-bold text-white mt-1.5">
                    {localForecasters.nwsDiscussion.regionName}
                  </h3>
                </div>
                <span className="text-xs text-slate-400 font-mono-num">
                  Issued {new Date(localForecasters.nwsDiscussion.issuedAt).toLocaleString()}
                </span>
              </div>

              <div className="space-y-4">
                {localForecasters.nwsDiscussion.sections.slice(0, 3).map((sec, idx) => (
                  <div key={idx} className="space-y-1.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-sky-300 border-b border-slate-800 pb-1">
                      {sec.title}
                    </h4>
                    <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                      {sec.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: COMPARE MODELS */}
      {subTab === 'models' && (
        <div className="space-y-6">
          <RunComparison data={data} />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {models.map((m) => (
              <div
                key={m.id}
                className={`p-4 rounded-2xl border ${
                  m.id === 'apex'
                    ? 'bg-cyan-500/10 border-cyan-500/40'
                    : 'bg-slate-900/80 border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: seriesColor(m.color) }} />
                    <span className="font-bold text-white text-sm">{m.name}</span>
                  </div>
                  <span className="font-mono-num text-lg font-extrabold text-cyan-300">
                    {formatSnow(m.total5dIn, units, true)}
                    <span className="text-[11px] font-normal text-slate-400 ml-1">5d</span>
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1">{m.description}</p>
                <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-slate-800/80 text-center font-mono-num">
                  <div>
                    <div className="text-[10px] text-slate-500">Rest of today</div>
                    <div className="text-sm font-semibold text-slate-200">{formatSnow(m.total24hIn, units, true)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Next 3 days</div>
                    <div className="text-sm font-semibold text-slate-200">{formatSnow(m.total72hIn, units, true)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">10-Day</div>
                    <div className="text-sm font-semibold text-sky-300">{formatSnow(m.total10dIn, units, true)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
            <h3 className="text-sm font-bold text-white mb-1">
              10-Day Cumulative Snowfall by Model
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              From the current hour on. Lines end when model coverage stops. Totals require complete days.
            </p>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={cumulativeModelChartData} margin={{ top: 8, right: 16, left: -8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} />
                  <XAxis dataKey="day" tick={{ fill: CHART_TEXT, fontSize: 11 }} />
                  <YAxis tick={{ fill: CHART_TEXT, fontSize: 11 }} unit={sUnit} />
                  <Tooltip contentStyle={CHART_TOOLTIP} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {models.map((m) => (
                    <Line
                      key={m.id}
                      type="monotone"
                      dataKey={m.id}
                      name={m.shortName}
                      stroke={seriesColor(m.color)}
                      strokeWidth={m.id === 'apex' ? 3.5 : 1.8}
                      strokeDasharray={m.id === 'apex' ? undefined : '4 2'}
                      dot={{ r: m.id === 'apex' ? 3 : 2 }}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 overflow-hidden">
            <div className="overflow-x-auto scroll-touch">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/80 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-3 sm:px-4 sticky left-0 z-10 bg-slate-950">Model</th>
                    {daily.map((d, i) => (
                      <th key={d.date} className="py-3 px-2 text-center font-mono-num">
                        <div>{d.dayName}</div>
                        <div className="text-[10px] text-slate-500 whitespace-nowrap">
                          {i > 0 ? formatShortDate(d.date) : 'from now'}
                        </div>
                      </th>
                    ))}
                    <th className="py-3 px-3 sm:px-4 text-right text-cyan-300">10d Sum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono-num text-xs">
                  {models.map((m) => (
                    <tr key={m.id} className={m.id === 'apex' ? 'bg-cyan-500/10 font-bold' : 'hover:bg-slate-800/40'}>
                      <td className={`py-3 px-3 sm:px-4 font-sans sticky left-0 z-10 ${m.id === 'apex' ? 'bg-apex-row' : 'bg-slate-900'}`}>
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: seriesColor(m.color) }} />
                          <span className="text-slate-100 whitespace-nowrap">{m.shortName || m.name}</span>
                        </div>
                      </td>
                      {m.dailySnow.map((val, i) => (
                        <td key={i} className={`py-3 px-2 text-center ${snowTextClass((val ?? 0) * 2)}`}>
                          {formatSnow(val, units, true)}
                        </td>
                      ))}
                      <td className="py-3 px-3 sm:px-4 text-right font-bold text-cyan-300">
                        {formatSnow(m.total10dIn, units, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: SNOTEL SNOWPACK (HOURLY + MULTI-STATION + 30-DAY) */}
      {subTab === 'snotel' && (
        <div className="space-y-6">
          {!snotel ? (
            <div className="p-10 rounded-2xl bg-slate-900/80 border border-slate-800 text-center">
              <Compass className="w-8 h-8 text-slate-500 mx-auto mb-2" />
              <h3 className="text-base font-bold text-white">
                {resort.snotel ? 'SNOTEL readings could not be loaded' : 'No USDA SNOTEL Station Linked'}
              </h3>
              <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
                {resort.snotel
                  ? `${resort.snotel.name} is the station for this resort. Snow totals above use the weather model until it answers.`
                  : 'USDA NRCS SNOTEL telemetry covers the Western US & Alaska.'}
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Live Snow Depth
                  </div>
                  <div className="text-3xl font-extrabold font-mono-num text-white mt-1">
                    {formatSnow(snotel.currentSnowDepthIn, units, true)}
                  </div>
                  <div className="text-xs text-slate-400 mt-1 font-mono-num">
                    4p→now:{' '}
                    <span className={(snotel.overnightGainIn ?? 0) > 0 ? 'text-cyan-300' : 'text-slate-400'}>
                      {formatDepthChange(snotel.overnightGainIn, units)}
                    </span>{' '}
                    · 24h:{' '}
                    {formatDepthChange(snotel.change24hIn, units)}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Snow Water Equiv (SWE)
                  </div>
                  <div className="text-3xl font-extrabold font-mono-num text-sky-300 mt-1">
                    {formatSnow(snotel.currentSweIn, units, true)}
                  </div>
                  <div className="text-xs text-slate-400 mt-1 font-mono-num">
                    Median today: {formatSnow(snotel.medianSweIn, units, true)}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
                    <Gauge className="w-3.5 h-3.5 text-emerald-400" /> % of Median Normal
                  </div>
                  <div
                    className={`text-3xl font-extrabold font-mono-num mt-1 ${
                      snotel.percentOfNormal === null
                        ? 'text-slate-400'
                        : snotel.percentOfNormal >= 100
                        ? 'text-emerald-400'
                        : snotel.percentOfNormal >= 75
                        ? 'text-amber-300'
                        : 'text-rose-400'
                    }`}
                  >
                    {snotel.percentOfNormal !== null ? `${snotel.percentOfNormal}%` : '—'}
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-800 mt-2 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400"
                      style={{
                        width:
                          snotel.percentOfNormal === null
                            ? 0
                            : `${Math.min(100, Math.max(4, snotel.percentOfNormal / 1.5))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Typical Season Peak
                  </div>
                  <div className="text-2xl font-extrabold font-mono-num text-indigo-300 mt-1">
                    {formatSnow(snotel.medianPeakSweIn, units, true)} SWE
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    Peak {snotel.medianPeakDate ? `~${snotel.medianPeakDate}` : '—'} · Melt{' '}
                    {snotel.medianMeltoutDate ? `~${snotel.medianMeltoutDate}` : '—'}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 col-span-2 lg:col-span-1">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Primary Station
                  </div>
                  <div className="text-sm font-bold text-white mt-1 truncate">
                    {snotel.station.name}
                  </div>
                  <div className="text-xs text-slate-400 mt-1 font-mono-num">
                    {formatElevation(snotel.station.elevationFt, units)} · {formatDistance(snotel.station.distanceMi, units)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                    {snotel.lastUpdated ?? snotel.station.triplet}
                  </div>
                </div>
              </div>

              {/* Multi-Station Ground-Truth Stack (Snowbird / Palisades) */}
              {multiStations.length > 1 && (
                <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                  <h3 className="text-sm font-bold text-white mb-1">
                    Regional Multi-Station Ground-Truth Stack
                  </h3>
                  <p className="text-xs text-slate-400 mb-3">Once-a-day readings, so older than the live depth above</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {multiStations.map((st) => (
                      <div key={st.station.triplet} className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 flex items-center justify-between">
                        <div>
                          <div className="text-sm font-bold text-white">{st.station.name}</div>
                          <div className="text-xs text-slate-400 font-mono-num">
                            {formatElevation(st.station.elevationFt, units)} · {formatDistance(st.station.distanceMi, units)}
                          </div>
                        </div>
                        <div className="text-right font-mono-num">
                          <div className="text-lg font-extrabold text-sky-300">
                            {formatSnow(st.snowDepthIn, units, true)}
                          </div>
                          <div className="text-[11px] text-emerald-400">
                            {st.percentOfNormal !== null ? `${st.percentOfNormal}% norm` : `SWE ${formatSnow(st.sweIn, units, true)}`}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 48-Hour Live Hourly SNOTEL Snow Stake Chart */}
              {hourlyStakeData.length > 2 && (
                <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                  <h3 className="text-sm font-bold text-white mb-1">
                    48-Hour Live Hourly SNOTEL Snow Stake — {snotel.station.name}
                  </h3>
                  <p className="text-xs text-slate-400 mb-3">
                    Real-time hourly snow depth readings straight from USDA NRCS telemetry
                  </p>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={hourlyStakeData} margin={{ top: 8, right: 16, left: -8, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} />
                        <XAxis dataKey="time" tick={{ fill: CHART_TEXT, fontSize: 10 }} {...axisLabels(hourlyStakeData.map((h) => h.time), 12)} />
                        <YAxis tick={{ fill: seriesColor('#38bdf8'), fontSize: 11 }} unit={sUnit} domain={['dataMin - 2', 'dataMax + 2']} />
                        <Tooltip contentStyle={CHART_TOOLTIP} />
                        <Area type="monotone" dataKey="depth" name={`Hourly Snow Depth (${units === 'metric' ? 'cm' : 'in'})`} stroke={seriesColor('#22d3ee')} fill={seriesColor('#22d3ee')} fillOpacity={0.2} strokeWidth={2.5} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* 30-Day / Full-Season Snow Depth & SWE Chart */}
              <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      {snotelRange === 'season' ? 'Full-Season (Oct 1+)' : '30-Day'} Snowpack History — {snotel.station.name} SNOTEL
                    </h3>
                    <p className="text-xs text-slate-400">
                      Daily Snow Depth ({units === 'metric' ? 'cm' : 'in'}) vs Snow Water Equivalent ({units === 'metric' ? 'cm' : 'in'}) &amp; 30-year Historical Median SWE
                    </p>
                  </div>
                  {(snotel.seasonHistory?.length ?? 0) > (snotel.history?.length ?? 0) && (
                    <div className="inline-flex items-center bg-slate-950/90 border border-slate-800 rounded-xl p-1 self-start">
                      <button
                        type="button"
                        onClick={() => setSnotelRange('30d')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          snotelRange === '30d'
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        30 Days
                      </button>
                      <button
                        type="button"
                        onClick={() => setSnotelRange('season')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          snotelRange === 'season'
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Full Season (Oct 1+)
                      </button>
                    </div>
                  )}
                </div>

                <div className="h-64 sm:h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={snotelHistoryChartData}
                      margin={{ top: 8, right: 2, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} />
                      <XAxis dataKey="shortDate" tick={{ fill: CHART_TEXT, fontSize: 10 }} />
                      <YAxis yAxisId="depth" width={36} tick={{ fill: seriesColor('#38bdf8'), fontSize: 10 }} unit={sUnit} />
                      <YAxis yAxisId="swe" width={36} orientation="right" tick={{ fill: seriesColor('#34d399'), fontSize: 10 }} unit={sUnit} />
                      <Tooltip contentStyle={CHART_TOOLTIP} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area yAxisId="depth" type="monotone" dataKey="snowDepthDisp" name={`Snow Depth (${units === 'metric' ? 'cm' : 'in'})`} stroke={seriesColor('#38bdf8')} fill={seriesColor('#38bdf8')} fillOpacity={0.18} strokeWidth={2.5} />
                      <Line yAxisId="swe" type="monotone" dataKey="sweDisp" name={`SWE (${units === 'metric' ? 'cm' : 'in'})`} stroke={seriesColor('#34d399')} strokeWidth={2} dot={false} />
                      <Line yAxisId="swe" type="monotone" dataKey="medianSweDisp" name="30-Yr Median SWE" stroke={seriesColor('#94a3b8')} strokeDasharray="4 4" strokeWidth={1.8} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
