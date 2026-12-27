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
  /**
   * The station near the resort. The daily snow, liquid and temperatures of `days` are its own. Everything else is
   * the weather model's.
   */
  station?: { name: string; elevationFt: number; distanceMi: number; days: string[]; failed?: boolean };
}

export interface ModelRuns {
  time: string[];
  models: { name: string; snow: (number | null)[][]; liquid: (number | null)[][] }[];
}

/** The last month ("2026-11") that is over in every time zone. The last one is 12 hours behind UTC. */
export function lastCompletedMonth(now = Date.now()): string {
  const there = new Date(now - 12 * 3_600_000);
  return new Date(Date.UTC(there.getUTCFullYear(), there.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

export function completeSum(values: (number | null)[], expected = values.length) {
  if (!expected || values.length !== expected || !values.every(Number.isFinite)) return null;
  return values.reduce<number>((sum, v) => sum + Number(v), 0);
}

/**
 * Total of the coming days. The first value is all of today, and only the share of it that is still to
 * come counts. Null when a day or the share is missing.
 */
export function sumAhead(values: (number | null)[], todayLeftShare: number | null | undefined) {
  const sum = completeSum(values);
  return sum === null || todayLeftShare == null ? null : sum - Number(values[0]) * (1 - todayLeftShare);
}

/** Days with 0.1" or more. Less is shown as 0", so it does not count. */
export const countSnowDays = (snowIn: number[]) => snowIn.filter((v) => v >= 0.1).length;
