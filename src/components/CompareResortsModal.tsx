import React, { useEffect, useMemo } from 'react';
import {
  ArrowRight,
  GitCompareArrows,
  Mountain,
  Snowflake,
  Thermometer,
  Wind,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ResortLeaderboardItem } from '../../shared/types.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import {
  confidenceBadgeClass,
  convertSnow,
  formatElevation,
  formatShortDate,
  formatSnow,
  formatSnowInt,
  formatTemp,
  formatWind,
  snowUnitSuffix,
} from '../utils/weather.ts';

const COMPARE_COLORS = ['#38bdf8', '#c084fc', '#34d399', '#fbbf24'];

interface CompareResortsModalProps {
  open: boolean;
  items: ResortLeaderboardItem[];
  onClose: () => void;
  onRemove: (resortId: string) => void;
  onSelectResort: (resortId: string) => void;
}

export const CompareResortsModal: React.FC<CompareResortsModalProps> = ({
  open,
  items,
  onClose,
  onRemove,
  onSelectResort,
}) => {
  const { units } = useUnits();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const chartData = useMemo(() => {
    if (items.length === 0) return [];
    const days = items[0].timeline?.next15?.slice(0, 10) ?? [];
    return days.map((d, idx) => {
      const row: Record<string, string | number> = {
        date: formatShortDate(d.date),
      };
      for (const item of items) {
        const val = item.timeline?.next15?.[idx]?.snowIn ?? 0;
        row[item.resort.id] = convertSnow(val, units);
      }
      return row;
    });
  }, [items, units]);

  if (!open || items.length === 0) return null;

  const sUnit = snowUnitSuffix(units);

  const max5d = Math.max(...items.map((i) => i.snow5dIn), 0.1);
  const max10d = Math.max(...items.map((i) => i.snow10dIn), 0.1);
  const max15d = Math.max(...items.map((i) => i.snow15dIn), 0.1);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-5xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border-t sm:border border-slate-700 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
      >
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <GitCompareArrows className="w-4.5 h-4.5 text-sky-300" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-white">
                Side-by-Side Resort Comparison ({items.length})
              </h2>
              <p className="text-xs text-slate-400">
                Compare 10-day daily storm timing, totals, powder quality, snowpack &amp; snow lines
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close comparison"
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-5 overflow-y-auto scroll-touch">
          {/* 10-Day Side-by-Side Grouped Daily Snowfall Chart */}
          {chartData.length > 0 && (
            <div className="rounded-2xl bg-slate-950/75 border border-slate-800 p-4">
              <div className="text-xs font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5 mb-3">
                <Snowflake className="w-3.5 h-3.5" />
                Next 10 Days — Daily Snowfall Comparison ({units === 'metric' ? 'cm' : 'in'})
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 6, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} unit={sUnit} width={38} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: 12,
                        fontSize: 12,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    {items.map((item, idx) => (
                      <Bar
                        key={item.resort.id}
                        dataKey={item.resort.id}
                        name={item.resort.name}
                        fill={COMPARE_COLORS[idx % COMPARE_COLORS.length]}
                        radius={[3, 3, 0, 0]}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Metric Comparison Grid */}
          <div className="overflow-x-auto scroll-touch rounded-2xl border border-slate-800 bg-slate-950/70">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950">
                  <th className="py-3 px-3.5 text-[11px] uppercase tracking-wider text-slate-500 w-36">
                    Metric
                  </th>
                  {items.map((item, idx) => (
                    <th key={item.resort.id} className="py-3 px-3.5 min-w-[160px]">
                      <div className="flex items-start justify-between gap-1.5">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                            />
                            <span className="text-sm font-extrabold text-white">
                              {item.resort.name}
                            </span>
                          </div>
                          <div className="text-[11px] font-normal text-slate-400 mt-0.5">
                            {item.resort.state} · {item.resort.pass}
                          </div>
                        </div>
                        <button
                          onClick={() => onRemove(item.resort.id)}
                          title="Remove from comparison"
                          className="p-1 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-slate-800 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono-num">
                <tr>
                  <td className="py-2.5 px-3.5 font-sans text-slate-400 font-semibold">Next 24h / 48h</td>
                  {items.map((i) => (
                    <td key={i.resort.id} className="py-2.5 px-3.5 text-slate-200">
                      <span className="font-bold text-sky-300">{formatSnow(i.snow24hIn, units, true)}</span>
                      <span className="text-slate-500"> / {formatSnow(i.snow48hIn, units, true)}</span>
                    </td>
                  ))}
                </tr>
                <tr className="bg-sky-500/[0.04]">
                  <td className="py-2.5 px-3.5 font-sans text-sky-300 font-bold">5-Day (Mid / Summit)</td>
                  {items.map((i) => (
                    <td key={i.resort.id} className="py-2.5 px-3.5">
                      <span
                        className={`text-base font-extrabold ${
                          i.snow5dIn === max5d && i.snow5dIn > 0 ? 'text-cyan-300' : 'text-white'
                        }`}
                      >
                        {formatSnowInt(i.snow5dIn, units)}
                      </span>
                      <span className="text-slate-400 ml-1">
                        / {formatSnowInt(i.snow5dSummitIn, units)}
                      </span>
                      <div className="text-[10px] text-slate-500">
                        Range {formatSnow(i.snow5dMinIn, units, true)}–{formatSnow(i.snow5dMaxIn, units, true)}
                      </div>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 px-3.5 font-sans text-slate-400 font-semibold">10-Day Total</td>
                  {items.map((i) => (
                    <td
                      key={i.resort.id}
                      className={`py-2.5 px-3.5 font-bold ${
                        i.snow10dIn === max10d && i.snow10dIn > 0 ? 'text-cyan-300' : 'text-slate-200'
                      }`}
                    >
                      {formatSnowInt(i.snow10dIn, units)}
                      <span className="text-slate-500 font-normal">
                        {' '}/ {formatSnowInt(i.snow10dSummitIn, units)}
                      </span>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 px-3.5 font-sans text-slate-400 font-semibold">15-Day Total</td>
                  {items.map((i) => (
                    <td
                      key={i.resort.id}
                      className={`py-2.5 px-3.5 font-bold ${
                        i.snow15dIn === max15d && i.snow15dIn > 0 ? 'text-amber-300' : 'text-slate-200'
                      }`}
                    >
                      {formatSnowInt(i.snow15dIn, units)}
                      <span className="text-slate-500 font-normal">
                        {' '}/ {formatSnowInt(i.snow15dSummitIn, units)}
                      </span>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 px-3.5 font-sans text-slate-400 font-semibold">Powder Quality</td>
                  {items.map((i) => (
                    <td key={i.resort.id} className="py-2.5 px-3.5 font-sans">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: i.powderQuality.color }}
                        />
                        <span className="font-semibold text-slate-100">{i.powderQuality.label}</span>
                      </div>
                      <div className="text-[11px] font-mono-num text-slate-400 mt-0.5">
                        {i.powderQuality.avgSlr}:1 SLR ·{' '}
                        <span className={`px-1 rounded border text-[10px] ${confidenceBadgeClass(i.confidence)}`}>
                          {i.confidence}
                        </span>
                      </div>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 px-3.5 font-sans text-slate-400 font-semibold">
                    <span className="inline-flex items-center gap-1">
                      <Mountain className="w-3.5 h-3.5 text-indigo-300" /> Base / Season
                    </span>
                  </td>
                  {items.map((i) => (
                    <td key={i.resort.id} className="py-2.5 px-3.5">
                      <div className="text-slate-200 font-semibold">
                        Base: {formatSnow(i.snotelDepthIn, units, true)}
                        {i.snotelPctNormal !== null && (
                          <span className="text-emerald-400 ml-1">({i.snotelPctNormal}%)</span>
                        )}
                      </div>
                      <div className="text-[11px] text-indigo-300">
                        {i.seasonSnowIn !== null
                          ? `Season: ${formatSnowInt(i.seasonSnowIn, units)}`
                          : `Past 15d: ${formatSnowInt(i.past15dSnowIn ?? 0, units)}`}
                      </div>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 px-3.5 font-sans text-slate-400 font-semibold">
                    <span className="inline-flex items-center gap-1">
                      <Thermometer className="w-3.5 h-3.5 text-sky-400" /> Current / Wind
                    </span>
                  </td>
                  {items.map((i) => (
                    <td key={i.resort.id} className="py-2.5 px-3.5 text-slate-200">
                      <div>
                        {formatTemp(i.tempNowF, units)}{' '}
                        <span className="text-cyan-300 text-[11px]">
                          (WB {formatTemp(i.wetBulbNowF, units)})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                        <Wind className="w-3 h-3" /> {formatWind(i.windNowMph, units)}
                      </div>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 px-3.5 font-sans text-slate-400 font-semibold">Snow Line vs Elev</td>
                  {items.map((i) => (
                    <td key={i.resort.id} className="py-2.5 px-3.5">
                      <div
                        className={`font-bold ${
                          i.snowLevelNowFt <= i.resort.baseElevationFt
                            ? 'text-emerald-300'
                            : i.snowLevelNowFt <= i.resort.midElevationFt
                            ? 'text-sky-300'
                            : 'text-amber-300'
                        }`}
                      >
                        {formatElevation(i.snowLevelNowFt, units)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Base {formatElevation(i.resort.baseElevationFt, units)} → Sum{' '}
                        {formatElevation(i.resort.summitElevationFt, units)}
                      </div>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-3.5"></td>
                  {items.map((i) => (
                    <td key={i.resort.id} className="py-3 px-3.5">
                      <button
                        onClick={() => {
                          onSelectResort(i.resort.id);
                          onClose();
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500 text-slate-950 font-sans font-bold text-xs hover:bg-sky-400 transition cursor-pointer"
                      >
                        Full Forecast <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
