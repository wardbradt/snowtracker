import React, { useState } from 'react';
import {
  AlarmClock,
  Car,
  ChevronRight,
  Compass,
  ExternalLink,
  Mountain,
  Newspaper,
  ShieldAlert,
  Snowflake,
  Sparkles,
  Trophy,
  Wind,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ResortDetailResponse, SpotlightResponse } from '../../shared/types.ts';
import {
  confidenceBadgeClass,
  formatInches,
  snowTextClass,
} from '../utils/weather.ts';

interface SpotlightViewProps {
  data: SpotlightResponse | null;
  loading: boolean;
  onSelectResort: (resortId: string) => void;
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

const VerticalSnowLineBar: React.FC<{ detail: ResortDetailResponse }> = ({ detail }) => {
  const { resort, current } = detail;
  const minElev = Math.max(0, resort.baseElevationFt - 1500);
  const maxElev = resort.summitElevationFt + 1000;
  const pct = (ft: number) =>
    Math.max(0, Math.min(100, ((ft - minElev) / (maxElev - minElev)) * 100));

  const snowLinePct = pct(current.snowLevelFt);
  const basePct = pct(resort.baseElevationFt);
  const summitPct = pct(resort.summitElevationFt);

  return (
    <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-300">
          Live Wet-Bulb Snow Line
        </span>
        <span className="font-mono-num font-bold text-cyan-300">
          {current.snowLevelFt.toLocaleString()} ft ({detail.aspectGuidance.snowLineStatus})
        </span>
      </div>

      {/* Horizontal elevation gauge: left = valley/base, right = summit */}
      <div className="relative h-6 rounded-lg overflow-hidden bg-slate-900 border border-slate-800">
        {/* Rain/mix below snow line */}
        <div
          className="absolute inset-y-0 left-0 bg-gradient-to-r from-amber-500/25 to-amber-400/15"
          style={{ width: `${snowLinePct}%` }}
        />
        {/* Cold snow above snow line */}
        <div
          className="absolute inset-y-0 right-0 bg-gradient-to-r from-sky-500/25 to-cyan-400/35"
          style={{ left: `${snowLinePct}%` }}
        />
        {/* Base & Summit markers */}
        <div
          className="absolute inset-y-0 w-0.5 bg-emerald-400"
          style={{ left: `${basePct}%` }}
          title={`Base ${resort.baseElevationFt.toLocaleString()} ft`}
        />
        <div
          className="absolute inset-y-0 w-0.5 bg-purple-400"
          style={{ left: `${summitPct}%` }}
          title={`Summit ${resort.summitElevationFt.toLocaleString()} ft`}
        />
        {/* Snow line marker */}
        <div
          className="absolute inset-y-0 w-1 bg-cyan-300 shadow-[0_0_8px_#22d3ee]"
          style={{ left: `${snowLinePct}%` }}
        />
      </div>

      <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-400">
        <span className="text-emerald-300">Base {resort.baseElevationFt.toLocaleString()} ft</span>
        <span>Mid {resort.midElevationFt.toLocaleString()} ft</span>
        <span className="text-purple-300">Summit {resort.summitElevationFt.toLocaleString()} ft</span>
      </div>
    </div>
  );
};

const MountainHubCard: React.FC<{
  detail: ResortDetailResponse;
  isWinner: boolean;
  onOpenFull: () => void;
}> = ({ detail, isWinner, onOpenFull }) => {
  const {
    resort,
    totals,
    firstChair,
    windHolds,
    roadAccess,
    snotel,
    multiStations,
    localForecasters,
    aspectGuidance,
  } = detail;

  const hourlyStake = (snotel?.hourlyHistory ?? [])
    .filter((h) => h.snowDepthIn !== null)
    .slice(-24)
    .map((h) => ({
      time: h.time.slice(11, 16),
      depth: h.snowDepthIn,
    }));

  return (
    <div
      className={`rounded-2xl border overflow-hidden flex flex-col bg-slate-900/85 ${
        isWinner ? 'border-cyan-400/50 shadow-xl shadow-cyan-500/10' : 'border-slate-800'
      }`}
    >
      {/* Mountain Header */}
      <div className="p-3.5 sm:p-5 border-b border-slate-800 bg-gradient-to-r from-sky-500/10 via-slate-900 to-slate-900">
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <h2 className="text-lg sm:text-xl font-extrabold text-white">{resort.name}</h2>
              <span className="text-xs font-medium text-slate-400">
                {resort.regionLabel}
              </span>
              {isWinner && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                  <Trophy className="w-3 h-3" /> Edge
                </span>
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-1 font-mono-num">
              {resort.baseElevationFt.toLocaleString()}–{resort.summitElevationFt.toLocaleString()} ft · {detail.localTimeIso.slice(11, 16)} · WB {Math.round(detail.current.wetBulbF)}°F
            </p>
          </div>
          <button
            onClick={onOpenFull}
            className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-xl bg-sky-500 text-slate-950 font-bold text-xs hover:bg-sky-400 transition cursor-pointer shrink-0"
          >
            Forecast <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Big KPI row — 2x2 on phones, 4-col on sm+ */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3.5 sm:mt-4">
          <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
            <div className="text-[10px] uppercase text-slate-400 font-semibold">4p→8a Refill</div>
            <div className={`text-lg sm:text-xl font-extrabold font-mono-num ${snowTextClass(firstChair.overnightForecastSnowIn * 2)}`}>
              {formatInches(firstChair.overnightForecastSnowIn)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/30">
            <div className="text-[10px] uppercase text-sky-300 font-semibold">5-Day APEX</div>
            <div className="text-lg sm:text-xl font-extrabold font-mono-num text-cyan-300">
              {formatInches(totals.next5dIn)}
            </div>
            <div className="text-[10px] font-mono-num text-slate-400">
              {formatInches(totals.next5dMinIn)}–{formatInches(totals.next5dMaxIn)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
            <div className="text-[10px] uppercase text-slate-400 font-semibold">10-Day</div>
            <div className={`text-lg sm:text-xl font-extrabold font-mono-num ${snowTextClass(totals.next10dIn * 0.7)}`}>
              {formatInches(totals.next10dIn)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-950/75 border border-slate-800">
            <div className="text-[10px] uppercase text-slate-400 font-semibold">SNOTEL</div>
            <div className="text-lg sm:text-xl font-extrabold font-mono-num text-indigo-300">
              {formatInches(snotel?.currentSnowDepthIn)}
            </div>
            {snotel?.percentOfNormal !== null && snotel?.percentOfNormal !== undefined && (
              <div className="text-[10px] font-mono-num text-emerald-400">
                {snotel.percentOfNormal}% norm
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Body Sections */}
      <div className="p-3.5 sm:p-5 space-y-3.5 sm:space-y-4 flex-1">
        {/* 5:30 AM First Chair Verdict */}
        <div className="p-3 sm:p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <AlarmClock className="w-3.5 h-3.5 text-cyan-400" />
              First Chair Call ({firstChair.targetLabel})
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
          <p className="text-xs text-slate-300 leading-relaxed">{firstChair.summary}</p>
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 mt-2 text-[11px] font-mono-num text-slate-400">
            <span>Quality: <strong className="text-slate-200">{detail.powderQuality5d.label}</strong> ({detail.powderQuality5d.avgSlr}:1)</span>
            <span className={`px-1.5 py-0.2 rounded border text-[10px] ${confidenceBadgeClass(detail.confidence5d)}`}>
              {detail.confidence5d} Conf
            </span>
            {firstChair.overnightActualSnotelIn !== null && (
              <span className="text-cyan-300">
                SNOTEL 4p→now: {firstChair.overnightActualSnotelIn > 0 ? '+' : ''}{firstChair.overnightActualSnotelIn}&quot;
              </span>
            )}
          </div>
        </div>

        {/* Vertical Snow Line */}
        <VerticalSnowLineBar detail={detail} />

        {/* Zone-by-Zone Wind Hold Predictor */}
        <div className="p-3 sm:p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <Wind className="w-3.5 h-3.5 text-indigo-400" /> Lift Wind Hold Risk (12h)
            </span>
            <span className="text-[11px] text-slate-500">
              {aspectGuidance.prevailingWindDir} wind → loads {aspectGuidance.loadedAspects}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {windHolds.map((z) => (
              <div
                key={z.zoneName}
                className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800/90 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-200 truncate">
                    {z.zoneName}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono-num">
                    Peak {z.peakGust24hMph} mph (hold ~{z.holdThresholdMph})
                  </div>
                </div>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${riskPill(z.next12hRisk)}`}>
                  {z.next12hRisk}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Road & Canyon Access */}
        {roadAccess && (
          <div className="p-3 sm:p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Car className="w-3.5 h-3.5 text-sky-400" /> {roadAccess.corridorName}
              </span>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${roadPill(roadAccess.severity)}`}>
                {roadAccess.overallStatus}
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">{roadAccess.summary}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              {roadAccess.officialLinks.map((lnk) => (
                <a
                  key={lnk.url}
                  href={lnk.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-sky-300 hover:border-sky-400"
                >
                  {lnk.label} <ExternalLink className="w-3 h-3" />
                </a>
              ))}
            </div>
          </div>
        )}

        {/* Hourly SNOTEL Snow Stake + Multi-Station Stack */}
        {hourlyStake.length > 2 && (
          <div className="p-3 sm:p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Mountain className="w-3.5 h-3.5 text-emerald-400" /> 24h Hourly SNOTEL Stake
              </span>
              <span className="text-[11px] font-mono-num text-slate-400">
                {snotel?.station.name} ({snotel?.station.elevationFt.toLocaleString()} ft)
              </span>
            </div>
            <div className="h-24">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={hourlyStake} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                  <XAxis dataKey="time" tick={{ fill: '#64748b', fontSize: 9 }} interval={5} />
                  <YAxis tick={{ fill: '#64748b', fontSize: 9 }} domain={['dataMin - 2', 'dataMax + 2']} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: 8,
                      fontSize: 11,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="depth"
                    name="Snow Depth (in)"
                    stroke="#38bdf8"
                    fill="#38bdf8"
                    fillOpacity={0.2}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            {multiStations.length > 1 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-800/80">
                {multiStations.map((st) => (
                  <div key={st.station.triplet} className="flex sm:block items-center justify-between text-[11px]">
                    <div className="text-slate-400 truncate pr-2">{st.station.name}</div>
                    <div className="font-mono-num font-bold text-slate-200 shrink-0">
                      {formatInches(st.snowDepthIn)}{' '}
                      {st.percentOfNormal ? (
                        <span className="text-emerald-400 font-normal">({st.percentOfNormal}%)</span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Local Meteorologist & Avalanche Forecaster Pulse */}
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
            <Newspaper className="w-3.5 h-3.5" /> Local Meteorologist & Forecaster Pulse
          </div>

          {/* APEX Synthesis */}
          <p className="text-xs text-slate-200 font-medium leading-relaxed">
            {localForecasters.apexSynthesis.headline}
          </p>

          {/* Avalanche Center Forecaster Bottom Line */}
          {localForecasters.avalancheBrief && (
            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-200 flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3 text-amber-400" />
                  {localForecasters.avalancheBrief.centerName}
                  {localForecasters.avalancheBrief.author && (
                    <span className="text-slate-400 font-normal">
                      · {localForecasters.avalancheBrief.author}
                    </span>
                  )}
                </span>
                <span
                  className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded"
                  style={{
                    backgroundColor: localForecasters.avalancheBrief.color,
                    color: localForecasters.avalancheBrief.dangerLevel === 2 ? '#0f172a' : '#fff',
                  }}
                >
                  {localForecasters.avalancheBrief.danger}
                </span>
              </div>
              {localForecasters.avalancheBrief.weatherDiscussion ? (
                <p className="text-[11px] text-slate-300 line-clamp-3 leading-relaxed">
                  <strong className="text-sky-300">Mtn Weather:</strong>{' '}
                  {localForecasters.avalancheBrief.weatherDiscussion}
                </p>
              ) : (
                localForecasters.avalancheBrief.bottomLine && (
                  <p className="text-[11px] text-slate-300 line-clamp-3 leading-relaxed">
                    {localForecasters.avalancheBrief.bottomLine}
                  </p>
                )
              )}
            </div>
          )}

          {/* Latest Regional Ski Meteorologist Blog Post */}
          {localForecasters.localBlogPosts[0] && (
            <a
              href={localForecasters.localBlogPosts[0].link}
              target="_blank"
              rel="noreferrer"
              className="block p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 hover:border-sky-500/50 transition"
            >
              <div className="flex items-center justify-between gap-2 text-[10px] text-cyan-300 font-semibold">
                <span>
                  {localForecasters.localBlogPosts[0].source} · {localForecasters.localBlogPosts[0].author}
                </span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </div>
              <div className="text-xs font-semibold text-white mt-0.5">
                {localForecasters.localBlogPosts[0].title}
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                {localForecasters.localBlogPosts[0].excerpt}
              </p>
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

export const SpotlightView: React.FC<SpotlightViewProps> = ({
  data,
  loading,
  onSelectResort,
}) => {
  const [mobileFocus, setMobileFocus] = useState<'both' | 'snowbird' | 'palisades'>('both');

  if (loading && !data) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 text-center">
        <Snowflake className="w-8 h-8 text-cyan-400 animate-spin mx-auto mb-3" />
        <p className="text-slate-200 font-medium">
          Loading Snowbird (Wasatch) vs. Palisades Tahoe (Sierra) Command Center...
        </p>
        <p className="text-xs text-slate-400 mt-1">
          Pulling 5-model Wet-Bulb APEX, Hourly SNOTEL stakes, Caltrans I-80/SR-89 chain controls, UAC/SAC & local meteorologist feeds
        </p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center text-slate-400">
        Unable to load Snowbird vs. Palisades spotlight right now.
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-6">
      {/* Strike Mission Winner Hero */}
      <div className="rounded-2xl bg-gradient-to-r from-sky-500/15 via-indigo-500/10 to-slate-900 border border-sky-500/35 p-4 sm:p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5 sm:gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-cyan-300">
              <Sparkles className="w-3.5 h-3.5" /> Wasatch vs. Tahoe Strike-Mission Hub
            </div>
            <h1 className="text-lg sm:text-2xl font-extrabold text-white tracking-tight">
              {data.winner.headline}
            </h1>
            <div className="flex flex-wrap gap-1.5 sm:gap-2">
              {data.winner.reasons.map((r, i) => (
                <span
                  key={i}
                  className="text-[11px] sm:text-xs px-2.5 py-1 rounded-lg bg-slate-950/75 border border-slate-700/80 text-slate-200"
                >
                  {r}
                </span>
              ))}
            </div>
          </div>
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <Compass className="w-5 h-5 text-sky-400" />
            <div className="text-xs text-slate-400">
              <div className="font-semibold text-slate-200">Live 5:30 AM Ops</div>
              <div>Wind Holds · Caltrans/LCC · Hourly SNOTEL</div>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Mountain Quick-Switcher (hidden on xl side-by-side desktop) */}
      <div className="grid xl:hidden grid-cols-3 gap-1.5 bg-slate-900/90 p-1.5 rounded-2xl border border-slate-800">
        {(
          [
            { id: 'both', label: 'Both' },
            { id: 'snowbird', label: `Snowbird (${formatInches(data.snowbird.totals.next5dIn)})` },
            { id: 'palisades', label: `Palisades (${formatInches(data.palisades.totals.next5dIn)})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setMobileFocus(tab.id)}
            className={`py-2 px-2 rounded-xl text-xs font-bold transition truncate cursor-pointer ${
              mobileFocus === tab.id
                ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                : 'text-slate-400 border border-transparent'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Head-to-Head Side-by-Side Columns */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6">
        <div className={mobileFocus === 'palisades' ? 'hidden xl:block' : 'block'}>
          <MountainHubCard
            detail={data.snowbird}
            isWinner={data.winner.resortId === 'snowbird'}
            onOpenFull={() => onSelectResort('snowbird')}
          />
        </div>
        <div className={mobileFocus === 'snowbird' ? 'hidden xl:block' : 'block'}>
          <MountainHubCard
            detail={data.palisades}
            isWinner={data.winner.resortId === 'palisades-tahoe'}
            onOpenFull={() => onSelectResort('palisades-tahoe')}
          />
        </div>
      </div>
    </div>
  );
};
