import React, { useMemo, useState } from 'react';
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
import { useDialog } from '../utils/useDialog.ts';
import type { ResortLeaderboardItem } from '../../shared/types.ts';
import { completeSum } from '../../shared/weatherExplorer.ts';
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
  pctNormalClass,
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

export const sharedDates = (lists: string[][]): string[] =>
  (lists[0] ?? []).filter(date => lists.every(list => list.includes(date)));

export const CompareResortsModal: React.FC<CompareResortsModalProps> = ({
  open,
  items,
  onClose,
  onRemove,
  onSelectResort,
}) => {
  const { units } = useUnits();

  const panel = useDialog(open, onClose);

  const [period, setPeriod] = useState<'past15' | 'next15'>('next15');
  const [summit, setSummit] = useState(false);
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  // Align by local calendar date, even if Japan is a day ahead of North America.
  const dates = useMemo(() => [...new Set(items.flatMap(i =>
    i.timeline[period].map(day => day.date)))].sort(), [items, period]);
  // Starts with the days that every resort has, or no resort would have a total.
  const shared = sharedDates(items.map(i => i.timeline[period].map(day => day.date)));
  const start = dates.includes(from) ? from : shared[0] ?? dates[0];
  const last = shared.length > 0 && shared.at(-1)! >= start ? shared.at(-1)! : dates.at(-1)!;
  const end = dates.includes(until) && until >= start ? until : last;
  const selected = dates.filter(date => date >= start && date <= end);
  const chartData = selected.map(date => {
    const row: Record<string, string | number | null> = { date: formatShortDate(date) };
    for (const item of items) {
      const day = item.timeline[period].find(d => d.date === date);
      const snow = day && (summit ? day.summitSnowIn : day.snowIn);
      if (day) row[item.resort.id] = snow == null ? null : convertSnow(snow, units);
    }
    return row;
  });

  if (!open || items.length === 0) return null;

  const sUnit = snowUnitSuffix(units);

  const max5d = Math.max(...items.map((i) => i.snow5dIn ?? 0), 0.1);
  const max10d = Math.max(...items.map((i) => i.snow10dIn ?? 0), 0.1);
  const max15d = Math.max(...items.map((i) => i.snow15dIn ?? 0), 0.1);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="compare-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="outline-none w-full sm:max-w-5xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border-t sm:border border-slate-700 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
      >
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <GitCompareArrows className="w-4.5 h-4.5 text-sky-300" />
            </div>
            <div>
              <h2 id="compare-title" className="text-base sm:text-lg font-extrabold text-white">
                Side-by-Side Resort Comparison ({items.length})
              </h2>
              <p className="text-xs text-slate-400">
                Compare daily snowfall, storm totals, snowpack and snow levels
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
          <div className="flex flex-wrap gap-3 items-center text-xs text-slate-300 [&_select]:bg-slate-800 [&_select]:rounded-lg [&_select]:p-2">
            <select aria-label="Comparison period" value={period} onChange={e => {
              setPeriod(e.target.value as typeof period);
              setFrom('');
              setUntil('');
            }}>
              <option value="past15">Past 15 days</option>
              <option value="next15">Next 15 days</option>
            </select>
            <select aria-label="Comparison elevation" value={summit ? 'summit':'mid'} onChange={e=>setSummit(e.target.value==='summit')}>
              <option value="mid">Mid-mountain</option><option value="summit">Summit estimate</option>
            </select>
            <label>From <select value={start} onChange={e=>setFrom(e.target.value)}>
              {dates.map(d=><option key={d}>{d}</option>)}
            </select></label>
            <label>Through <select value={end} onChange={e=>setUntil(e.target.value)}>
              {dates.filter(d=>d>=start).map(d=><option key={d}>{d}</option>)}
            </select></label>
          </div>
          {chartData.length > 0 && (
            <div className="rounded-2xl bg-slate-950/75 border border-slate-800 p-4">
              <div className="text-xs font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5 mb-3">
                <Snowflake className="w-3.5 h-3.5" />
                Daily snowfall · Resort local dates ({units === 'metric' ? 'cm' : 'in'})
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 6, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} unit={sUnit} width={50} />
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
            {/* The names of the rows stay in view while a phone scrolls sideways. */}
            <table className="w-full text-left border-collapse text-xs [&_tr>:first-child]:sticky [&_tr>:first-child]:left-0 [&_tr>:first-child]:z-10 [&_tr>:first-child]:bg-slate-950 max-sm:[&_tr>:first-child]:min-w-24 max-sm:[&_tr>:first-child]:px-2.5">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950">
                  <th className="py-3 px-3.5 text-[11px] uppercase tracking-wider text-slate-500 w-24 sm:w-36">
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
                <tr className="bg-sky-950/40 text-sky-200 font-bold">
                  <td className="p-3 font-sans">
                    Selected dates · {summit ? 'Summit' : 'Mid'}
                    {selected.some(date => !shared.includes(date)) && (
                      <div className="text-slate-400 text-xs font-normal">A dash: a date is missing there</div>
                    )}
                  </td>
                  {items.map(i => {
                    const days = i.timeline[period].filter(d => selected.includes(d.date));
                    const total = completeSum(days.map(d => summit ? d.summitSnowIn : d.snowIn), selected.length);
                    return <td className="p-3" key={i.resort.id}>{formatSnow(total,units)}</td>;
                  })}
                </tr>
                <tr>
                  <td className="p-3 font-sans text-slate-400">Reported 24h / 7d</td>
                  {items.map(i => <td key={i.resort.id} className="p-3">
                    {formatSnow(i.timeline.report?.totals[1],units)} / {formatSnow(i.timeline.report?.totals[7],units)}
                    <div className="text-slate-400 text-xs">{i.timeline.report?.source} · {i.timeline.last24hTimestamp}</div>
                  </td>)}
                </tr>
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
                      {i.powderQuality ? (
                        <div className="flex items-center gap-1.5">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: i.powderQuality.color }}
                          />
                          <span className="font-semibold text-slate-100">{i.powderQuality.label}</span>
                        </div>
                      ) : (
                        '—'
                      )}
                      <div className="text-[11px] font-mono-num text-slate-400 mt-0.5">
                        {i.powderQuality && `${i.powderQuality.avgSlr}:1 SLR · `}
                        {i.confidence && (
                          <span className={`px-1 rounded border text-[10px] ${confidenceBadgeClass(i.confidence)}`}>
                            {i.confidence}
                          </span>
                        )}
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
                          <span className={`ml-1 ${pctNormalClass(i.snotelPctNormal)}`}>({i.snotelPctNormal}%)</span>
                        )}
                      </div>
                      <div className="text-[11px] text-indigo-300">
                        Season: {formatSnowInt(i.seasonSnowIn, units)}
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
                          i.snowLevelNowFt === null
                            ? 'text-slate-400'
                            : i.snowLevelNowFt <= i.resort.baseElevationFt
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
