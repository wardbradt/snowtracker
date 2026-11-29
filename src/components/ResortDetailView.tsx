import React, { useEffect, useState } from 'react';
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
  Layers,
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
import type {
  CustomLocationResult,
  ElevationBand,
  ResortDetailResponse,
} from '../../shared/types.ts';
import { getCustomForecast, getResortDetail } from '../api.ts';
import {
  confidenceBadgeClass,
  formatHourLabel,
  formatInches,
  formatShortDate,
  snowHeatColor,
  snowTextClass,
  weatherCodeLabel,
  windDirectionLabel,
} from '../utils/weather.ts';
import { SnowTimelineChart } from './SnowTimelineChart.tsx';

type DetailSubTab = 'forecast' | 'ops' | 'forecasters' | 'models' | 'snotel';

interface ResortDetailViewProps {
  resortId?: string;
  customLocation?: CustomLocationResult;
  isFavorite: boolean;
  onToggleFavorite?: () => void;
  onBack: () => void;
}

function riskPill(risk: 'Low' | 'Elevated' | 'Likely Hold'): string {
  if (risk === 'Likely Hold') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (risk === 'Elevated') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
}

function roadPill(sev: 'clear' | 'caution' | 'restricted'): string {
  if (sev === 'restricted') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (sev === 'caution') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
}

