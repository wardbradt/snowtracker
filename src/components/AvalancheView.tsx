import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  ExternalLink,
  ShieldAlert,
} from 'lucide-react';
import type { AvalancheFeedStatus, AvalancheZone } from '../../shared/types.ts';
import { currentRating, describeFeedProblem, warningLabel } from '../utils/avalanche.ts';
import { formatClock } from '../utils/weather.ts';
import { useExpiredCount } from '../utils/useNow.ts';
import { DataAge } from './DataAge.tsx';

interface AvalancheViewProps {
  zones: AvalancheZone[];
  feeds: AvalancheFeedStatus[];
  updatedAt: string | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export const AvalancheView: React.FC<AvalancheViewProps> = ({
  zones: allZones,
  feeds,
  updatedAt,
  loading,
  error,
  onRetry,
}) => {
  const [continentFilter, setContinentFilter] = useState<'ALL' | 'US' | 'Canada' | 'Europe'>('ALL');
  const [stateFilter, setStateFilter] = useState<string>('ALL');
  const [minDanger, setMinDanger] = useState<number>(-1);

  const expiredCount = useExpiredCount(allZones);
  const zones = useMemo(
    () => allZones.map((z) => ({ ...z, rating: currentRating(z, z.endDate) })),
    [allZones, expiredCount]
  );
  const problems = feeds.map(describeFeedProblem).filter((p) => p !== null);
  if (error) problems.unshift('The ratings could not be refreshed. Check the update time.');

  const continentZones = useMemo(() => {
    if (continentFilter === 'ALL') return zones;
    return zones.filter((z) => (z.continent ?? 'US') === continentFilter);
  }, [zones, continentFilter]);

  const states = useMemo(
    () => Array.from(new Set(continentZones.map((z) => z.state).filter(Boolean))).sort(),
    [continentZones]
  );

  const counts = useMemo(() => {
    const c = { highPlus: 0, considerable: 0, moderate: 0, low: 0, unrated: 0 };
    for (const z of continentZones) {
      if (z.rating.level >= 4) c.highPlus++;
      else if (z.rating.level === 3) c.considerable++;
      else if (z.rating.level === 2) c.moderate++;
      else if (z.rating.level === 1) c.low++;
      else c.unrated++;
    }
    return c;
  }, [continentZones]);

  const filtered = useMemo(() => {
    const warned = (z: (typeof continentZones)[number]) => Number(Boolean(z.warning) && !z.rating.expired);
    return continentZones
      .filter((z) => {
        if (stateFilter !== 'ALL' && z.state !== stateFilter) return false;
        if (minDanger > 0 && z.rating.level < minDanger) return false;
        return true;
      })
      .sort((a, b) => warned(b) - warned(a) || b.rating.level - a.rating.level || a.name.localeCompare(b.name));
  }, [continentZones, stateFilter, minDanger]);

  const usCount = useMemo(() => zones.filter((z) => (z.continent ?? 'US') === 'US').length, [zones]);
  const caCount = useMemo(() => zones.filter((z) => z.continent === 'Canada').length, [zones]);
  const euCount = useMemo(() => zones.filter((z) => z.continent === 'Europe').length, [zones]);

  if (loading && zones.length === 0) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 text-center">
        <ShieldAlert className="w-8 h-8 text-amber-400 animate-pulse mx-auto mb-3" />
        <p className="text-slate-200 font-medium">
          Loading avalanche forecasts for the US, Canada and the Alps...
        </p>
      </div>
    );
  }

  if (zones.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center space-y-4">
        <p role="alert" className="text-rose-300">
          {error ?? 'No avalanche forecasts are available right now.'}
        </p>
        <p className="text-sm text-slate-300">
          This does not mean conditions are safe. Read the official bulletin at{' '}
          <a href="https://avalanche.org/" target="_blank" rel="noreferrer" className="text-sky-400 underline">avalanche.org</a>,{' '}
          <a href="https://avalanche.ca/map" target="_blank" rel="noreferrer" className="text-sky-400 underline">avalanche.ca</a> or{' '}
          <a href="https://www.avalanches.org/" target="_blank" rel="noreferrer" className="text-sky-400 underline">avalanches.org</a>.
        </p>
        <button onClick={onRetry} className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm cursor-pointer">
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-6">
      {/* Header & Safety Attribution */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 sm:gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-amber-400 mb-1">
            <ShieldAlert className="w-3.5 h-3.5" /> Backcountry Safety · Avalanche.org · Avalanche Canada · SLF &amp; EAWS
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
            North American &amp; European Avalanche Zones
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Official US (NAC), Canadian (Avalanche Canada), and European (EAWS) 5-level Avalanche Danger ratings. Always read the full bulletin before entering backcountry terrain.
          </p>
          <DataAge at={updatedAt} className="block text-xs text-slate-400 mt-1" />
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start shrink-0">
          <a
            href="https://avalanche.org/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-sky-300 hover:border-sky-400"
          >
            Avalanche.org <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <a
            href="https://avalanche.ca/map"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-sky-300 hover:border-sky-400"
          >
            Avalanche.ca <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <a
            href="https://www.avalanches.org/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-sky-300 hover:border-sky-400"
          >
            EAWS Europe <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {problems.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 space-y-1">
          {problems.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      )}

      {/* Danger Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 sm:gap-3">
        <div className="p-3 sm:p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30">
          <div className="text-[11px] sm:text-xs text-rose-300 font-semibold">High / Extreme</div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono-num text-white mt-0.5 sm:mt-1">
            {counts.highPlus}
          </div>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl bg-orange-500/10 border border-orange-500/30">
          <div className="text-[11px] sm:text-xs text-orange-300 font-semibold">Considerable</div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono-num text-white mt-0.5 sm:mt-1">
            {counts.considerable}
          </div>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl bg-yellow-500/10 border border-yellow-500/30">
          <div className="text-[11px] sm:text-xs text-yellow-300 font-semibold">Moderate</div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono-num text-white mt-0.5 sm:mt-1">
            {counts.moderate}
          </div>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
          <div className="text-[11px] sm:text-xs text-emerald-300 font-semibold">Low</div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono-num text-white mt-0.5 sm:mt-1">
            {counts.low}
          </div>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl bg-slate-900 border border-slate-800 col-span-2 sm:col-span-1 flex sm:block items-center justify-between">
          <div className="text-xs text-slate-400 font-semibold">No Current Rating</div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono-num text-white sm:mt-1">
            {counts.unrated}
          </div>
        </div>
      </div>

      {/* Filter Bar — Continent Tabs + States/Countries */}
      <div className="flex flex-col gap-2.5 bg-slate-900/75 border border-slate-800 rounded-2xl p-2.5 sm:p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-xl p-1">
            {(
              [
                { id: 'ALL', label: `All (${zones.length})` },
                { id: 'US', label: `US (${usCount})` },
                { id: 'Canada', label: `Canada (${caCount})` },
                { id: 'Europe', label: `Europe (${euCount})` },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  setContinentFilter(c.id);
                  setStateFilter('ALL');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  continentFilter === c.id
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <select
            value={minDanger}
            onChange={(e) => setMinDanger(Number(e.target.value))}
            aria-label="Filter by minimum danger rating"
            className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-xl text-sm sm:text-xs font-medium bg-slate-800 text-slate-200 border border-slate-700 shrink-0"
          >
            <option value={-1}>All Danger Ratings</option>
            <option value={1}>Rated Zones Only (1+)</option>
            <option value={2}>Moderate & Above (2+)</option>
            <option value={3}>Considerable & Above (3+)</option>
            <option value={4}>High & Extreme (4+)</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-touch w-full">
          <button
            onClick={() => setStateFilter('ALL')}
            className={`px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              stateFilter === 'ALL'
                ? 'bg-sky-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            All Regions ({continentZones.length})
          </button>
          {states.map((st) => (
            <button
              key={st}
              onClick={() => setStateFilter(st)}
              className={`px-2.5 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                stateFilter === st
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 && (
        <p role="status" className="rounded-xl border border-slate-800 bg-slate-900/75 px-4 py-6 text-center text-sm text-slate-300">
          No zone matches these filters. Zones without a current rating are not listed here, and that does not mean they are safe.
        </p>
      )}

      {/* Zones Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((z) => {
          return (
            <div
              key={z.id}
              className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 flex flex-col justify-between hover:border-slate-700 transition"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                      {z.center} · {z.state}
                    </div>
                    <h3 className="text-base font-bold text-white mt-0.5">
                      {z.name}
                    </h3>
                  </div>
                  <span
                    className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold uppercase shrink-0"
                    style={{
                      backgroundColor: z.rating.color,
                      color: z.rating.textColor,
                    }}
                  >
                    {z.rating.label}
                  </span>
                </div>

                {z.warning && !z.rating.expired && (
                  <div className="mt-2.5 px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs font-bold text-rose-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {warningLabel(z.warning)}
                  </div>
                )}

                <p className="text-xs text-slate-300 mt-3 leading-relaxed">
                  {z.rating.expired
                    ? 'This bulletin has expired and no newer one was found. Check the full bulletin.'
                    : z.travelAdvice || 'Read the full bulletin for travel advice.'}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-[11px]">
                <span className="text-slate-400 font-mono-num flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {z.endDate
                    ? `${z.rating.expired ? 'Expired' : 'Expires'} ${formatClock(z.endDate)}`
                    : z.offSeason
                    ? 'Off-season'
                    : 'No dates given'}
                </span>
                <a
                  href={z.link}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 py-2 -my-2 text-sky-400 hover:text-sky-300 font-semibold"
                >
                  Full Bulletin <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
