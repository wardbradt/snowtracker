import type { SnowReport } from '../../shared/types.ts';

export interface HourlySeries {
  time: string[];
  [key: string]: (number | null)[] | string[];
}

function shift(date: string, days: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Open-Meteo timestamps snowfall at the end of the preceding hour.
// Use complete model windows only, never today's forecast or a partial sum.
export function buildSnowReport(
  localTime: string,
  hourly?: HourlySeries,
  station?: Map<string, number>
): SnowReport {
  const today = localTime.slice(0, 10);
  // Before 6 AM the newest model window ends yesterday too, only six hours after the station's. So until the station's
  // value for today arrives, a few hours after midnight, its last report stays.
  const newest = localTime.slice(11, 13) < '06' ? shift(today, -1) : today;
  const day = station?.has(today) ? today : newest;
  const useStation = station?.has(day) ?? false;
  const cutoff = day + (useStation ? 'T00:00' : 'T06:00');
  const end = hourly?.time.indexOf(cutoff) ?? -1;
  const models = Object.entries(hourly ?? {}).filter(([key]) => key.startsWith('snowfall'));
  function total(days: number) {
    if (useStation) {
      let sum = 0;
      for (let i = 0; i < days; i++) {
        const value = station?.get(shift(day, -i));
        if (value == null) return null;
        sum += value;
      }
      return Math.round(sum * 10) / 10;
    }
    const hours = days * 24;
    if (end < hours - 1) return null;
    const totals: number[] = [];
    for (const [, series] of models) {
      const values = series.slice(end + 1 - hours, end + 1);
      if (values.length !== hours || !values.every(Number.isFinite)) continue;
      totals.push((values as number[]).reduce((a, b) => a + b, 0));
    }
    return totals.length
      ? Math.round((10 * totals.reduce((a, b) => a + b, 0)) / totals.length) / 10
      : null;
  }
  return {
    cutoff,
    source: useStation ? 'SNOTEL' : 'Modeled',
    totals: {
      1: total(1),
      2: total(2),
      3: total(3),
      7: total(7),
      15: total(15),
    },
  };
}
