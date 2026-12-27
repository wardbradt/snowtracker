import { useState } from 'react';
import type { ResortDetailResponse, ResortLeaderboardItem } from '../../shared/types.ts';
import { isNearResort } from '../../shared/stations.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import { describeReportTime } from '../utils/reportTime.ts';
import { formatSnow, formatTemp, formatWind } from '../utils/weather.ts';

const periods = [1, 2, 3, 7, 15] as const;
const label = (days: number) => (days < 7 ? days * 24 + 'h' : days + 'd');

export function ReportSummary({ data }: { data: ResortDetailResponse }) {
  const { units } = useUnits();
  const report = data.timeline.report;
  if (!report) return null;
  const { current, liveReport, totals } = data;
  const filed = liveReport && describeReportTime(liveReport.updatedAt, data.localTimeIso);
  const reportedDays = data.timeline.past15.filter((d) => d.reported).length;
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-white">Snow report</h2>
        <span className="text-xs text-slate-400">
          {report.source === 'Reported'
            ? 'Reported by the resort'
            : report.source === 'SNOTEL'
              ? data.snotel?.station.name + ' · SNOTEL estimate'
              : 'Open-Meteo estimate'}{' '}
          · Through {data.timeline.last24hTimestamp} local
        </span>
      </div>
      <div className="grid grid-cols-5 divide-x divide-slate-800 my-3 rounded-xl bg-slate-950 py-2 text-center">
        {periods.map((d) => (
          <div key={d}>
            <div className="text-xs text-slate-400">{label(d)}</div>
            <strong className="font-mono-num text-sm sm:text-xl text-sky-200">
              {formatSnow(report.totals[d], units, true)}
            </strong>
          </div>
        ))}
      </div>
      {reportedDays > 0 && reportedDays < 15 && (
        <p className="text-xs mb-2 text-slate-400">
          The resort's own reports cover {reportedDays} of these 15 days. The others are{' '}
          {data.snotel && isNearResort(data.snotel.station)
            ? `SNOTEL estimates from ${data.snotel.station.name}`
            : 'model estimates'}
          .
        </p>
      )}
      {liveReport?.isOfficial && (
        <p className={`text-xs mb-2 ${filed?.isOld ? 'text-amber-300' : 'text-emerald-300'}`}>
          {liveReport.source} · Resort 24h {formatSnow(liveReport.snow24hIn, units)}
          {liveReport.baseDepthIn !== null && ` · Base ${formatSnow(liveReport.baseDepthIn, units)}`}
          {liveReport.baseDepthIn !== null && liveReport.baseDepthMaxIn
            ? `–${formatSnow(liveReport.baseDepthMaxIn, units)}`
            : ''}
          {liveReport.seasonTotalIn !== null && ` · Season ${formatSnow(liveReport.seasonTotalIn, units)}`}
          {filed && ` · ${filed.label}${filed.isOld ? ' (more than a day old)' : ''}`}
        </p>
      )}
      <p className="text-sm leading-relaxed text-slate-300">
        {formatTemp(current.tempF, units)} now with winds of {formatWind(current.windMph, units)} and
        gusts to {formatWind(current.windGustMph, units)}. Forecast snowfall is{' '}
        {formatSnow(totals.next24hIn, units)} over the next 24 hours and{' '}
        {formatSnow(totals.next72hIn, units)} over 72 hours.
      </p>
    </section>
  );
}

export function ReportTable({
  items,
  onSelect,
}: {
  items: ResortLeaderboardItem[];
  onSelect: (id: string) => void;
}) {
  const { units } = useUnits();
  const [period, setPeriod] = useState<(typeof periods)[number]>(1);
  const sorted = [...items].sort(
    (a, b) => (b.timeline.report?.totals[period] ?? -1) - (a.timeline.report?.totals[period] ?? -1)
  );
  return (
    <section className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
      <p className="p-4 text-xs text-slate-400">
        Sort recent snowfall by selecting a period. “Reported” is the resort's own morning report, with
        estimates for days it did not cover. Estimates end at local midnight for SNOTEL or 6 AM for weather
        models. Season uses station data only.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-xs whitespace-nowrap [&_td]:p-3 [&_th]:p-3">
          <thead className="text-slate-400 bg-slate-950">
            <tr>
              <th className="sticky left-0 bg-slate-950 text-left">Resort</th>
              {periods.map((d) => (
                <th key={d} aria-sort={period === d ? 'descending' : 'none'}>
                  <button className="cursor-pointer text-sky-300" onClick={() => setPeriod(d)}>
                    {label(d)}
                    {period === d ? ' ↓' : ''}
                  </button>
                </th>
              ))}
              <th>Base</th>
              <th>Season</th>
              <th>Source · Local cutoff</th>
            </tr>
          </thead>
          <tbody className="font-mono-num divide-y divide-slate-800">
            {sorted.map(({ resort, timeline, snotelDepthIn, seasonSnowIn }) => (
              <tr key={resort.id} className="hover:bg-slate-800">
                <td className="sticky left-0 bg-slate-900 font-sans text-left">
                  <button
                    onClick={() => onSelect(resort.id)}
                    className="cursor-pointer font-bold text-white hover:text-sky-300 max-w-36 whitespace-normal text-left"
                  >
                    {resort.name}
                  </button>
                </td>
                {periods.map((d) => (
                  <td key={d} className={period === d ? 'bg-sky-500/10 font-bold text-sky-200' : ''}>
                    {formatSnow(timeline.report?.totals[d], units, true)}
                  </td>
                ))}
                <td>{formatSnow(snotelDepthIn, units, true)}</td>
                <td>{formatSnow(seasonSnowIn, units, true)}</td>
                <td className="text-slate-400">
                  {timeline.report?.source} · {timeline.last24hTimestamp}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!sorted.length && <p className="p-5 text-sm text-slate-400">No resorts match these filters.</p>}
      </div>
    </section>
  );
}
