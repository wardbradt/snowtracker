export interface WeatherHistory {
  timezone: string;
  daily: {
    time: string[];
    snowfall_sum: (number | null)[];
    precipitation_sum: (number | null)[];
    temperature_2m_min: (number | null)[];
    temperature_2m_max: (number | null)[];
    wind_gusts_10m_max: (number | null)[];
  };
  hourly: {
    time: string[];
    snowfall: (number | null)[];
    precipitation: (number | null)[];
    temperature_2m: (number | null)[];
    wind_gusts_10m: (number | null)[];
    cloud_cover: (number | null)[];
  };
}

export interface ModelRuns {
  time: string[];
  models: { name: string; snow: (number | null)[][]; liquid: (number | null)[][] }[];
}

export function completeSum(values: (number | null)[], expected = values.length) {
  if (!expected || values.length !== expected || !values.every(Number.isFinite)) return null;
  return values.reduce<number>((sum, v) => sum + Number(v), 0);
}
