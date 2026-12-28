import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, History } from 'lucide-react';
import type { ResortDetailResponse } from '../../shared/types.ts';
import { completeSum, countSnowDays, lastCompletedMonth, type WeatherHistory, type ModelRuns } from '../../shared/weatherExplorer.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import {
  formatElevation,
  formatHourLabel,
  formatRain,
  formatShortDate,
  formatHourSnow,
  formatSnow,
  formatTemp,
  formatWind,
} from '../utils/weather.ts';

const control =
  'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 cursor-pointer';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-4';
const table =
  'w-full text-xs text-right whitespace-nowrap font-mono-num [&_td]:p-2.5 [&_th]:p-2.5 [&_th]:text-slate-400 [&_tr]:border-b [&_tr]:border-slate-800';
const fixed = 'sticky left-0 bg-slate-900 text-left font-sans';
type Props = { data: ResortDetailResponse };

function useWeather<T>(data: ResortDetailResponse, kind: 'history' | 'runs', month = '') {
  const params = new URLSearchParams({
    kind,
    lat: String(data.resort.lat),
    lon: String(data.resort.lon),
    elevation: String(Math.round(data.queriedElevationFt * 0.3048)),
  });
  if (kind === 'history') params.set('resort', data.resort.id);
  if (month) params.set('month', month);
  const url = '/api/weather-explorer?' + params;
  const [attempt, setAttempt] = useState(0);
  // Loaded again with the page, so that an open page does not show old runs under a new time. A past month stays the same.
  const pageLoad = month ? '' : data.generatedAt;
  const [state, setState] = useState<{ url: string; result?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    // What is on the screen stays there, with a line that says it is not the newest.
    const fail = (error = 'Weather data unavailable.') =>
      setState((last) => ({ url, error, result: last?.url === url ? last.result : undefined }));
    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        // The server says why, for example that the weather service limits requests for 10 minutes.
        if (response.ok && body) setState({ url, result: body });
        else fail(body?.error);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail();
      });
    return () => controller.abort();
  }, [url, attempt, pageLoad]);
  const ready = state?.url === url;
  return {
    result: ready ? state.result : undefined,
    outdated: ready && state.result && state.error !== undefined,
    status: (
      <div className="text-sm text-slate-400" role="status">
        {ready ? (
          <>
            {state.result && 'These numbers could not be updated. '}
            {state.error}{' '}
            <button
              className={control}
              onClick={() => {
                setState((last) => (last?.result ? { ...last, error: 'Trying again…' } : undefined));
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          </>
        ) : (
          'Loading local weather…'
        )}
      </div>
    ),
  };
}

/** The month to show, '' for the past 15 days, or null while it is incomplete or out of range. */
export function monthFromText(text: string, min: string, max: string): string | null {
  if (text === '') return '';
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(text) && text >= min && text <= max ? text : null;
}

const MIN_MONTH = '2000-01';

/** Where the days come from, and what is wrong with them. `low` when the model's snowfall is among them. */
export function historySource(history: Pick<WeatherHistory, 'station'>, dayCount: number): { text: string; low: boolean } {
  const { station } = history;
  const modelDays = dayCount - (station?.days.length ?? 0);
  const runsLow =
    'its snowfall usually runs low in the mountains. In a check of 41 North American resorts, it came to about half of what they reported.';
  if (!station || modelDays === dayCount) {
    const why = !station
      ? 'No weather station is linked nearby'
      : station.failed
      ? `The ${station.name} station could not be reached`
      : `The ${station.name} station has no readings for these days`;
    return { text: `${why}, so this is a weather model’s estimate, and ${runsLow}`, low: true };
  }
  const estimate =
    `Snowfall is estimated from the water and snow depth measured at the ${station.name} SNOTEL station, and often runs ` +
    'somewhat high. Liquid and temperatures are measured there. Gusts and hourly rows are model estimates.';
  return modelDays
    ? {
        text: `${estimate} ${modelDays === 1 ? 'One day has' : `${modelDays} days have`} no station reading and ${
          modelDays === 1 ? 'shows' : 'show'
        } the model’s estimate, marked “model”, which usually runs low.`,
        low: true,
      }
    : { text: estimate, low: false };
}

export function WeatherArchive({ data }: Props) {
  const { units } = useUnits();
  const [month, setMonth] = useState('');
  const [monthText, setMonthText] = useState('');
  const [expanded, setExpanded] = useState('');
  const { result, outdated, status } = useWeather<WeatherHistory>(data, 'history', month);
  const maxMonth = lastCompletedMonth();
  const daily = result?.daily;
  const available = daily?.snowfall_sum.filter((v): v is number => v != null) ?? [];
  const peak = Math.max(0.1, ...available);
  const station = result?.station?.days.length ? result.station : undefined;
  const source = result && historySource(result, result.daily.time.length);
  const temp = (v: number | null) => (v == null ? '—' : formatTemp(v, units));
  const wind = (v: number | null) => (v == null ? '—' : formatWind(v, units));
  const water = (v: number | null) => (v == null ? '—' : formatRain(v, units));
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold text-white">
            <History size={17} className="text-sky-400" />
            Weather history
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            {station
              ? `${station.name} SNOTEL · ${formatElevation(station.elevationFt, units)}`
              : `Open-Meteo estimates · ${formatElevation(data.queriedElevationFt, units)}`}{' '}
            · {result?.timezone ?? 'Local time'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button className={control} aria-pressed={!month} onClick={() => { setMonth(''); setMonthText(''); }}>
            Past 15 days
          </button>
          <label className="text-xs text-slate-300">
            Month{' '}
            <input
              type="month"
              aria-label="History month"
              // Browsers without a month picker show a text field.
              placeholder="YYYY-MM"
              min={MIN_MONTH}
              max={maxMonth}
              value={monthText}
              className={control + ' [color-scheme:var(--field-scheme)]'}
              onChange={(e) => {
                setMonthText(e.target.value);
                const chosen = monthFromText(e.target.value, MIN_MONTH, maxMonth);
                if (chosen !== null) setMonth(chosen);
              }}
            />
          </label>
        </div>
      </div>
      {!result || !daily ? (
        status
      ) : (
        <>
          {outdated && status}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {[
              ['Snowfall', formatSnow(completeSum(daily.snowfall_sum), units)],
              ['Liquid equivalent', water(completeSum(daily.precipitation_sum))],
              [
                'Snow days',
                available.length === daily.time.length
                  ? String(countSnowDays(available))
                  : '—',
              ],
              [
                'Snowiest day',
                available.length && Math.max(...available) > 0
                  ? formatShortDate(daily.time[daily.snowfall_sum.indexOf(Math.max(...available))])
                  : '—',
              ],
            ].map(([label, value]) => (
              <div key={label} className="bg-slate-950/80 rounded-xl p-3">
                <div className="text-xs text-slate-400">{label}</div>
                <strong className="text-xl text-sky-200">{value}</strong>
              </div>
            ))}
          </div>
          {source && (
            <p
              className={
                source.low
                  ? 'rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200'
                  : 'text-xs text-slate-400'
              }
            >
              {source.text}
            </p>
          )}
          <p className="text-xs text-slate-400">
            Select a day for hourly weather. Liquid includes rain and melted snow. A dash marks incomplete totals.
          </p>
          <div className="overflow-x-auto">
            <table className={table}>
              <thead>
                <tr>
                  <th className={fixed}>Local day</th>
                  <th>Snow</th>
                  <th>Liquid</th>
                  <th>Low / high</th>
                  <th>Peak gust</th>
                </tr>
              </thead>
              {daily.time
                .map((date, i) => ({ date, i }))
                .reverse()
                .map(({ date, i }) => {
                  const open = expanded === date;
                  const snow = daily.snowfall_sum[i];
                  const h = result.hourly;
                  return (
                    <tbody key={date}>
                      <tr
                        className="cursor-pointer hover:bg-slate-800"
                        onClick={() => setExpanded(open ? '' : date)}
                      >
                        <td className={fixed}>
                          <button
                            aria-expanded={open}
                            className="flex items-center gap-2 cursor-pointer text-sky-300"
                          >
                            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            {date}
                            {station && !station.days.includes(date) && (
                              <span className="text-[10px] text-amber-200">model</span>
                            )}
                          </button>
                        </td>
                        <td
                          className="text-cyan-200 font-bold min-w-24"
                          style={{
                            background:
                              'linear-gradient(to left, #0e749055 ' +
                              ((snow ?? 0) / peak) * 100 +
                              '%, transparent 0)',
                          }}
                        >
                          {formatSnow(snow, units)}
                        </td>
                        <td>{water(daily.precipitation_sum[i])}</td>
                        <td>
                          {temp(daily.temperature_2m_min[i])} / {temp(daily.temperature_2m_max[i])}
                        </td>
                        <td>{wind(daily.wind_gusts_10m_max[i])}</td>
                      </tr>
                      {open && (
                        <tr>
                          <td colSpan={5} className="bg-slate-950">
                            {station?.days.includes(date) && (
                              <p className="text-left font-sans text-slate-400 whitespace-normal">
                                Hourly rows are model estimates, so they don’t add up to the station’s day.
                              </p>
                            )}
                            <table className={table}>
                              <thead>
                                <tr>
                                  <th className={fixed}>Hour</th>
                                  <th>Snow</th>
                                  <th>Liquid</th>
                                  <th>Temp</th>
                                  <th>Gust</th>
                                  <th>Cloud</th>
                                </tr>
                              </thead>
                              <tbody>
                                {h.time.map(
                                  (time, j) =>
                                    time.startsWith(date) && (
                                      <tr key={j}>
                                        <td className={fixed}>{formatHourLabel(time)}</td>
                                        <td>{h.snowfall[j] == null ? '—' : formatHourSnow(h.snowfall[j], units)}</td>
                                        <td>{water(h.precipitation[j])}</td>
                                        <td>{temp(h.temperature_2m[j])}</td>
                                        <td>{wind(h.wind_gusts_10m[j])}</td>
                                        <td>{h.cloud_cover[j] == null ? '—' : h.cloud_cover[j] + '%'}</td>
                                      </tr>
                                    )
                                )}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  );
                })}
            </table>
          </div>
        </>
      )}
    </section>
  );
}

export function RunComparison({ data }: Props) {
  const { units } = useUnits();
  const { result, outdated, status } = useWeather<ModelRuns>(data, 'runs');
  const [interval, setIntervalHours] = useState(12);
  const [liquid, setLiquid] = useState(false);
  const [start, setStart] = useState(0);
  const [days, setDays] = useState(5);
  const dates = [...new Set(result?.time.map((t) => t.slice(0, 10)))];
  const count = Math.min(days, dates.length - start);
  const width = interval || count * 24;
  const offsets = Array.from(
    { length: count > 0 ? (count * 24) / width : 0 },
    (_, i) => start * 24 + i * width
  );
  const ranges = offsets.map((off) => {
    const values = (result?.models ?? [])
      .map((m) => completeSum((liquid ? m.liquid : m.snow)[0].slice(off, off + width), width))
      .filter((v): v is number => v !== null);
    return values.length < 2 ? null : { low: Math.min(...values), high: Math.max(...values) };
  });
  const display = (v: number | null) =>
    v == null ? '—' : liquid ? formatRain(v, units) : formatSnow(v, units, true);
  return (
    <section className={card}>
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="font-bold text-white">Forecast changes by model</h2>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Forecast variable"
            className={control}
            value={liquid ? 'liquid' : 'snow'}
            onChange={(e) => setLiquid(e.target.value === 'liquid')}
          >
            <option value="snow">Snowfall</option>
            <option value="liquid">Liquid equivalent</option>
          </select>
          <select
            aria-label="Accumulation period"
            className={control}
            value={interval}
            onChange={(e) => setIntervalHours(Number(e.target.value))}
          >
            <option value={12}>12 hours</option>
            <option value={24}>Daily</option>
            <option value={0}>Storm total</option>
          </select>
          <select
            aria-label="Starting date"
            className={control}
            value={start}
            onChange={(e) => setStart(Number(e.target.value))}
          >
            {dates.map((d, i) => (
              <option key={d} value={i}>
                From {formatShortDate(d)}
              </option>
            ))}
          </select>
          <select
            aria-label="Number of days"
            className={control}
            value={count}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {dates.slice(start).map((d, i) => (
              <option key={d} value={i + 1}>
                {i + 1}d
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-xs text-slate-400">
        Open-Meteo model output for the same local dates. The rows +24h and +48h show what the model predicted 24 and 48
        hours before that time, so they only reach 24 and 48 hours ahead. A dash means that there is no complete forecast.
        The APEX blend below adjusts for mountain conditions.
      </p>
      {outdated && status}
      {!result ? (
        status
      ) : (
        <div className="overflow-auto max-h-[32rem]">
          <table className={table}>
            <thead className="sticky top-0 z-10 bg-slate-950">
              <tr>
                <th className={fixed}>Model · lead</th>
                {offsets.map((off) => (
                  <th key={off}>
                    {formatShortDate(result.time[off])}{' '}
                    {interval === 12
                      ? off % 24
                        ? 'PM'
                        : 'AM'
                      : !interval
                      ? '– ' + formatShortDate(dates[start + count - 1])
                      : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="text-amber-200 bg-amber-400/5 font-bold">
                <td className={fixed}>Model range</td>
                {ranges.map((r, i) => (
                  <td key={i}>{r ? display(r.low) + ' – ' + display(r.high) : '—'}</td>
                ))}
              </tr>
            </tbody>
            {result.models.map((model) => (
              <tbody key={model.name}>
                {(liquid ? model.liquid : model.snow).map((series, idx) => (
                  <tr
                    key={idx}
                    className={idx ? 'text-slate-400' : 'text-cyan-200 font-bold bg-sky-950/40'}
                  >
                    <td className={fixed}>{idx ? '+' + idx * 24 + 'h' : model.name}</td>
                    {offsets.map((off) => (
                      <td key={off}>{display(completeSum(series.slice(off, off + width), width))}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </section>
  );
}
