import type { Request, Response } from 'express';
import { cache } from './cache.ts';
import { fetchOpenMeteo, RateLimitError } from './openMeteoFetch.ts';
import { getModelProfileForLocation, getModelsForProfile } from './snowEngine.ts';
import { lastCompletedMonth, type WeatherHistory, type ModelRuns } from '../../shared/weatherExplorer.ts';
import type { HourlySeries } from './snowReports.ts';
import { fetchStationDays, type StationDay } from './snotel.ts';
import { RESORT_BY_ID } from '../../shared/resorts.ts';
import { isNearResort } from '../../shared/stations.ts';
import type { SnotelStationRef } from '../../shared/types.ts';

/** The model's history with the days that the station measured in place of the model's. */
export function withStationDays(
  model: WeatherHistory,
  station: SnotelStationRef,
  days: Map<string, StationDay> | null
): WeatherHistory {
  const daily = { ...model.daily };
  const use = (field: Exclude<keyof WeatherHistory['daily'], 'time'>, value: (day: StationDay) => number | null) => {
    daily[field] = daily[field].map((v, i) => {
      const day = days?.get(daily.time[i]);
      return day ? value(day) : v;
    });
  };
  use('snowfall_sum', (day) => day.snowIn);
  use('precipitation_sum', (day) => day.liquidIn);
  use('temperature_2m_min', (day) => day.lowF);
  use('temperature_2m_max', (day) => day.highF);
  const { name, elevationFt, distanceMi } = station;
  return {
    ...model,
    daily,
    station: { name, elevationFt, distanceMi, days: daily.time.filter((date) => days?.has(date)), failed: days === null },
  };
}

export async function weatherExplorer(req: Request, res: Response) {
  const { kind, month } = req.query;
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const elevation = Number(req.query.elevation);
  if (
    !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && elevation >= -500 && elevation <= 9000) ||
    (kind !== 'history' && kind !== 'runs')
  ) {
    return res.status(400).json({ error: 'Invalid weather query.' });
  }
  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    elevation: String(Math.round(elevation)),
    timezone: 'auto',
    precipitation_unit: 'inch',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
  });
  const profile = getModelProfileForLocation({ lat, lon });
  const models = getModelsForProfile(profile);
  let endpoint = 'https://api.open-meteo.com/v1/forecast';
  const linked = kind === 'history' ? RESORT_BY_ID.get(String(req.query.resort))?.snotel : undefined;
  const station = linked && isNearResort(linked) ? linked : undefined;
  // The past 15 days in every time zone.
  const utcDate = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
  let [first, last] = [utcDate(17), utcDate(0)];
  if (kind === 'runs') {
    endpoint = 'https://previous-runs-api.open-meteo.com/v1/forecast';
    params.set('models', models.map((m) => m.id).join(','));
    params.set('forecast_days', '16');
    params.set(
      'hourly',
      ['snowfall', 'precipitation']
        .flatMap((k) => [k, k + '_previous_day1', k + '_previous_day2'])
        .join(',')
    );
  } else {
    params.set(
      'daily',
      'snowfall_sum,precipitation_sum,temperature_2m_min,temperature_2m_max,wind_gusts_10m_max'
    );
    params.set('hourly', 'snowfall,precipitation,temperature_2m,wind_gusts_10m,cloud_cover');
    if (month !== undefined) {
      if (
        typeof month !== 'string' ||
        !/^20\d\d-(0[1-9]|1[0-2])$/.test(month) ||
        month > lastCompletedMonth()
      ) {
        return res.status(400).json({ error: 'Select a completed month since 2000.' });
      }
      const [y, m] = month.split('-').map(Number);
      const end = new Date(Date.UTC(y, m, 0));
      if (Date.now() - end.getTime() > 7 * 86400000)
        endpoint = 'https://archive-api.open-meteo.com/v1/archive';
      [first, last] = [month + '-01', end.toISOString().slice(0, 10)];
      params.set('start_date', first);
      params.set('end_date', last);
    } else {
      params.set('past_days', '15');
      params.set('forecast_days', '0');
    }
  }
  const url = endpoint + '?' + params;
  try {
    // Without the station the page falls back to the model, and says so.
    const measured = station && fetchStationDays(station, first, last).catch((err) => {
      console.warn('Station history failed', err);
      return null;
    });
    const answer = await cache.getOrSet<WeatherHistory | ModelRuns>(url, 30 * 60000, async () => {
      // These can take long. One patient try, because Open-Meteo goes on with a request that is given up here,
      // and refuses new ones while too many are running.
      const response = await fetchOpenMeteo(url, 25000, 25000);
      if (!response.ok) throw new Error('Open-Meteo ' + response.status);
      const data = await response.json();
      if (!data.hourly?.time?.length) throw new Error('Empty weather data');
      if (kind === 'history') {
        if (!data.daily?.time?.length) throw new Error('Missing daily data');
        return data as WeatherHistory;
      }
      const hourly: HourlySeries = data.hourly;
      const hoursAhead = hourly.time.map(
        (t) => (Date.parse(`${t}Z`) - (data.utc_offset_seconds ?? 0) * 1000 - Date.now()) / 3_600_000
      );
      return {
        time: hourly.time.slice(0, 360),
        models: models.map((m) => {
          const runs = (field: string) =>
            ['', '_previous_day1', '_previous_day2'].map((suffix, daysBefore) =>
              ((hourly[field + suffix + '_' + m.id] ?? []) as (number | null)[])
                // "previous_day1" is the forecast made 24 hours before that hour. Further ahead there is none yet,
                // and Open-Meteo repeats the current run, which would look like runs that agree.
                .map((v, i) => (daysBefore > 0 && hoursAhead[i] > daysBefore * 24 ? null : v))
                // The interval beginning at midnight ends at 01:00.
                .slice(1, 361)
            );
          return { name: m.shortName, snow: runs('snowfall'), liquid: runs('precipitation') };
        }),
      };
    });
    const days = await measured;
    res.setHeader('Cache-Control', days === null ? 'no-store' : 'public, max-age=900');
    res.json(station && days !== undefined ? withStationDays(answer as WeatherHistory, station, days) : answer);
  } catch (err) {
    console.warn('Weather explorer failed', err);
    res.status(502).json({ error: err instanceof RateLimitError ? err.message : 'Weather data temporarily unavailable.' });
  }
}