export const ResortDetailView: React.FC<ResortDetailViewProps> = ({
  resortId,
  customLocation,
  isFavorite,
  onToggleFavorite,
  onBack,
}) => {
  const [band, setBand] = useState<ElevationBand>('mid');
  const [subTab, setSubTab] = useState<DetailSubTab>('forecast');
  const [data, setData] = useState<ResortDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedAlertId, setExpandedAlertId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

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
              country: customLocation.countryCode || 'US',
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
  }, [resortId, customLocation, band]);

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    });
  };

  if (loading && !data) {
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

  if (error || !data) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center">
        <p className="text-rose-300 mb-4">{error ?? 'No forecast data available.'}</p>
        <button
          onClick={onBack}
          className="px-4 py-2 rounded-xl bg-slate-800 text-white text-sm cursor-pointer"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  const {
    resort,
    current,
    totals,
    firstChair,
    windHolds,
    roadAccess,
    aspectGuidance,
    daily,
    hourly,
    models,
    snotel,
    multiStations,
    alerts,
    localForecasters,
  } = data;
  const wx = weatherCodeLabel(current.weatherCode);

  const hourly72 = hourly.slice(0, 72).map((h) => ({
    ...h,
    shortTime: `${formatShortDate(h.time.slice(0, 10))} ${formatHourLabel(h.time)}`,
  }));

  const cumulativeModelChartData = daily.map((d, dayIdx) => {
    const row: Record<string, string | number> = {
      day: `${d.dayName} ${formatShortDate(d.date)}`,
    };
    for (const m of models) {
      const cum = m.dailySnow.slice(0, dayIdx + 1).reduce((a, b) => a + b, 0);
      row[m.id] = Math.round(cum * 10) / 10;
    }
    return row;
  });

  const maxDailySnow = Math.max(4, ...daily.map((d) => d.snowIn));

  const hourlyStakeData = (snotel?.hourlyHistory ?? [])
    .filter((h) => h.snowDepthIn !== null)
    .map((h) => ({
      time: `${h.time.slice(5, 10)} ${h.time.slice(11, 16)}`,
      depth: h.snowDepthIn,
      tempF: h.tempF,
    }));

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
              {resort.state} · {resort.regionLabel}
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
            <button
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 border border-slate-700 text-slate-300 hover:border-sky-500 hover:text-sky-300 transition cursor-pointer"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
              {copiedLink ? 'Link Copied!' : 'Share'}
            </button>
            {resort.webcamUrl && (
              <a
                href={resort.webcamUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 border border-slate-700 text-slate-300 hover:border-sky-500 hover:text-sky-300 transition"
              >
                <Camera className="w-3.5 h-3.5" /> Webcams
              </a>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Base {resort.baseElevationFt.toLocaleString()} ft → Summit{' '}
              {resort.summitElevationFt.toLocaleString()} ft ({resort.verticalFt.toLocaleString()} ft vert)
            </span>
            <span className="text-cyan-300 font-medium">
              Forecasting at {data.queriedElevationFt.toLocaleString()} ft ({band}) · Local {data.localTimeIso.slice(11, 16)}
            </span>
          </p>
        </div>

        {/* Elevation Band Switcher — full-width 3-col on mobile */}
        <div className="w-full lg:w-auto grid grid-cols-3 lg:flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-2xl border border-slate-800">
          {(
            [
              { id: 'base', label: 'Base', ft: resort.baseElevationFt },
              { id: 'mid', label: 'Mid-Mtn', ft: resort.midElevationFt },
              { id: 'summit', label: 'Summit', ft: resort.summitElevationFt },
            ] as const
          ).map((b) => {
            const active = band === b.id;
            return (
              <button
                key={b.id}
                onClick={() => setBand(b.id)}
                className={`px-2.5 sm:px-3.5 py-2 rounded-xl text-center lg:text-left transition cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 border border-sky-400/40 text-white'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                <div className="text-xs font-semibold leading-tight">{b.label}</div>
                <div className="text-[11px] font-mono-num text-slate-400 mt-0.5">
                  {b.ft.toLocaleString()} ft
                </div>
              </button>
            );
          })}
        </div>
      </div>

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

      {/* 30-Day OpenSnow-Style Past + Future Snow Timeline */}
      {data.timeline && (
        <SnowTimelineChart timeline={data.timeline} />
      )}

      {/* 5:30 AM First Chair Quick Call Strip */}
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
                color: firstChair.verdictColor,
              }}
            >
              {firstChair.verdict}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{firstChair.summary}</p>
        </div>
        <div className="grid grid-cols-3 sm:flex items-center gap-2 sm:gap-5 shrink-0 font-mono-num text-xs border-t lg:border-t-0 pt-3 lg:pt-0 border-slate-800">
          <div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 uppercase">4p→8a Refill</div>
            <div className="text-sm sm:text-base font-extrabold text-cyan-300">
              {formatInches(firstChair.overnightForecastSnowIn)}
            </div>
          </div>
          <div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 uppercase">9am Temp/Wind</div>
            <div className="text-xs sm:text-sm font-bold text-slate-200">
              {firstChair.firstChairTempF}° · {firstChair.firstChairWindMph}g{firstChair.firstChairGustMph}m
            </div>
          </div>
          <div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 uppercase">Snow Level</div>
            <div className="text-xs sm:text-sm font-bold text-sky-300">
              {current.snowLevelFt.toLocaleString()} ft
            </div>
          </div>
        </div>
      </div>

      {/* Top KPI Cards — Balanced 2-col grid on mobile (no orphan cards), 6-col on desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5 sm:gap-3">
        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
          <div className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Next 24h
          </div>
          <div className={`text-2xl font-extrabold font-mono-num mt-1 ${snowTextClass(totals.next24hIn * 2)}`}>
            {formatInches(totals.next24hIn)}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono-num">
            48h: {formatInches(totals.next48hIn)}
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-sky-500/15 to-slate-900 border border-sky-500/30">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-sky-300 font-semibold">
              5-Day APEX
            </span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded border ${confidenceBadgeClass(
                data.confidence5d
              )}`}
            >
              {data.confidence5d}
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold font-mono-num text-cyan-300 mt-1">
            {formatInches(totals.next5dIn)}
          </div>
          <div className="text-[11px] sm:text-xs text-slate-400 mt-0.5 font-mono-num">
            {formatInches(totals.next5dMinIn)}–{formatInches(totals.next5dMaxIn)}
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
          <div className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            10d / Season
          </div>
          <div className={`text-2xl font-extrabold font-mono-num mt-1 ${snowTextClass(totals.next10dIn * 0.7)}`}>
            {formatInches(totals.next10dIn)}
          </div>
          <div className="text-xs text-indigo-300 mt-1 font-mono-num">
            Season: {snotel?.seasonSnowIn !== null && snotel?.seasonSnowIn !== undefined ? `${snotel.seasonSnowIn}"` : '—'}
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800 col-span-1 lg:order-5">
          <div className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold flex items-center justify-between">
            <span>Right Now</span>
            <span>{wx.emoji}</span>
          </div>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span className="text-2xl font-extrabold font-mono-num text-white">
              {Math.round(current.tempF)}°F
            </span>
            <span className="text-[10.5px] font-mono-num text-cyan-300">
              WB {Math.round(current.wetBulbF)}°
            </span>
          </div>
          <div className="text-[10.5px] sm:text-[11px] text-slate-400 mt-1 space-y-0.5 font-mono-num">
            <div className="truncate">
              {Math.round(current.windMph)}g{Math.round(current.windGustMph)}m {windDirectionLabel(current.windDirDeg)}
            </div>
            <div className="text-sky-300 truncate">
              RH {current.humidityPct}% · {aspectGuidance.snowLineStatus}
            </div>
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800 col-span-2 lg:col-span-2 lg:order-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              5-Day Powder Quality (Wet-Bulb SLR)
            </span>
            <span className="text-xs font-mono-num font-bold text-cyan-300 shrink-0">
              {data.powderQuality5d.avgSlr}:1 SLR
            </span>
          </div>
          <div className="flex items-center gap-2 mt-1.5">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: data.powderQuality5d.color }}
            />
            <span className="text-base font-bold text-white">
              {data.powderQuality5d.label}
            </span>
            {data.powderQuality5d.score > 0 && (
              <span className="text-xs font-mono-num text-slate-400">
                ({data.powderQuality5d.score}/100)
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1 line-clamp-2">
            {data.powderQuality5d.summary}
          </p>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 sm:gap-1.5 border-b border-slate-800 pb-1 overflow-x-auto no-scrollbar scroll-touch -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
        {(
          [
            { id: 'forecast', label: '10-Day & Hourly', icon: <Snowflake className="w-4 h-4" /> },
            { id: 'ops', label: 'Wind Holds & Roads', icon: <Wind className="w-4 h-4" /> },
            { id: 'forecasters', label: 'Forecasters', icon: <Newspaper className="w-4 h-4" /> },
            { id: 'models', label: 'Models', icon: <Layers className="w-4 h-4" /> },
            {
              id: 'snotel',
              label: snotel ? `SNOTEL (${formatInches(snotel.currentSnowDepthIn)})` : 'SNOTEL',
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

      {/* TAB 1: 10-DAY & HOURLY FORECAST */}
      {subTab === 'forecast' && (
        <div className="space-y-4 sm:space-y-6">
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-white">10-Day Snowfall & Conditions</h2>
                <p className="text-[11px] sm:text-xs text-slate-400">
                  AM / PM / Night · Wet-Bulb SLR at {data.queriedElevationFt.toLocaleString()} ft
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
              {daily.map((d) => {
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
                        {formatInches(d.snowIn)}
                      </div>
                      <div className="text-[10px] font-mono-num text-slate-500 mb-1.5">
                        {formatInches(d.snowMinIn)}–{formatInches(d.snowMaxIn)}
                      </div>
                      <div className="w-full h-14 bg-slate-900 rounded-md flex items-end p-1">
                        <div
                          className="w-full rounded-sm transition-all"
                          style={{
                            height: `${barH}%`,
                            backgroundColor: snowHeatColor(d.snowIn * 2),
                          }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1 text-[10px] font-mono-num border-t border-slate-800/80 pt-2">
                      <div className="flex justify-between text-slate-400">
                        <span>AM/PM</span>
                        <span className="text-slate-200">
                          {d.amSnowIn.toFixed(0)}/{d.pmSnowIn.toFixed(0)}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>Night</span>
                        <span className="text-sky-300">{formatInches(d.nightSnowIn)}</span>
                      </div>
                      {d.rainIn >= 0.05 && (
                        <div className="flex items-center justify-between text-amber-400">
                          <span className="flex items-center gap-0.5">
                            <Droplets className="w-2.5 h-2.5" /> Rain
                          </span>
                          <span>{d.rainIn.toFixed(2)}&quot;</span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-300 pt-1 border-t border-slate-800/60">
                        <span className="text-rose-300">{d.tempHighF}°</span>
                        <span className="text-sky-300">{d.tempLowF}°</span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>SLR</span>
                        <span>{d.avgSlr}:1</span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>Wind</span>
                        <span>{d.windMaxMph}m</span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>SnwLvl</span>
                        <span>{(d.snowLevelAvgFt / 1000).toFixed(1)}k</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-3.5 sm:p-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5 mb-1">
                <TrendingUp className="w-4 h-4 text-cyan-400" />
                72-Hour Storm Timeline (From Local Now)
              </h3>
              <p className="text-xs text-slate-400 mb-3">
                Hourly snowfall rate (in/hr) vs cumulative storm total (in)
              </p>
              <div className="h-56 sm:h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={hourly72} margin={{ top: 8, right: 2, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="shortTime" tick={{ fill: '#64748b', fontSize: 10 }} interval={11} />
                    <YAxis yAxisId="left" width={32} tick={{ fill: '#38bdf8', fontSize: 10 }} unit='"' />
                    <YAxis yAxisId="right" width={32} orientation="right" tick={{ fill: '#22d3ee', fontSize: 10 }} unit='"' />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12, fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar yAxisId="left" dataKey="snowIn" name="Hourly Snow (in)" fill="#0ea5e9" radius={[3, 3, 0, 0]} />
                    <Area yAxisId="right" type="monotone" dataKey="cumulativeSnowIn" name="Cumulative (in)" stroke="#22d3ee" fill="#22d3ee" fillOpacity={0.14} strokeWidth={2} />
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
                Base ({resort.baseElevationFt.toLocaleString()} ft) · Summit ({resort.summitElevationFt.toLocaleString()} ft)
              </p>
              <div className="h-56 sm:h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={hourly72} margin={{ top: 8, right: 2, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="shortTime" tick={{ fill: '#64748b', fontSize: 10 }} interval={11} />
                    <YAxis
                      yAxisId="elev"
                      width={36}
                      tick={{ fill: '#94a3b8', fontSize: 10 }}
                      tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}k`}
                      domain={[
                        (min: number) => Math.max(0, Math.min(min, resort.baseElevationFt) - 1000),
                        (max: number) => Math.max(max, resort.summitElevationFt) + 1000,
                      ]}
                    />
                    <YAxis yAxisId="temp" width={32} orientation="right" tick={{ fill: '#fb7185', fontSize: 10 }} unit="°" />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12, fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <ReferenceLine yAxisId="elev" y={resort.baseElevationFt} stroke="#34d399" strokeDasharray="4 4" label={{ value: 'Base', fill: '#34d399', fontSize: 10, position: 'insideBottomLeft' }} />
                    <ReferenceLine yAxisId="elev" y={resort.summitElevationFt} stroke="#a78bfa" strokeDasharray="4 4" label={{ value: 'Summit', fill: '#a78bfa', fontSize: 10, position: 'insideTopLeft' }} />
                    <Area yAxisId="elev" type="monotone" dataKey="snowLevelFt" name="Snow Level (ft)" stroke="#38bdf8" fill="#38bdf8" fillOpacity={0.12} strokeWidth={2} />
                    <Line yAxisId="temp" type="monotone" dataKey="wetBulbF" name="Wet-Bulb (°F)" stroke="#22d3ee" dot={false} strokeWidth={1.8} />
                    <Line yAxisId="temp" type="monotone" dataKey="tempF" name="Air Temp (°F)" stroke="#fb7185" dot={false} strokeWidth={1.3} strokeDasharray="3 3" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: WIND HOLDS, ROADS & ASPECT GUIDANCE */}
      {subTab === 'ops' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Lift Zone Wind Holds */}
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Wind className="w-4 h-4 text-indigo-400" /> Zone-by-Zone Lift Wind Hold Predictor
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Estimated from elevation-scaled ridge gusts over the next 12–24 hours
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
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${riskPill(z.next12hRisk)}`}>
                        {z.next12hRisk}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num text-slate-400 pt-1 border-t border-slate-800/70">
                      <span>24h Peak Gust: <strong className="text-slate-200">{z.peakGust24hMph} mph</strong> (hold ~{z.holdThresholdMph} mph)</span>
                      <span className="text-sky-300 font-sans">{z.clearingWindow}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Road & Canyon Access + Aspect Guide */}
            <div className="space-y-6">
              {roadAccess ? (
                <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-white flex items-center gap-2">
                        <Car className="w-4 h-4 text-sky-400" /> {roadAccess.corridorName}
                      </h2>
                      <p className="text-[11px] text-slate-400">{roadAccess.sourceLabel} · {roadAccess.updatedAt}</p>
                    </div>
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${roadPill(roadAccess.severity)}`}>
                      {roadAccess.overallStatus}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{roadAccess.summary}</p>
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
                    Live Caltrans / UDOT corridor monitoring is currently enabled for Snowbird (SR-210 LCC) and Tahoe resorts (I-80 / SR-89).
                  </p>
                </div>
              )}

              {/* Aspect Wind-Loading & Surface Guidance */}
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
                <p className="text-xs text-slate-300 leading-relaxed">{aspectGuidance.surfaceNote}</p>
              </div>
            </div>
          </div>

          {/* 72h Ridge Wind & Gust Chart */}
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5 mb-3">
              <Wind className="w-4 h-4 text-indigo-400" /> 72-Hour Ridge Wind & Gusts
            </h3>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={hourly72} margin={{ top: 5, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="shortTime" tick={{ fill: '#64748b', fontSize: 10 }} interval={11} />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} unit=" mph" />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <ReferenceLine y={40} stroke="#f59e0b" strokeDasharray="3 3" label={{ value: 'Wind Hold Zone', fill: '#f59e0b', fontSize: 10, position: 'insideTopRight' }} />
                  <Line type="monotone" dataKey="windMph" name="Sustained (mph)" stroke="#818cf8" dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="windGustMph" name="Gusts (mph)" stroke="#f59e0b" dot={false} strokeWidth={1.5} strokeDasharray="4 2" />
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
              {localForecasters.apexSynthesis.headline}
            </h2>
            <ul className="space-y-2">
              {localForecasters.apexSynthesis.bullets.map((b, i) => (
                <li key={i} className="text-sm text-slate-200 leading-relaxed flex items-start gap-2">
                  <span className="text-cyan-400 mt-0.5">•</span>
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Avalanche Center Named Forecaster Brief */}
            {localForecasters.avalancheBrief && (
              <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" /> {localForecasters.avalancheBrief.centerName}
                    </div>
                    <h3 className="text-base font-bold text-white mt-0.5">
                      {localForecasters.avalancheBrief.zoneName}
                      {localForecasters.avalancheBrief.author && (
                        <span className="text-xs font-normal text-slate-400 ml-2">
                          by {localForecasters.avalancheBrief.author}
                        </span>
                      )}
                    </h3>
                  </div>
                  <span
                    className="px-2.5 py-1 rounded-lg text-xs font-extrabold uppercase shrink-0"
                    style={{
                      backgroundColor: localForecasters.avalancheBrief.color,
                      color: localForecasters.avalancheBrief.dangerLevel === 2 ? '#0f172a' : '#fff',
                    }}
                  >
                    {localForecasters.avalancheBrief.danger}
                  </span>
                </div>

                {localForecasters.avalancheBrief.weatherDiscussion && (
                  <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/25 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                      Local Mountain Weather Discussion
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-line">
                      {localForecasters.avalancheBrief.weatherDiscussion}
                    </p>
                  </div>
                )}

                {localForecasters.avalancheBrief.bottomLine && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Forecaster Bottom Line
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                      {localForecasters.avalancheBrief.bottomLine}
                    </p>
                  </div>
                )}

                <a
                  href={localForecasters.avalancheBrief.link}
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
              {localForecasters.localBlogPosts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No regional meteorologist RSS blogs linked for this region yet.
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
                          {new Date(post.publishedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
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
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: m.color }} />
                    <span className="font-bold text-white text-sm">{m.name}</span>
                  </div>
                  <span className="font-mono-num text-lg font-extrabold text-cyan-300">
                    {formatInches(m.total5dIn)}
                    <span className="text-[11px] font-normal text-slate-400 ml-1">5d</span>
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1">{m.description}</p>
                <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-slate-800/80 text-center font-mono-num">
                  <div>
                    <div className="text-[10px] text-slate-500">24h</div>
                    <div className="text-sm font-semibold text-slate-200">{formatInches(m.total24hIn)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">72h</div>
                    <div className="text-sm font-semibold text-slate-200">{formatInches(m.total72hIn)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">10-Day</div>
                    <div className="text-sm font-semibold text-sky-300">{formatInches(m.total10dIn)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
            <h3 className="text-sm font-bold text-white mb-1">
              10-Day Cumulative Snowfall — Model Spaghetti Comparison
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Compare spread across ECMWF (Euro), NOAA GFS, HRRR/Best Match, GEM, ICON, and our APEX Consensus Blend.
            </p>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={cumulativeModelChartData} margin={{ top: 8, right: 16, left: -8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="day" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} unit='"' />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {models.map((m) => (
                    <Line
                      key={m.id}
                      type="monotone"
                      dataKey={m.id}
                      name={m.shortName}
                      stroke={m.color}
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
                    {daily.map((d) => (
                      <th key={d.date} className="py-3 px-2 text-center font-mono-num">
                        <div>{d.dayName}</div>
                        <div className="text-[10px] text-slate-500">{formatShortDate(d.date)}</div>
                      </th>
                    ))}
                    <th className="py-3 px-3 sm:px-4 text-right text-cyan-300">10d Sum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono-num text-xs">
                  {models.map((m) => (
                    <tr key={m.id} className={m.id === 'apex' ? 'bg-cyan-500/10 font-bold' : 'hover:bg-slate-800/40'}>
                      <td className={`py-3 px-3 sm:px-4 font-sans sticky left-0 z-10 ${m.id === 'apex' ? 'bg-[#0c2132]' : 'bg-slate-900'}`}>
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: m.color }} />
                          <span className="text-slate-100 whitespace-nowrap">{m.shortName || m.name}</span>
                        </div>
                      </td>
                      {m.dailySnow.map((val, i) => (
                        <td key={i} className={`py-3 px-2 text-center ${snowTextClass(val * 2)}`}>
                          {val >= 0.1 ? formatInches(val) : '—'}
                        </td>
                      ))}
                      <td className="py-3 px-3 sm:px-4 text-right font-bold text-cyan-300">
                        {formatInches(m.total10dIn)}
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
              <h3 className="text-base font-bold text-white">No USDA SNOTEL Station Linked</h3>
              <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
                USDA NRCS SNOTEL telemetry covers the Western US & Alaska.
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
                    {formatInches(snotel.currentSnowDepthIn)}
                  </div>
                  <div className="text-xs text-slate-400 mt-1 font-mono-num">
                    4p→now:{' '}
                    <span className={(snotel.overnightGainIn ?? 0) > 0 ? 'text-cyan-300' : 'text-slate-400'}>
                      {snotel.overnightGainIn !== null
                        ? `${snotel.overnightGainIn > 0 ? '+' : ''}${snotel.overnightGainIn}"`
                        : '—'}
                    </span>{' '}
                    · 24h:{' '}
                    {snotel.change24hIn !== null
                      ? `${snotel.change24hIn > 0 ? '+' : ''}${snotel.change24hIn}"`
                      : '—'}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Snow Water Equiv (SWE)
                  </div>
                  <div className="text-3xl font-extrabold font-mono-num text-sky-300 mt-1">
                    {formatInches(snotel.currentSweIn)}
                  </div>
                  <div className="text-xs text-slate-400 mt-1 font-mono-num">
                    Median today: {formatInches(snotel.medianSweIn)}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
                    <Gauge className="w-3.5 h-3.5 text-emerald-400" /> % of Median Normal
                  </div>
                  <div
                    className={`text-3xl font-extrabold font-mono-num mt-1 ${
                      (snotel.percentOfNormal ?? 0) >= 100
                        ? 'text-emerald-400'
                        : (snotel.percentOfNormal ?? 0) >= 75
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
                        width: `${Math.min(100, Math.max(4, (snotel.percentOfNormal ?? 0) / 1.5))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Typical Season Peak
                  </div>
                  <div className="text-2xl font-extrabold font-mono-num text-indigo-300 mt-1">
                    {formatInches(snotel.medianPeakSweIn)} SWE
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    Peak ~{snotel.medianPeakDate ?? 'Apr'} · Melt ~{snotel.medianMeltoutDate ?? 'Jun'}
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
                    {snotel.station.elevationFt.toLocaleString()} ft · {snotel.station.distanceMi} mi
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                    {snotel.lastUpdated ?? snotel.station.triplet}
                  </div>
                </div>
              </div>

              {/* Multi-Station Ground-Truth Stack (Snowbird / Palisades) */}
              {multiStations.length > 1 && (
                <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                  <h3 className="text-sm font-bold text-white mb-3">
                    Regional Multi-Station Ground-Truth Stack
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {multiStations.map((st) => (
                      <div key={st.station.triplet} className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 flex items-center justify-between">
                        <div>
                          <div className="text-sm font-bold text-white">{st.station.name}</div>
                          <div className="text-xs text-slate-400 font-mono-num">
                            {st.station.elevationFt.toLocaleString()} ft · {st.station.distanceMi} mi
                          </div>
                        </div>
                        <div className="text-right font-mono-num">
                          <div className="text-lg font-extrabold text-sky-300">
                            {formatInches(st.snowDepthIn)}
                          </div>
                          <div className="text-[11px] text-emerald-400">
                            {st.percentOfNormal !== null ? `${st.percentOfNormal}% norm` : `SWE ${formatInches(st.sweIn)}`}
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
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey="time" tick={{ fill: '#94a3b8', fontSize: 10 }} interval={7} />
                        <YAxis tick={{ fill: '#38bdf8', fontSize: 11 }} unit='"' domain={['dataMin - 2', 'dataMax + 2']} />
                        <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12, fontSize: 12 }} />
                        <Area type="monotone" dataKey="depth" name="Hourly Snow Depth (in)" stroke="#22d3ee" fill="#22d3ee" fillOpacity={0.2} strokeWidth={2.5} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* 30-Day Snow Depth & SWE Chart */}
              <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      30-Day Snowpack History — {snotel.station.name} SNOTEL
                    </h3>
                    <p className="text-xs text-slate-400">
                      Daily Snow Depth (in) vs Snow Water Equivalent (in) & 30-year Historical Median SWE
                    </p>
                  </div>
                </div>

                <div className="h-64 sm:h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={snotel.history.map((h) => ({ ...h, shortDate: formatShortDate(h.date) }))}
                      margin={{ top: 8, right: 2, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey="shortDate" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                      <YAxis yAxisId="depth" width={34} tick={{ fill: '#38bdf8', fontSize: 10 }} unit='"' />
                      <YAxis yAxisId="swe" width={34} orientation="right" tick={{ fill: '#34d399', fontSize: 10 }} unit='"' />
                      <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12, fontSize: 12 }} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area yAxisId="depth" type="monotone" dataKey="snowDepthIn" name="Snow Depth (in)" stroke="#38bdf8" fill="#38bdf8" fillOpacity={0.18} strokeWidth={2.5} />
                      <Line yAxisId="swe" type="monotone" dataKey="sweIn" name="SWE (in)" stroke="#34d399" strokeWidth={2} dot={false} />
                      <Line yAxisId="swe" type="monotone" dataKey="medianSweIn" name="30-Yr Median SWE" stroke="#94a3b8" strokeDasharray="4 4" strokeWidth={1.8} dot={false} />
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
