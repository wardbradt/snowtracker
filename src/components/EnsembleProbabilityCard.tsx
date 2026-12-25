import React, { useState } from 'react';
import { BarChart3, Sparkles } from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  EnsembleDayProbability,
  EnsembleSummary,
} from '../../shared/types.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import {
  convertSnow,
  formatShortDate,
  formatSnow,
  axisLabels,
  snowUnitSuffix,
} from '../utils/weather.ts';

interface EnsembleProbabilityCardProps {
  ensembleDaily: EnsembleDayProbability[];
  ensembleSummary: EnsembleSummary | null;
  /** The forecast totals that the page shows. */
  next5dIn: number | null;
  next10dIn: number | null;
}

function probBarColor(pct: number): string {
  if (pct >= 75) return 'bg-cyan-400';
  if (pct >= 50) return 'bg-sky-400';
  if (pct >= 25) return 'bg-indigo-400';
  return 'bg-slate-600';
}

export const EnsembleProbabilityCard: React.FC<EnsembleProbabilityCardProps> = ({
  ensembleDaily,
  ensembleSummary,
  next5dIn,
  next10dIn,
}) => {
  const { units } = useUnits();
  const [windowMode, setWindowMode] = useState<'5d' | '10d'>('5d');

  if (!ensembleSummary || ensembleDaily.length === 0) return null;

  const activeOdds =
    windowMode === '5d' ? ensembleSummary.next5d : ensembleSummary.next10d;
  const forecastIn = windowMode === '5d' ? next5dIn : next10dIn;
  const disagrees =
    forecastIn !== null && (forecastIn > activeOdds.p90In + 0.5 || forecastIn < activeOdds.p10In - 0.5);
  const sUnit = snowUnitSuffix(units);

  const thresholds =
    units === 'metric'
      ? [
          { label: '≥ 5 cm (2")', pct: activeOdds.chance2InPct },
          { label: '≥ 15 cm (6")', pct: activeOdds.chance6InPct },
          { label: '≥ 30 cm (12")', pct: activeOdds.chance12InPct },
          { label: '≥ 60 cm (24")', pct: activeOdds.chance24InPct },
        ]
      : [
          { label: '≥ 2"', pct: activeOdds.chance2InPct },
          { label: '≥ 6"', pct: activeOdds.chance6InPct },
          { label: '≥ 12"', pct: activeOdds.chance12InPct },
          { label: '≥ 24"', pct: activeOdds.chance24InPct },
        ];

  const chartData = ensembleDaily.slice(0, 15).map((d) => ({
    label: `${d.dayName} ${formatShortDate(d.date)}`,
    p10: convertSnow(d.p10In, units),
    p50: convertSnow(d.p50In, units),
    p90: convertSnow(d.p90In, units),
    chanceSnowPct: d.chanceSnowPct,
  }));

  return (
    <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-300">
            <Sparkles className="w-3.5 h-3.5" />
            {ensembleSummary.memberCount}-Member Ensemble Snowfall Probabilities
          </div>
          <h3 className="text-sm sm:text-base font-bold text-white mt-0.5">
            Storm Odds &amp; P10 / Median / P90 Plume (ECMWF ENS + GEFS)
          </h3>
        </div>

        <div className="inline-flex items-center bg-slate-950/90 border border-slate-800 rounded-xl p-1 self-start">
          <button
            type="button"
            onClick={() => setWindowMode('5d')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
              windowMode === '5d'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Next 5 Days
          </button>
          <button
            type="button"
            onClick={() => setWindowMode('10d')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
              windowMode === '10d'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Next 10 Days
          </button>
        </div>
      </div>

      {/* Percentile Summary + Threshold Probability Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 grid grid-cols-3 gap-2.5">
          <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-center">
            <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
              Low-End (P10)
            </div>
            <div className="text-xl font-extrabold font-mono-num text-slate-300 mt-1">
              {formatSnow(activeOdds.p10In, units, true)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">90% chance ≥</div>
          </div>

          <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/35 text-center">
            <div className="text-[10px] uppercase tracking-wider text-sky-300 font-semibold">
              Median (P50)
            </div>
            <div className="text-xl font-extrabold font-mono-num text-cyan-300 mt-1">
              {formatSnow(activeOdds.p50In, units, true)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Mean {formatSnow(activeOdds.meanIn, units, true)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-fuchsia-500/10 border border-fuchsia-500/30 text-center">
            <div className="text-[10px] uppercase tracking-wider text-fuchsia-300 font-semibold">
              Upside (P90)
            </div>
            <div className="text-xl font-extrabold font-mono-num text-fuchsia-300 mt-1">
              {formatSnow(activeOdds.p90In, units, true)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Top 10% boom</div>
          </div>
        </div>

        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {thresholds.map((t) => (
            <div
              key={t.label}
              className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col justify-between"
            >
              <div className="text-[11px] font-semibold text-slate-300">
                {t.label}
              </div>
              <div className="text-2xl font-extrabold font-mono-num text-white mt-1">
                {t.pct}%
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-800 mt-2 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${probBarColor(t.pct)}`}
                  style={{ width: `${Math.max(2, t.pct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {disagrees && (
        <p className="text-xs text-amber-200/90">
          The forecast for these days is {formatSnow(forecastIn, units)}. The global ensemble sees{' '}
          {forecastIn > activeOdds.p90In ? 'less' : 'more'} snow here, so these odds are uncertain.
        </p>
      )}

      {/* 15-Day P10 / P50 / P90 Daily Range Chart */}
      <div>
        <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
          <BarChart3 className="w-3.5 h-3.5 text-sky-400" />
          15-Day Daily Snowfall Spread (P10 Low · P50 Median · P90 Upside)
        </div>
        <div className="h-52">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 6, right: 8, left: -4, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 10 }} {...axisLabels(chartData.map((d) => d.label), 2)} />
              <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} unit={sUnit} width={44} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: 12,
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Area
                type="monotone"
                dataKey="p90"
                name={`P90 Upside (${sUnit})`}
                stroke="#c084fc"
                fill="#c084fc"
                fillOpacity={0.14}
                strokeWidth={1.5}
                strokeDasharray="3 3"
              />
              <Line
                type="monotone"
                dataKey="p50"
                name={`P50 Median (${sUnit})`}
                stroke="#22d3ee"
                strokeWidth={2.5}
                dot={{ r: 2.5 }}
              />
              <Line
                type="monotone"
                dataKey="p10"
                name={`P10 Low (${sUnit})`}
                stroke="#8391a7"
                strokeWidth={1.5}
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};
