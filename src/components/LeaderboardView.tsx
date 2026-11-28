import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronRight,
  Flame,
  Gauge,
  Mountain,
  RefreshCw,
  Snowflake,
  Star,
  Thermometer,
  Wind,
} from 'lucide-react';
import type { PassType, RegionId, ResortLeaderboardItem } from '../../shared/types.ts';
import { REGIONS } from '../../shared/resorts.ts';
import {
  confidenceBadgeClass,
  formatInches,
  formatShortDate,
  snowHeatColor,
  snowTextClass,
} from '../utils/weather.ts';

type SortKey = 'snow5d' | 'snow24h' | 'snow10d' | 'snotelDepth' | 'pctNormal' | 'quality';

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
}) => {
  const [region, setRegion] = useState<'all' | RegionId>('all');
  const [passFilter, setPassFilter] = useState<'all' | PassType>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('snow5d');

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
      if (sortBy === 'snotelDepth') return (b.snotelDepthIn ?? -1) - (a.snotelDepthIn ?? -1);
      if (sortBy === 'pctNormal') return (b.snotelPctNormal ?? -1) - (a.snotelPctNormal ?? -1);
      if (sortBy === 'quality') return b.powderQuality.score - a.powderQuality.score;
      return b.snow5dIn - a.snow5dIn;
    });
  }, [items, region, passFilter, favoritesOnly, favorites, sortBy]);

  if (loading && items.length === 0) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-28 rounded-2xl bg-slate-900/70 border border-slate-800 animate-pulse"
            />
          ))}
        </div>
        <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-8 text-center">
          <Snowflake className="w-8 h-8 text-sky-400 animate-spin mx-auto mb-3" />
          <p className="text-slate-200 font-medium">
            Running 5-model APEX Blend across 35 North American ski resorts...
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Querying Open-Meteo (HRRR, Euro, GFS, GEM, ICON) + USDA SNOTEL + NOAA NWS Alerts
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
            className="mt-4 px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm hover:bg-sky-400 cursor-pointer"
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
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Top Hero Storm Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {top5d && (
          <button
            onClick={() => onSelectResort(top5d.resort.id)}
            className="group text-left p-4 rounded-2xl bg-gradient-to-br from-sky-500/15 via-slate-900 to-slate-900 border border-sky-500/30 hover:border-sky-400/60 transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-sky-300 mb-1.5">
              <span className="flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5" /> 5-Day Storm Leader
              </span>
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-lg font-bold text-white truncate">
                {top5d.resort.name}, {top5d.resort.state}
              </div>
              <div className="text-2xl font-extrabold font-mono-num text-cyan-300">
                {formatInches(top5d.snow5dIn)}
              </div>
            </div>
            <div className="text-xs text-slate-400 mt-1 flex items-center justify-between">
              <span>{top5d.powderQuality.label}</span>
              <span className="font-mono-num">
                Range {formatInches(top5d.snow5dMinIn)}–{formatInches(top5d.snow5dMaxIn)}
              </span>
            </div>
          </button>
        )}

        {top24h && (
          <button
            onClick={() => onSelectResort(top24h.resort.id)}
            className="group text-left p-4 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-slate-600 transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-cyan-400 mb-1.5">
              <span className="flex items-center gap-1.5">
                <Snowflake className="w-3.5 h-3.5" /> Next 24h Leader
              </span>
              <ChevronRight className="w-4 h-4 text-slate-500 group-hover:translate-x-0.5 transition" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-lg font-bold text-white truncate">
                {top24h.resort.name}, {top24h.resort.state}
              </div>
              <div className="text-2xl font-extrabold font-mono-num text-sky-300">
                {formatInches(top24h.snow24hIn)}
              </div>
            </div>
            <div className="text-xs text-slate-400 mt-1 flex items-center justify-between">
              <span>{top24h.tempNowF}°F mid-mtn</span>
              <span>Snow lvl {top24h.snowLevelNowFt.toLocaleString()} ft</span>
            </div>
          </button>
        )}

        {deepestBase && (
          <button
            onClick={() => onSelectResort(deepestBase.resort.id)}
            className="group text-left p-4 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-slate-600 transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-indigo-300 mb-1.5">
              <span className="flex items-center gap-1.5">
                <Mountain className="w-3.5 h-3.5" /> Deepest SNOTEL Pack
              </span>
              <ChevronRight className="w-4 h-4 text-slate-500 group-hover:translate-x-0.5 transition" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-lg font-bold text-white truncate">
                {deepestBase.resort.name}, {deepestBase.resort.state}
              </div>
              <div className="text-2xl font-extrabold font-mono-num text-indigo-300">
                {formatInches(deepestBase.snotelDepthIn)}
              </div>
            </div>
            <div className="text-xs text-slate-400 mt-1 flex items-center justify-between">
              <span>USDA NRCS Ground Truth</span>
              {deepestBase.snotelPctNormal !== null && (
                <span className="font-mono-num text-emerald-300">
                  {deepestBase.snotelPctNormal}% of normal
                </span>
              )}
            </div>
          </button>
        )}

        <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between">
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
              5 Models · Dynamic Kuchera SLR
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              HRRR/Best Match + Euro + GFS + GEM + ICON at mid-mountain elevation.
            </p>
          </div>
          {generatedAt && (
            <div className="text-[11px] text-slate-500 mt-2 font-mono-num">
              Updated {new Date(generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </div>
          )}
        </div>
      </div>

      {/* Filters & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-900/70 p-3.5 rounded-2xl border border-slate-800/90">
        {/* Regions */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
          {REGIONS.map((r) => (
            <button
              key={r.id}
              onClick={() => setRegion(r.id as 'all' | RegionId)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition cursor-pointer ${
                region === r.id
                  ? 'bg-sky-500 text-slate-950 font-semibold shadow-sm'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700/80'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {/* Right filters: Favorites, Pass, Sort */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setFavoritesOnly((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
              favoritesOnly
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-700/80'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-amber-300' : ''}`} />
            Favorites ({favorites.length})
          </button>

          <select
            value={passFilter}
            onChange={(e) => setPassFilter(e.target.value as 'all' | PassType)}
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-800/90 text-slate-200 border border-slate-700 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Passes</option>
            <option value="Ikon">Ikon Pass</option>
            <option value="Epic">Epic Pass</option>
            <option value="Indy">Indy Pass</option>
            <option value="Independent">Independent</option>
          </select>

          <div className="flex items-center gap-1.5 bg-slate-800/90 border border-slate-700 rounded-xl px-2.5 py-1.5">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="bg-transparent text-xs font-medium text-slate-200 focus:outline-none"
            >
              <option value="snow5d">Sort: 5-Day Snow</option>
              <option value="snow24h">Sort: Next 24h</option>
              <option value="snow10d">Sort: 10-Day Snow</option>
              <option value="snotelDepth">Sort: SNOTEL Depth</option>
              <option value="pctNormal">Sort: % of Normal</option>
              <option value="quality">Sort: Powder Quality</option>
            </select>
          </div>
        </div>
      </div>

      {/* Mobile-First Resort Cards (< md) */}
      <div className="md:hidden space-y-3">
        {filtered.length === 0 ? (
          <div className="p-8 rounded-2xl bg-slate-900/80 border border-slate-800 text-center text-sm text-slate-400">
            No resorts match your current filters.
          </div>
        ) : (
          filtered.map((item) => {
            const isFav = favorites.includes(item.resort.id);
            const hasPowderAlert = alertResortIds.has(item.resort.id);
            return (
              <div
                key={item.resort.id}
                onClick={() => onSelectResort(item.resort.id)}
                className="p-4 rounded-2xl bg-slate-900/85 border border-slate-800 active:scale-[0.99] transition cursor-pointer space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(item.resort.id);
                      }}
                      className="mt-0.5 shrink-0"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          isFav ? 'text-amber-400 fill-amber-400' : 'text-slate-600'
                        }`}
                      />
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-white text-base truncate">
                          {item.resort.name}
                        </span>
                        <span className="text-xs text-slate-400">{item.resort.state}</span>
                        {hasPowderAlert && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                            POW
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {item.powderQuality.label} · {item.powderQuality.avgSlr}:1 · {item.tempNowF}°F
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`text-xl font-extrabold font-mono-num ${snowTextClass(item.snow5dIn)}`}>
                      {formatInches(item.snow5dIn)}
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-500">5-day</div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-800/80 text-center font-mono-num text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500">4p→8a</div>
                    <div className="font-bold text-cyan-300">{formatInches(item.overnightRefillIn)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">24h</div>
                    <div className="font-bold text-sky-300">{formatInches(item.snow24hIn)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">10-Day</div>
                    <div className="font-bold text-slate-200">{formatInches(item.snow10dIn)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">SNOTEL</div>
                    <div className="font-bold text-indigo-300">
                      {item.snotelDepthIn !== null ? formatInches(item.snotelDepthIn) : '—'}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Forecast Leaderboard Table (>= md) */}
      <div className="hidden md:block rounded-2xl bg-slate-900/80 border border-slate-800 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-3 pl-4 pr-2 w-10"></th>
                <th className="py-3 px-3">Resort</th>
                <th className="py-3 px-3 text-right">24h</th>
                <th className="py-3 px-3 text-right">5-Day (Range)</th>
                <th className="py-3 px-3 hidden md:table-cell">5-Day Daily Trend</th>
                <th className="py-3 px-3 text-right">10-Day</th>
                <th className="py-3 px-3 hidden lg:table-cell">Powder Quality</th>
                <th className="py-3 px-3 text-right hidden sm:table-cell">SNOTEL Base</th>
                <th className="py-3 px-3 text-right hidden xl:table-cell">Current Mtn</th>
                <th className="py-3 pl-2 pr-4 w-8"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-sm text-slate-400">
                    No resorts match your current filters.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const isFav = favorites.includes(item.resort.id);
                  const hasPowderAlert = alertResortIds.has(item.resort.id);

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
                        <button
                          className="p-1 rounded-lg hover:bg-slate-700/60 transition cursor-pointer"
                          title={isFav ? 'Remove favorite' : 'Add to favorites'}
                        >
                          <Star
                            className={`w-4 h-4 ${
                              isFav
                                ? 'text-amber-400 fill-amber-400'
                                : 'text-slate-600 group-hover:text-slate-400'
                            }`}
                          />
                        </button>
                      </td>

                      <td className="py-3.5 px-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-100 group-hover:text-sky-300 transition">
                            {item.resort.name}
                          </span>
                          <span className="text-xs text-slate-400">
                            {item.resort.state}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700/80 hidden sm:inline">
                            {item.resort.pass}
                          </span>
                          {hasPowderAlert && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                              POW ALERT
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500">
                          <span>
                            {item.resort.midElevationFt.toLocaleString()} ft mid
                          </span>
                          {item.topAlertEvent && (
                            <span className="inline-flex items-center gap-1 text-amber-300/90 truncate max-w-[200px]">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {item.topAlertEvent}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 24h */}
                      <td className="py-3.5 px-3 text-right font-mono-num">
                        <span
                          className={`text-sm font-bold ${snowTextClass(
                            item.snow24hIn * 2
                          )}`}
                        >
                          {formatInches(item.snow24hIn)}
                        </span>
                      </td>

                      {/* 5-day + range */}
                      <td className="py-3.5 px-3 text-right">
                        <div
                          className={`text-base font-extrabold font-mono-num ${snowTextClass(
                            item.snow5dIn
                          )}`}
                        >
                          {formatInches(item.snow5dIn)}
                        </div>
                        <div className="text-[11px] font-mono-num text-slate-500">
                          {formatInches(item.snow5dMinIn)}–{formatInches(item.snow5dMaxIn)}
                        </div>
                      </td>

                      {/* Mini 5-day sparkbars */}
                      <td className="py-3.5 px-3 hidden md:table-cell">
                        <div className="flex items-end gap-1.5 h-10 w-36">
                          {item.daily5d.map((d) => {
                            const hPct =
                              d.snowIn > 0.05
                                ? Math.max(14, Math.min(100, (d.snowIn / maxDailyBar) * 100))
                                : 6;
                            return (
                              <div
                                key={d.date}
                                className="flex-1 flex flex-col items-center justify-end h-full"
                                title={`${formatShortDate(d.date)}: ${formatInches(d.snowIn)}`}
                              >
                                <div
                                  className="w-full rounded-t-sm transition-all"
                                  style={{
                                    height: `${hPct}%`,
                                    backgroundColor: snowHeatColor(d.snowIn * 2),
                                  }}
                                />
                                <span className="text-[9px] font-mono-num text-slate-500 mt-0.5">
                                  {d.snowIn >= 0.5 ? Math.round(d.snowIn) : '·'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </td>

                      {/* 10-day */}
                      <td className="py-3.5 px-3 text-right font-mono-num">
                        <span
                          className={`text-sm font-bold ${snowTextClass(
                            item.snow10dIn * 0.7
                          )}`}
                        >
                          {formatInches(item.snow10dIn)}
                        </span>
                      </td>

                      {/* Powder Quality + Confidence */}
                      <td className="py-3.5 px-3 hidden lg:table-cell">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="inline-block w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.powderQuality.color }}
                          />
                          <span className="text-xs font-medium text-slate-200">
                            {item.powderQuality.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-[11px] font-mono-num text-slate-400">
                            {item.powderQuality.avgSlr}:1 SLR
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded border ${confidenceBadgeClass(
                              item.confidence
                            )}`}
                          >
                            {item.confidence}
                          </span>
                        </div>
                      </td>

                      {/* SNOTEL Base */}
                      <td className="py-3.5 px-3 text-right hidden sm:table-cell font-mono-num">
                        {item.snotelDepthIn !== null ? (
                          <div>
                            <div className="text-sm font-semibold text-slate-200">
                              {formatInches(item.snotelDepthIn)}
                              {item.snotelChange24hIn !== null &&
                                item.snotelChange24hIn !== 0 && (
                                  <span
                                    className={`ml-1 text-[11px] ${
                                      item.snotelChange24hIn > 0
                                        ? 'text-cyan-300'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    ({item.snotelChange24hIn > 0 ? '+' : ''}
                                    {item.snotelChange24hIn}&quot;)
                                  </span>
                                )}
                            </div>
                            {item.snotelPctNormal !== null && (
                              <div
                                className={`text-[11px] ${
                                  item.snotelPctNormal >= 100
                                    ? 'text-emerald-400'
                                    : item.snotelPctNormal >= 75
                                    ? 'text-amber-300'
                                    : 'text-rose-400'
                                }`}
                              >
                                {item.snotelPctNormal}% norm
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-600">—</span>
                        )}
                      </td>

                      {/* Current Temp / Wind */}
                      <td className="py-3.5 px-3 text-right hidden xl:table-cell font-mono-num text-xs text-slate-300">
                        <div className="flex items-center justify-end gap-1">
                          <Thermometer className="w-3 h-3 text-sky-400" />
                          {item.tempNowF}°F
                        </div>
                        <div className="flex items-center justify-end gap-1 text-slate-500 mt-0.5">
                          <Wind className="w-3 h-3" />
                          {item.windNowMph} mph
                        </div>
                      </td>

                      <td className="py-3.5 pl-2 pr-4 text-slate-500 group-hover:text-sky-300">
                        <ChevronRight className="w-4 h-4" />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
