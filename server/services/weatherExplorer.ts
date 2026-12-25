import type { Request, Response } from 'express';
import { cache } from './cache.ts';
import { fetchOpenMeteo, RateLimitError } from './openMeteoFetch.ts';
import { getModelProfileForLocation, getModelsForProfile } from './snowEngine.ts';
import { lastCompletedMonth, type WeatherHistory, type ModelRuns } from '../../shared/weatherExplorer.ts';
import type { HourlySeries } from './snowReports.ts';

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
      params.set('start_date', month + '-01');
      params.set('end_date', end.toISOString().slice(0, 10));
    } else {
      params.set('past_days', '15');
      params.set('forecast_days', '0');
    }
  }
  const url = endpoint + '?' + params;
  try {
    const result = await cache.getOrSet<WeatherHistory | ModelRuns>(url, 30 * 60000, async () => {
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
    res.setHeader('Cache-Control', 'public, max-age=900');
    res.json(result);
  } catch (err) {
    console.warn('Weather explorer failed', err);
    res.status(502).json({ error: err instanceof RateLimitError ? err.message : 'Weather data temporarily unavailable.' });
  }
}
