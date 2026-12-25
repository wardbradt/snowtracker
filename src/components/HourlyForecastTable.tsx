import React, { useMemo, useState } from 'react';
import { Clock, Cloud, Droplets, Snowflake, Thermometer, Wind } from 'lucide-react';
import type { HourlyForecastPoint } from '../../shared/types.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import {
  formatElevationShort,
  formatHourLabel,
  formatRain,
  formatShortDate,
  formatHourSnow,
  formatSnow,
  formatTemp,
  formatWindShort,
  snowTextClass,
  weatherCodeLabel,
  windDirectionLabel,
} from '../utils/weather.ts';

interface HourlyForecastTableProps {
  hourly: HourlyForecastPoint[];
  baseElevationFt: number;
  summitElevationFt: number;
}

function formatDayTabLabel(isoDate: string, idx: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  if (idx === 0) return `Today (${formatShortDate(isoDate)})`;
  return `${wd} ${formatShortDate(isoDate)}`;
}

export const HourlyForecastTable: React.FC<HourlyForecastTableProps> = ({
  hourly,
  baseElevationFt,
  summitElevationFt,
}) => {
  const { units } = useUnits();

  const days = useMemo(() => {
    const map = new Map<string, HourlyForecastPoint[]>();
    for (const h of hourly) {
      const date = h.time.slice(0, 10);
      const list = map.get(date);
      if (list) list.push(h);
      else map.set(date, [h]);
    }
    return Array.from(map.entries())
      .map(([date, hours]) => ({
        date,
        hours,
        totalSnowIn: Math.round(hours.reduce((a, h) => a + h.snowIn, 0) * 10) / 10,
      }));
  }, [hourly]);

  const [selectedDayIdx, setSelectedDayIdx] = useState(0);
  const activeDay = days[Math.min(selectedDayIdx, Math.max(0, days.length - 1))];

  if (!activeDay) return null;

  return (
    <div className="rounded-2xl bg-slate-900/80 border border-slate-800 overflow-hidden">
      <div className="p-3.5 sm:p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-sky-400" />
            Hour-by-Hour Mountain Forecast
          </h3>
          <p className="text-[11px] sm:text-xs text-slate-400">
            Local hours · Liquid includes melted snow and rain
          </p>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto scroll-touch min-w-0 pb-1">
          {days.map((d, idx) => {
            const active = idx === Math.min(selectedDayIdx, days.length - 1);
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => setSelectedDayIdx(idx)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition cursor-pointer shrink-0 flex items-center gap-1.5 ${
                  active
                    ? 'bg-sky-500 text-slate-950 border-sky-400'
                    : 'bg-slate-950/70 text-slate-300 border-slate-800 hover:border-slate-700'
                }`}
              >
                <span>{formatDayTabLabel(d.date, idx)}</span>
                {d.totalSnowIn >= 0.1 && (
                  <span
                    className={`font-mono-num text-[10px] px-1.5 py-0.2 rounded ${
                      active
                        ? 'bg-slate-950/20 text-slate-950'
                        : 'bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    {formatSnow(d.totalSnowIn, units, true)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="overflow-x-auto scroll-touch">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-800 bg-slate-950/75 text-[10px] uppercase tracking-wider text-slate-400">
              <th className="py-2.5 px-3 sticky left-0 z-10 bg-slate-950">Time</th>
              <th className="py-2.5 px-2 text-center">Sky</th>
              <th className="py-2.5 px-2.5 text-right">
                <span className="inline-flex items-center gap-0.5 text-cyan-300">
                  <Snowflake className="w-3 h-3" /> Snow / rain
                </span>
              </th>
              <th className="py-2.5 px-2 text-right">PoP</th>
              <th className="py-2 px-2 text-right" title="Liquid equivalent of rain and snow">Liquid</th>
              <th className="py-2.5 px-2.5 text-right">
                <span className="inline-flex items-center gap-0.5">
                  <Thermometer className="w-3 h-3 text-rose-300" /> Temp
                </span>
              </th>
              <th className="py-2.5 px-2 text-right">Feels</th>
              <th className="py-2.5 px-2 text-right">Wet-Bulb</th>
              <th className="py-2.5 px-2.5 text-right">
                <span className="inline-flex items-center gap-0.5">
                  <Wind className="w-3 h-3 text-indigo-300" /> Wind / Gust
                </span>
              </th>
              <th className="py-2.5 px-2 text-right">SLR</th>
              <th className="py-2.5 px-2.5 text-right">Snow Lvl</th>
              <th className="py-2.5 px-2.5 text-right">
                <span className="inline-flex items-center gap-0.5">
                  <Cloud className="w-3 h-3" /> Cloud
                </span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 font-mono-num">
            {activeDay.hours.map((h) => {
              const wx = weatherCodeLabel(h.weatherCode);
              const snowLineWarn =
                h.snowLevelFt > summitElevationFt
                  ? 'text-rose-400'
                  : h.snowLevelFt > baseElevationFt
                  ? 'text-amber-300'
                  : 'text-emerald-300';
              const hasSnow = h.snowIn > 0;
              const hasRain = h.rainIn >= 0.01;
              return (
                <tr
                  key={h.time}
                  className={
                    h.snowIn >= 0.05
                      ? 'bg-sky-500/[0.06] hover:bg-sky-500/10'
                      : 'hover:bg-slate-800/40'
                  }
                >
                  <td className="py-2 px-3 font-semibold text-slate-200 whitespace-nowrap sticky left-0 z-10 bg-slate-900/95">
                    {formatHourLabel(h.time)}
                  </td>
                  <td className="py-2 px-2 text-center text-sm" title={wx.label}>
                    {wx.emoji}
                  </td>
                  <td className="py-2 px-2.5 text-right whitespace-nowrap">
                    {hasSnow && (
                      <span className={`font-bold ${snowTextClass(h.snowIn * 8)}`}>
                        {formatHourSnow(h.snowIn, units)}
                      </span>
                    )}
                    {hasRain && (
                      <span className={`inline-flex items-center gap-0.5 text-amber-400 ${hasSnow ? 'ml-1.5' : ''}`}>
                        <Droplets className="w-3 h-3" />
                        {formatRain(h.rainIn, units)}
                      </span>
                    )}
                    {!hasSnow && !hasRain && <span className="text-slate-500">—</span>}
                  </td>
                  <td className="py-2 px-2 text-right">
                    {h.precipProbPct !== null ? (
                      <span
                        className={
                          h.precipProbPct >= 60
                            ? 'text-cyan-300 font-semibold'
                            : h.precipProbPct >= 30
                            ? 'text-sky-300'
                            : 'text-slate-500'
                        }
                      >
                        {h.precipProbPct}%
                      </span>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="py-2 px-2 text-right text-cyan-200">{formatRain(h.precipIn,units)}</td>
                  <td className="py-2 px-2.5 text-right text-slate-100 font-semibold whitespace-nowrap">
                    {formatTemp(h.tempF, units)}
                  </td>
                  <td className="py-2 px-2 text-right text-slate-400 whitespace-nowrap">
                    {formatTemp(h.feelsLikeF ?? h.tempF, units)}
                  </td>
                  <td className="py-2 px-2 text-right text-cyan-300 whitespace-nowrap">
                    {formatTemp(h.wetBulbF, units)}
                  </td>
                  <td className="py-2 px-2.5 text-right whitespace-nowrap">
                    <span
                      className={
                        h.windGustMph >= 40
                          ? 'text-amber-300 font-bold'
                          : 'text-slate-300'
                      }
                    >
                      {formatWindShort(h.windMph, units)}
                      <span className="text-slate-500">
                        /{formatWindShort(h.windGustMph, units)}
                      </span>
                    </span>{' '}
                    <span className="text-[10px] text-slate-500">
                      {windDirectionLabel(h.windDirDeg)}
                    </span>
                  </td>
                  <td className="py-2 px-2 text-right text-slate-400 whitespace-nowrap">
                    {h.slr > 0 ? `${h.slr}:1` : '—'}
                  </td>
                  <td className={`py-2 px-2.5 text-right whitespace-nowrap ${snowLineWarn}`}>
                    {formatElevationShort(h.snowLevelFt, units)}
                  </td>
                  <td className="py-2 px-2.5 text-right text-slate-400">
                    {h.cloudCoverPct === null ? '—' : `${h.cloudCoverPct}%`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
