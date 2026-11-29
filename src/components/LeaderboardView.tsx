import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BarChart3,
  Check,
  ChevronRight,
  Compass,
  Flame,
  Gauge,
  GitCompareArrows,
  LayoutList,
  Mountain,
  RefreshCw,
  Snowflake,
  Star,
  Thermometer,
  Wind,
  X,
} from 'lucide-react';
import type {
  CustomLocationResult,
  PassType,
  RegionId,
  ResortLeaderboardItem,
} from '../../shared/types.ts';
import { REGIONS, RESORTS } from '../../shared/resorts.ts';
import {
  confidenceBadgeClass,
  formatElevation,
  formatElevationShort,
  formatShortDate,
  formatSnow,
  formatSnowInt,
  formatTemp,
  formatWindShort,
  snowHeatColor,
  snowTextClass,
} from '../utils/weather.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import { SnowTimelineChart } from './SnowTimelineChart.tsx';

type SortKey = 'snow5d' | 'snow24h' | 'snow10d' | 'snow15d' | 'seasonSnow' | 'snotelDepth' | 'pctNormal' | 'quality';
type ViewMode = 'timeline' | 'table';

interface LeaderboardViewProps {
  items: ResortLeaderboardItem[];
  loading: boolean;
  error: string | null;
  generatedAt: string | null;
  favorites: string[];
  onToggleFavorite: (resortId: string) => void;
  onSelectResort: (resortId: string) => void;
  onRefresh: () => void;
  alertResortIds: Set<string>;
  savedCustomLocations: CustomLocationResult[];
  onSelectCustomLocation: (loc: CustomLocationResult) => void;
  onRemoveCustomLocation: (id: string) => void;
  compareIds: string[];
  onToggleCompare: (resortId: string) => void;
  onOpenCompare: () => void;
  onCompareFavorites: () => void;
  onClearCompare: () => void;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  items,
  loading,
  error,
  generatedAt,
  favorites,
  onToggleFavorite,
  onSelectResort,
  onRefresh,
  alertResortIds,
  savedCustomLocations,
  onSelectCustomLocation,
  onRemoveCustomLocation,
  compareIds,
  onToggleCompare,
  onOpenCompare,
  onCompareFavorites,
  onClearCompare,
}) => {
  const { units } = useUnits();
  const [region, setRegion] = useState<'all' | RegionId>('all');
  const [passFilter, setPassFilter] = useState<'all' | PassType>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('snow5d');
  const [viewMode, setViewMode] = useState<ViewMode>('timeline');

  const top5d = useMemo(
    () => [...items].sort((a, b) => b.snow5dIn - a.snow5dIn)[0],
    [items]
  );
  const top24h = useMemo(
    () => [...items].sort((a, b) => b.snow24hIn - a.snow24hIn)[0],
    [items]
  );
  const deepestBase = useMemo(
    () =>
      [...items]
        .filter((i) => i.snotelDepthIn !== null)
        .sort((a, b) => (b.snotelDepthIn ?? 0) - (a.snotelDepthIn ?? 0))[0],
    [items]
  );

  const seasonLeader = useMemo(
    () =>
      [...items]
        .filter((i) => i.seasonSnowIn !== null)
        .sort((a, b) => (b.seasonSnowIn ?? 0) - (a.seasonSnowIn ?? 0))[0],
    [items]
  );

  const filtered = useMemo(() => {
    const list = items.filter((item) => {
      if (region !== 'all' && item.resort.region !== region) return false;
      if (passFilter !== 'all' && item.resort.pass !== passFilter) return false;
      if (favoritesOnly && !favorites.includes(item.resort.id)) return false;
      return true;
    });

    return list.sort((a, b) => {
      if (sortBy === 'snow24h') return b.snow24hIn - a.snow24hIn;
      if (sortBy === 'snow10d') return b.snow10dIn - a.snow10dIn;
      if (sortBy === 'snow15d') return b.snow15dIn - a.snow15dIn;
      if (sortBy === 'seasonSnow') return (b.seasonSnowIn ?? -1) - (a.seasonSnowIn ?? -1);
      if (sortBy === 'snotelDepth') return (b.snotelDepthIn ?? -1) - (a.snotelDepthIn ?? -1);
      if (sortBy === 'pctNormal') return (b.snotelPctNormal ?? -1) - (a.snotelPctNormal ?? -1);
      if (sortBy === 'quality') return b.powderQuality.score - a.powderQuality.score;
      return b.snow5dIn - a.snow5dIn;
    });
  }, [items, region, passFilter, favoritesOnly, favorites, sortBy]);

  if (loading && items.length === 0) {
    return (
      <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-8 sm:py-12 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 sm:h-28 rounded-2xl bg-slate-900/70 border border-slate-800 animate-pulse"
            />
          ))}
        </div>
        <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-6 sm:p-8 text-center">
          <Snowflake className="w-8 h-8 text-sky-400 animate-spin mx-auto mb-3" />
          <p className="text-slate-200 font-medium text-sm sm:text-base">
            Running 5-model Wet-Bulb APEX Blend & 30-day snow timelines across {RESORTS.length} resorts...
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Querying Open-Meteo (NBM 2.5km, ICON-CH, AROME, JMA, Euro, GFS, GEM) + USDA SNOTEL + NOAA NWS Alerts
          </p>
        </div>
      </div>
    );
  }

  if (error && items.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <div className="p-6 rounded-2xl bg-rose-500/10 border border-rose-500/30">
          <AlertTriangle className="w-8 h-8 text-rose-400 mx-auto mb-2" />
          <h3 className="text-base font-bold text-white">Could not load snow forecasts</h3>
          <p className="text-sm text-rose-200/80 mt-1">{error}</p>
          <button
            onClick={onRefresh}
            className="mt-4 px-4 py-2.5 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm hover:bg-sky-400 cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const maxDailyBar = Math.max(
    4,
    ...filtered.flatMap((i) => i.daily5d.map((d) => d.snowIn))
  );

  return (
    <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-6">
      {/* Mobile Compact Live Status Strip (replaces bulky 4th card on phones) */}
      <div className="flex sm:hidden items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          <span className="truncate">
            APEX 5-Model Blend
            {generatedAt && (
              <span className="font-mono-num text-slate-500">
                {' '}· {new Date(generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </span>
        </div>
        <button
          onClick={onRefresh}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 active:bg-slate-800 shrink-0"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Top Hero Storm Summary Cards (Horizontal snap-carousel on mobile, 4-col grid on desktop) */}
      <div className="flex sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 overflow-x-auto sm:overflow-visible snap-x snap-mandatory -mx-3.5 px-3.5 sm:mx-0 sm:px-0 no-scrollbar scroll-touch">
        {top5d && (
          <button
            onClick={() => onSelectResort(top5d.resort.id)}
            className="w-[82vw] max-w-[300px] sm:w-auto sm:max-w-none shrink-0 snap-start group text-left p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-sky-500/15 via-slate-900 to-slate-900 border border-sky-500/30 hover:border-sky-400/60 active:scale-[0.99] transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-sky-300 mb-1">
              <span className="flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5" /> 5-Day Storm Leader
              </span>
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-base sm:text-lg font-bold text-white truncate">
                {top5d.resort.name}, {top5d.resort.state}
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono-num text-cyan-300 shrink-0">
                {formatSnow(top5d.snow5dIn, units, true)}
              </div>
            </div>
            <div className="text-xs text-slate-400 mt-1 flex items-center justify-between gap-2">
              <span className="truncate">{top5d.powderQuality.label}</span>
              <span className="font-mono-num shrink-0">
                {formatSnow(top5d.snow5dMinIn, units, true)}–{formatSnow(top5d.snow5dMaxIn, units, true)}
              </span>
            </div>
          </button>
        )}

        {top24h && (
          <button
            onClick={() => onSelectResort(top24h.resort.id)}
            className="w-[82vw] max-w-[300px] sm:w-auto sm:max-w-none shrink-0 snap-start group text-left p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-slate-600 active:scale-[0.99] transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-cyan-400 mb-1">
              <span className="flex items-center gap-1.5">
                <Snowflake className="w-3.5 h-3.5" /> Next 24h Leader
              </span>
              <ChevronRight className="w-4 h-4 text-slate-500 group-hover:translate-x-0.5 transition" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-base sm:text-lg font-bold text-white truncate">
                {top24h.resort.name}, {top24h.resort.state}
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono-num text-sky-300 shrink-0">
                {formatSnow(top24h.snow24hIn, units, true)}
              </div>
            </div>
            <div className="text-xs text-slate-400 mt-1 flex items-center justify-between gap-2">
              <span>{formatTemp(top24h.tempNowF, units)} mid-mtn</span>
              <span className="font-mono-num shrink-0">Lvl {formatElevation(top24h.snowLevelNowFt, units)}</span>
            </div>
          </button>
        )}

        {(seasonLeader ?? deepestBase) && (
          <button
            onClick={() => onSelectResort((seasonLeader ?? deepestBase).resort.id)}
            className="w-[82vw] max-w-[300px] sm:w-auto sm:max-w-none shrink-0 snap-start group text-left p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-slate-600 active:scale-[0.99] transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-indigo-300 mb-1">
              <span className="flex items-center gap-1.5">
                <Mountain className="w-3.5 h-3.5" /> Season Snow Leader
              </span>
              <ChevronRight className="w-4 h-4 text-slate-500 group-hover:translate-x-0.5 transition" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-base sm:text-lg font-bold text-white truncate">
                {(seasonLeader ?? deepestBase).resort.name}, {(seasonLeader ?? deepestBase).resort.state}
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono-num text-indigo-300 shrink-0">
                {formatSnow((seasonLeader ?? deepestBase).seasonSnowIn, units, true)}
              </div>
            </div>
            <div className="text-xs text-slate-400 mt-1 flex items-center justify-between gap-2">
              <span className="truncate">Base {formatSnow((seasonLeader ?? deepestBase).snotelDepthIn, units, true)} (Oct 1+)</span>
              {(seasonLeader ?? deepestBase).snotelPctNormal !== null && (
                <span className="font-mono-num text-emerald-300 shrink-0">
                  {(seasonLeader ?? deepestBase).snotelPctNormal}% norm
                </span>
              )}
            </div>
          </button>
        )}

        <div className="hidden sm:flex p-4 rounded-2xl bg-slate-900/90 border border-slate-800 flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-400">
            <span className="flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-emerald-400" /> APEX Engine Status
            </span>
            <button
              onClick={onRefresh}
              className="text-slate-400 hover:text-sky-300 transition cursor-pointer"
              title="Refresh data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="mt-1">
            <div className="text-sm font-semibold text-white">
              30-Day Snow Timelines · Wet-Bulb SLR
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Past 15d + Last 24h SNOTEL + Next 15d 5-Model Blend at mid-mountain elevation.
            </p>
          </div>
          {generatedAt && (
            <div className="text-[11px] text-slate-500 mt-2 font-mono-num">
              Updated {new Date(generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </div>
          )}
        </div>
      </div>

      {/* Saved Backcountry / Custom Pins Strip */}
      {savedCustomLocations.length > 0 && (
        <div className="rounded-2xl bg-slate-900/75 border border-cyan-500/25 p-3 sm:p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5" /> Saved Backcountry Pins ({savedCustomLocations.length})
            </span>
            <span className="text-[11px] text-slate-500 hidden sm:inline">
              Drop more pins via Radar &amp; Map → Pin Anywhere
            </span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-touch">
            {savedCustomLocations.map((loc) => (
              <div
                key={loc.id}
                className="inline-flex items-center gap-2 pl-3 pr-1.5 py-1.5 rounded-xl bg-slate-950/90 border border-slate-800 hover:border-cyan-500/50 transition shrink-0"
              >
                <button
                  type="button"
                  onClick={() => onSelectCustomLocation(loc)}
                  className="text-left cursor-pointer"
                >
                  <div className="text-xs font-bold text-white leading-tight">{loc.name}</div>
                  <div className="text-[10px] font-mono-num text-cyan-300">
                    {formatElevation(loc.elevationFt, units)}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveCustomLocation(loc.id)}
                  aria-label={`Remove ${loc.name}`}
                  className="p-1 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3 bg-slate-900/70 p-2.5 sm:p-3.5 rounded-2xl border border-slate-800/90">
        {/* Regions */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-touch">
          {REGIONS.map((r) => (
            <button
              key={r.id}
              onClick={() => setRegion(r.id as 'all' | RegionId)}
              className={`px-3 py-2 sm:py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition cursor-pointer shrink-0 ${
                region === r.id
                  ? 'bg-sky-500 text-slate-950 font-semibold shadow-sm'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700/80'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {/* Right filters: Favorites, Pass, Sort, View Toggle */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <button
            onClick={() => setFavoritesOnly((v) => !v)}
            className={`flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
              favoritesOnly
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-700/80'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-amber-300' : ''}`} />
            Favs ({favorites.length})
          </button>

          {favorites.length >= 2 && (
            <button
              onClick={onCompareFavorites}
              className="flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl text-xs font-medium border bg-sky-500/10 text-sky-300 border-sky-500/35 hover:bg-sky-500/20 transition cursor-pointer"
              title="Compare up to 4 of your favorite resorts side-by-side"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              Compare Favs
            </button>
          )}

          <select
            value={passFilter}
            onChange={(e) => setPassFilter(e.target.value as 'all' | PassType)}
            aria-label="Filter by ski pass"
            className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-xl text-sm sm:text-xs font-medium bg-slate-800/90 text-slate-200 border border-slate-700 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Passes</option>
            <option value="Ikon">Ikon Pass</option>
            <option value="Epic">Epic Pass</option>
            <option value="Indy">Indy Pass</option>
            <option value="Independent">Independent</option>
          </select>

          <div className="col-span-2 sm:col-span-1 flex items-center gap-1.5 bg-slate-800/90 border border-slate-700 rounded-xl px-2.5 py-2 sm:py-1.5">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Sort resorts"
              className="w-full bg-transparent text-sm sm:text-xs font-medium text-slate-200 focus:outline-none"
            >
              <option value="snow5d">Sort: 5-Day Snow</option>
              <option value="snow24h">Sort: Next 24h</option>
              <option value="snow10d">Sort: 10-Day Snow</option>
              <option value="snow15d">Sort: 15-Day Snow</option>
              <option value="seasonSnow">Sort: Season Total</option>
              <option value="snotelDepth">Sort: SNOTEL Depth</option>
              <option value="pctNormal">Sort: % of Normal</option>
              <option value="quality">Sort: Powder Quality</option>
            </select>
          </div>

          <div className="hidden md:flex items-center bg-slate-950/80 border border-slate-700 rounded-xl p-0.5">
            <button
              onClick={() => setViewMode('timeline')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                viewMode === 'timeline'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="30-Day Snow Timeline Cards"
            >
              <BarChart3 className="w-3.5 h-3.5" /> Timelines
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Compact Table View"
            >
              <LayoutList className="w-3.5 h-3.5" /> Table
            </button>
          </div>
        </div>
      </div>

      {/* DEFAULT VIEW: 30-DAY SNOW TIMELINE CARDS FOR EVERY RESORT */}
      {viewMode === 'timeline' ? (
        <div className="space-y-3.5 sm:space-y-4">
          {filtered.length === 0 ? (
            <div className="p-10 sm:p-12 rounded-2xl bg-slate-900/80 border border-slate-800 text-center text-sm text-slate-400">
              No resorts match your current filters.
            </div>
          ) : (
            filtered.map((item) => {
              const isFav = favorites.includes(item.resort.id);
              const hasPowderAlert = alertResortIds.has(item.resort.id);

              return (
                <div
                  key={item.resort.id}
                  className="rounded-2xl bg-slate-900/85 border border-slate-800 hover:border-slate-600/90 transition overflow-hidden shadow-lg"
                >
                  {/* Card Top Bar */}
                  <div
                    onClick={() => onSelectResort(item.resort.id)}
                    className="px-3 sm:px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3 cursor-pointer hover:bg-slate-800/40 transition"
                  >
                    <div className="flex items-start sm:items-center justify-between gap-2 min-w-0">
                      <div className="flex items-start sm:items-center gap-2 min-w-0">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite(item.resort.id);
                          }}
                          className="p-2 -ml-1.5 -mt-1 sm:mt-0 rounded-xl hover:bg-slate-700/60 active:bg-slate-700 transition cursor-pointer shrink-0"
                          title={isFav ? 'Remove favorite' : 'Add to favorites'}
                          aria-label={isFav ? `Remove ${item.resort.name} from favorites` : `Add ${item.resort.name} to favorites`}
                        >
                          <Star
                            className={`w-4 h-4 ${
                              isFav
                                ? 'text-amber-400 fill-amber-400'
                                : 'text-slate-600 hover:text-slate-400'
                            }`}
                          />
                        </button>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <h3 className="text-base sm:text-lg font-extrabold text-white tracking-tight leading-snug">
                              {item.resort.name}
                            </h3>
                            <span className="text-xs font-medium text-slate-400">
                              {item.resort.state}
                              <span className="hidden sm:inline"> · {item.resort.regionLabel}</span>
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700/80">
                              {item.resort.pass}
                            </span>
                            {hasPowderAlert && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                                POW ALERT
                              </span>
                            )}
                            {item.topAlertEvent && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                {item.topAlertEvent}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-0.5 text-[11px] sm:text-xs text-slate-400">
                            <span className="font-mono-num">
                              {formatElevation(item.resort.midElevationFt, units)}
                            </span>
                            <span className="flex items-center gap-1">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: item.powderQuality.color }}
                              />
                              <span className="text-slate-200 font-medium">
                                {item.powderQuality.label}
                              </span>
                              <span className="font-mono-num text-slate-500">
                                ({item.powderQuality.avgSlr}:1)
                              </span>
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.2 rounded border ${confidenceBadgeClass(
                                item.confidence
                              )}`}
                            >
                              {item.confidence}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Mobile compact chevron indicator */}
                      <ChevronRight className="w-5 h-5 text-slate-500 lg:hidden shrink-0 mt-0.5" />
                    </div>

                    {/* Right Cumulative Snow Totals Strip + Telemetry */}
                    <div className="flex items-center gap-2 sm:gap-2.5 font-mono-num text-xs w-full lg:w-auto">
                      {/* Cumulative Totals Strip: Full-width 5-col grid on mobile, inline flex on desktop */}
                      <div className="w-full lg:w-auto grid grid-cols-5 lg:flex items-center bg-slate-950/80 border border-slate-800 rounded-xl divide-x divide-slate-800/90 overflow-hidden">
                        <div
                          className="px-1 sm:px-2.5 py-1.5 text-center"
                          title={
                            item.seasonSnowIn !== null
                              ? 'Cumulative Season-to-Date snowfall since Oct 1 (SNOTEL SWE)'
                              : 'Modeled snowfall over the Past 15 Days (no SNOTEL station in this region)'
                          }
                        >
                          <div className="text-[9px] text-slate-500 uppercase font-sans font-semibold">
                            {item.seasonSnowIn !== null ? 'Season' : '15d Past'}
                          </div>
                          <div
                            className={`text-xs sm:text-sm font-extrabold leading-tight mt-0.5 ${
                              item.seasonSnowIn !== null ? 'text-indigo-300' : 'text-slate-300'
                            }`}
                          >
                            {formatSnowInt(
                              item.seasonSnowIn !== null
                                ? item.seasonSnowIn
                                : item.past15dSnowIn ?? 0,
                              units
                            )}
                          </div>
                        </div>
                        <div className="px-1 sm:px-2.5 py-1.5 text-center" title="Current SNOTEL Base Depth & % of 30-Year Median">
                          <div className="text-[9px] text-slate-500 uppercase font-sans font-semibold">Base</div>
                          <div className="text-xs sm:text-sm font-bold text-slate-200 leading-tight mt-0.5">
                            {formatSnow(item.snotelDepthIn, units, true)}
                            {item.snotelPctNormal !== null && (
                              <span
                                className={`block sm:inline sm:ml-1 text-[9px] sm:text-[10px] font-semibold ${
                                  item.snotelPctNormal >= 100
                                    ? 'text-emerald-400'
                                    : item.snotelPctNormal >= 75
                                    ? 'text-amber-300'
                                    : 'text-rose-400'
                                }`}
                              >
                                {item.snotelPctNormal}%
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="px-1 sm:px-2.5 py-1.5 text-center" title="Cumulative Next 5-Day Snowfall (Mid / Summit)">
                          <div className="text-[9px] text-sky-400 uppercase font-sans font-semibold">5-Day</div>
                          <div className="text-xs sm:text-sm font-extrabold text-cyan-300 leading-tight mt-0.5">
                            {formatSnowInt(item.snow5dIn, units)}
                            {item.snow5dSummitIn > item.snow5dIn + 0.5 && (
                              <span className="block sm:inline text-[9px] sm:text-[10px] font-semibold text-slate-400">
                                /{formatSnowInt(item.snow5dSummitIn, units)}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="px-1 sm:px-2.5 py-1.5 text-center" title="Cumulative Next 10-Day Snowfall (Mid / Summit)">
                          <div className="text-[9px] text-slate-400 uppercase font-sans font-semibold">10-Day</div>
                          <div className="text-xs sm:text-sm font-extrabold text-sky-200 leading-tight mt-0.5">
                            {formatSnowInt(item.snow10dIn, units)}
                            {item.snow10dSummitIn > item.snow10dIn + 0.5 && (
                              <span className="block sm:inline text-[9px] sm:text-[10px] font-semibold text-slate-400">
                                /{formatSnowInt(item.snow10dSummitIn, units)}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="px-1 sm:px-2.5 py-1.5 text-center" title="Cumulative Next 15-Day Snowfall (Mid / Summit)">
                          <div className="text-[9px] text-amber-400 uppercase font-sans font-semibold">15-Day</div>
                          <div className="text-xs sm:text-sm font-extrabold text-amber-300 leading-tight mt-0.5">
                            {formatSnowInt(item.snow15dIn, units)}
                            {item.snow15dSummitIn > item.snow15dIn + 0.5 && (
                              <span className="block sm:inline text-[9px] sm:text-[10px] font-semibold text-slate-400">
                                /{formatSnowInt(item.snow15dSummitIn, units)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="hidden xl:block text-right shrink-0">
                        <div className="text-[10px] text-slate-500 uppercase font-sans">Now · Snow Lvl</div>
                        <div className="text-slate-200 flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-0.5">
                            <Thermometer className="w-3 h-3 text-sky-400" />
                            {formatTemp(item.tempNowF, units)}
                          </span>
                          <span className="text-slate-500">·</span>
                          <span className="text-sky-300">
                            {formatElevationShort(item.snowLevelNowFt, units)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCompare(item.resort.id);
                        }}
                        className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl font-sans text-xs font-semibold border transition cursor-pointer shrink-0 ${
                          compareIds.includes(item.resort.id)
                            ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                            : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-600'
                        }`}
                        title={
                          compareIds.includes(item.resort.id)
                            ? 'Remove from side-by-side comparison'
                            : 'Add to side-by-side comparison (up to 4)'
                        }
                      >
                        {compareIds.includes(item.resort.id) ? (
                          <Check className="w-3.5 h-3.5 text-sky-300" />
                        ) : (
                          <GitCompareArrows className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden xl:inline">Compare</span>
                      </button>

                      <div className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800/90 border border-slate-700 text-sky-300 font-sans text-xs font-semibold hover:border-sky-400 shrink-0">
                        Details <ChevronRight className="w-3.5 h-3.5" />
                      </div>
                    </div>
                  </div>

                  {/* 30-Day OpenSnow-Style Bar Timeline */}
                  <div
                    onClick={() => onSelectResort(item.resort.id)}
                    className="px-2.5 sm:px-3 pb-2.5 sm:pb-3 cursor-pointer"
                  >
                    <SnowTimelineChart timeline={item.timeline} compact />
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* COMPACT TABLE VIEW */
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-3 pl-4 pr-2 w-10"></th>
                  <th className="py-3 px-3">Resort</th>
                  <th className="py-3 px-3 text-right">24h</th>
                  <th className="py-3 px-3 text-right">5-Day (Range)</th>
                  <th className="py-3 px-3">5-Day Trend</th>
                  <th className="py-3 px-3 text-right">10-Day</th>
                  <th className="py-3 px-3 text-right">15-Day</th>
                  <th className="py-3 px-3 hidden lg:table-cell">Powder Quality</th>
                  <th className="py-3 px-3 text-right">SNOTEL Base</th>
                  <th className="py-3 px-3 text-right hidden xl:table-cell">Current Mtn</th>
                  <th className="py-3 pl-2 pr-4 w-8"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.map((item) => {
                  const isFav = favorites.includes(item.resort.id);
                  return (
                    <tr
                      key={item.resort.id}
                      onClick={() => onSelectResort(item.resort.id)}
                      className="group hover:bg-slate-800/50 transition cursor-pointer"
                    >
                      <td
                        className="py-3.5 pl-4 pr-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(item.resort.id);
                        }}
                      >
                        <Star
                          className={`w-4 h-4 ${
                            isFav ? 'text-amber-400 fill-amber-400' : 'text-slate-600'
                          }`}
                        />
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="font-semibold text-slate-100 group-hover:text-sky-300">
                          {item.resort.name}, <span className="text-slate-400 font-normal">{item.resort.state}</span>
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatElevation(item.resort.midElevationFt, units)} · {item.resort.pass}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-num text-sm font-bold text-sky-300">
                        {formatSnow(item.snow24hIn, units, true)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-num">
                        <div className={`text-base font-extrabold ${snowTextClass(item.snow5dIn)}`}>
                          {formatSnow(item.snow5dIn, units, true)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatSnow(item.snow5dMinIn, units, true)}–{formatSnow(item.snow5dMaxIn, units, true)}
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="flex items-end gap-1.5 h-9 w-32">
                          {item.daily5d.map((d) => {
                            const hPct =
                              d.snowIn > 0.05
                                ? Math.max(14, Math.min(100, (d.snowIn / maxDailyBar) * 100))
                                : 6;
                            return (
                              <div
                                key={d.date}
                                className="flex-1 flex flex-col items-center justify-end h-full"
                                title={`${formatShortDate(d.date)}: ${formatSnow(d.snowIn, units)}`}
                              >
                                <div
                                  className="w-full rounded-t-sm"
                                  style={{
                                    height: `${hPct}%`,
                                    backgroundColor: snowHeatColor(d.snowIn * 2),
                                  }}
                                />
                              </div>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-num text-sm font-bold text-slate-200">
                        {formatSnow(item.snow10dIn, units, true)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-num text-sm font-bold text-amber-300">
                        {formatSnow(item.snow15dIn, units, true)}
                      </td>
                      <td className="py-3.5 px-3 hidden lg:table-cell text-xs text-slate-300">
                        {item.powderQuality.label} ({item.powderQuality.avgSlr}:1)
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-num text-xs text-indigo-300">
                        {formatSnow(item.snotelDepthIn, units, true)}
                        {item.snotelPctNormal !== null && (
                          <div className="text-emerald-400">{item.snotelPctNormal}%</div>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right hidden xl:table-cell font-mono-num text-xs text-slate-300">
                        <div>{formatTemp(item.tempNowF, units)}</div>
                        <div className="text-slate-500 flex items-center justify-end gap-0.5">
                          <Wind className="w-3 h-3" /> {formatWindShort(item.windNowMph, units)}
                        </div>
                      </td>
                      <td className="py-3.5 pl-2 pr-4 text-slate-500">
                        <ChevronRight className="w-4 h-4" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Floating Side-by-Side Compare Dock */}
      {compareIds.length > 0 && (
        <div className="fixed bottom-20 md:bottom-5 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-xl rounded-2xl bg-slate-950/95 backdrop-blur-xl border border-sky-500/45 shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <GitCompareArrows className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="text-xs text-slate-200 truncate">
              <strong className="text-white">{compareIds.length}/4</strong> selected:{' '}
              <span className="text-slate-400">
                {compareIds
                  .map((id) => items.find((i) => i.resort.id === id)?.resort.name ?? id)
                  .join(', ')}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onClearCompare}
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={onOpenCompare}
              disabled={compareIds.length < 2}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                compareIds.length >= 2
                  ? 'bg-sky-500 text-slate-950 hover:bg-sky-400 cursor-pointer'
                  : 'bg-slate-800 text-slate-500 cursor-not-allowed'
              }`}
            >
              Compare ({compareIds.length})
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
