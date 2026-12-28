/**
 * Compares archived forecasts with snowfall estimated from SNOTEL stations.
 *
 *   npm run backtest                 the tuning season
 *   npm run backtest -- --held-out   the season kept aside; look at it only to confirm a finished choice
 *   npm run backtest -- --northeast  snowfall measured by observers in the Northeast, with either season
 *
 * The first run downloads about 65 files per season in roughly six minutes. Later runs use the copies in
 * .cache/backtest. docs/backtest.md explains the results and their limits.
 */
import { RESORTS } from '../shared/resorts.ts';
import { modelWeightAtHour } from '../server/services/snowEngine.ts';
import { fetchArchive, fetchStationDays, fetchStations } from './backtestData.ts';
import { loadNortheastRows, NORTHEAST_LEADS } from './backtestNortheast.ts';
import { reportStations } from './backtestStations.ts';
import {
  blockInterval,
  forecastDay,
  LEGACY_MODELS,
  MODELS,
  observations,
  score,
  type DayForecast,
  type Model,
  type Observation,
} from './backtestLib.ts';

// Chosen on 2026-12-24, before any score was computed. NBM snowfall is archived from 2024-12-06 (from
// 2024-12-12 for seven days ahead). The end dates are the last scored days.
const SEASONS = {
  tuning: { begin: '2024-12-13', end: '2025-04-30' },
  'held-out': { begin: '2025-11-15', end: '2026-04-30' },
};
const LEADS = [1, 2, 3, 5, 7];

// GFS becomes three-hourly after 120 hours, and from there on the archive holds about a third of its
// precipitation. The live forecast is not affected. ICON is not archived seven days ahead.
const NOT_ARCHIVED: Record<number, Model[]> = { 5: ['gfs_seamless'], 7: ['gfs_seamless', 'icon_seamless'] };

/** Resorts with a SNOTEL station close by, spread over the regions that have stations. */
const RESORT_IDS = [
  'snowbird',
  'powder-mountain',
  'vail',
  'a-basin',
  'crested-butte',
  'palisades-tahoe',
  'kirkwood',
  'big-sky',
  'grand-targhee',
  'schweitzer',
  'crystal-mountain',
  'mt-baker',
  'taos',
];

export interface Row {
  station: string;
  region: string;
  date: string;
  lead: number;
  obs: Pick<Observation, 'snowIn' | 'gaugeIn'> & { sweGainIn?: number };
  forecast: DayForecast;
}

const nextDay = (date: string) => new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);

export async function loadRows(season: keyof typeof SEASONS): Promise<Row[]> {
  const { begin, end } = SEASONS[season];
  const stations = await fetchStations();
  const sites = RESORT_IDS.map((id) => {
    const resort = RESORTS.find((r) => r.id === id);
    const station = stations.find((s) => s.triplet === resort?.snotel?.triplet);
    if (!resort || !station) throw new Error(`No SNOTEL station for ${id}`);
    return { resort, station };
  });
  const history = await fetchStationDays(season, sites.map((s) => s.station.triplet), begin, nextDay(end));
  const rows: Row[] = [];
  for (const { resort, station } of sites) {
    const observed = observations(history.get(station.triplet) ?? []);
    for (const lead of LEADS) {
      const archive = await fetchArchive(station, lead, begin, nextDay(end));
      const expected = MODELS.filter((m) => !NOT_ARCHIVED[lead]?.includes(m));
      for (const [date, obs] of observed) {
        if (date > end) continue;
        const forecast = forecastDay(archive, date, station.elevationFt, expected, undefined, lead * 24);
        if (forecast) rows.push({ station: station.name, region: resort.regionLabel, date, lead, obs, forecast });
      }
    }
  }
  return rows;
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const values = (byModel: Partial<Record<Model, number>>) => Object.values(byModel);

export const FORECASTERS: [string, (f: DayForecast) => number | undefined][] = [
  ['Resort page blend', (f) => f.apex],
  ['Resort list blend', (f) => f.daily],
  ['Plain average of the models', (f) => mean(values(f.native))],
  ['Plain average with app snow ratios', (f) => mean(values(f.app))],
  ...LEGACY_MODELS.flatMap((m): [string, (f: DayForecast) => number | undefined][] => [
    [`${m.shortName}, own snowfall`, (f) => f.native[m.id as Model]],
  ]),
];

const signed = (n: number) => (n >= 0 ? '+' : '') + n.toFixed(2);

function table(title: string, columns: string[], lines: (string | number)[][]) {
  console.log(`\n### ${title}\n`);
  console.log(`| ${columns.join(' | ')} |`);
  console.log(`| ${columns.map((_, i) => (i === 0 ? ':---' : '---:')).join(' | ')} |`);
  for (const line of lines) console.log(`| ${line.join(' | ')} |`);
}

function compare(rows: Row[], pick: (f: DayForecast) => number | undefined, observed = (r: Row) => r.obs.snowIn) {
  return score(
    rows.flatMap((r) => {
      const forecast = pick(r.forecast);
      return forecast === undefined ? [] : [{ forecast, observed: observed(r) }];
    })
  );
}

function report(rows: Row[], season: keyof typeof SEASONS, leads = LEADS) {
  const { begin, end } = SEASONS[season];
  const atLead = (lead: number) => rows.filter((r) => r.lead === lead);
  console.log(`## ${season} season, ${begin} to ${end}`);
  console.log(`\nSnow in inches per day. ${leads.map((l) => `${atLead(l).length} station-days at ${l}d`).join(', ')}.`);
  console.log(`Mean observed: ${mean(atLead(1).map((r) => r.obs.snowIn)).toFixed(2)}.`);

  const cell = (subset: Row[], pick: (f: DayForecast) => number | undefined) => {
    const s = compare(subset, pick);
    return s.n ? `${s.mae.toFixed(2)} (${signed(s.bias)})` : '—';
  };
  const leadColumns = leads.map((l) => `${l} d`);
  table(
    'Mean absolute error (bias) by days ahead',
    ['Forecast', ...leadColumns],
    FORECASTERS.map(([name, pick]) => [name, ...leads.map((l) => cell(atLead(l), pick))])
  );
  const water = (name: string, pick: (f: DayForecast, lead: number) => number | undefined) => [
    name,
    ...leads.map((l) => {
      const measured = atLead(l).filter((r) => r.obs.gaugeIn !== null);
      const s = compare(measured, (f) => pick(f, l), (r) => r.obs.gaugeIn!);
      return s.n ? `${s.mae.toFixed(3)} (${signed(s.bias)})` : '—';
    }),
  ];
  const weightedLiquid = (f: DayForecast, lead: number) => {
    const parts = Object.entries(f.liquid).map(([m, v]) => {
      const cfg = LEGACY_MODELS.find((c) => c.id === m);
      return [v, cfg ? modelWeightAtHour(cfg, lead * 24, null) : 0] as const;
    });
    const den = parts.reduce((a, [, w]) => a + w, 0);
    return den > 0 ? parts.reduce((a, [v, w]) => a + v * w, 0) / den : undefined;
  };
  table(
    'Rain and melted snow against the precipitation gauge: mean absolute error (bias), inches of water',
    ['Forecast', ...leadColumns],
    [
      water('Resort page weights', weightedLiquid),
      water('Plain average of the models', (f) => mean(values(f.liquid))),
      ...LEGACY_MODELS.map((m) => water(m.shortName, (f) => f.liquid[m.id as Model])),
    ]
  );
  if (rows.some((r) => r.obs.sweGainIn !== undefined)) {
    const swe = (name: string, pick: (f: DayForecast, lead: number) => number | undefined) => [
      name,
      ...leads.map((l) => {
        const measured = atLead(l).filter((r) => r.obs.sweGainIn !== undefined);
        const s = compare(measured, (f) => pick(f, l), (r) => r.obs.sweGainIn!);
        return s.n ? `${s.mae.toFixed(3)} (${signed(s.bias)})` : '—';
      }),
    ];
    table(
      'Liquid precipitation against SNOTEL SWE gain (non-circular snowpack water): MAE (bias), inches',
      ['Forecast', ...leadColumns],
      [
        swe('Resort page weights', weightedLiquid),
        swe('Plain average of the models', (f) => mean(values(f.liquid))),
      ]
    );
  }
  table(
    'Snow error (bias) on snowy days (3 inches or more observed or in the plain average)',
    ['Forecast', ...leadColumns],
    FORECASTERS.map(([name, pick]) => [
      name,
      ...leads.map((l) =>
        cell(atLead(l).filter((r) => r.obs.snowIn >= 3 || mean(values(r.forecast.native)) >= 3), pick)
      ),
    ])
  );
  table(
    'Snow error (bias) on heavy-snow days (6 inches or more observed or in the plain average)',
    ['Forecast', ...leadColumns],
    FORECASTERS.slice(0, 4).map(([name, pick]) => [
      name,
      ...leads.map((l) =>
        cell(atLead(l).filter((r) => r.obs.snowIn >= 6 || mean(values(r.forecast.native)) >= 6), pick)
      ),
    ])
  );
  // 72-hour rolling storm totals reduce double-penalizing slight 3–6 hour timing shifts.
  const rolling72 = (lead: number, pick: (f: DayForecast) => number | undefined) => {
    const byStation = new Map<string, Map<string, Row>>();
    for (const r of atLead(lead)) {
      const m = byStation.get(r.station) ?? new Map<string, Row>();
      m.set(r.date, r);
      byStation.set(r.station, m);
    }
    const pairs: { forecast: number; observed: number }[] = [];
    for (const days of byStation.values()) {
      for (const [d0, r0] of days) {
        const d1 = nextDay(d0);
        const d2 = nextDay(d1);
        const r1 = days.get(d1);
        const r2 = days.get(d2);
        if (!r1 || !r2) continue;
        const f0 = pick(r0.forecast);
        const f1 = pick(r1.forecast);
        const f2 = pick(r2.forecast);
        if (f0 === undefined || f1 === undefined || f2 === undefined) continue;
        pairs.push({ forecast: f0 + f1 + f2, observed: r0.obs.snowIn + r1.obs.snowIn + r2.obs.snowIn });
      }
    }
    const s = score(pairs);
    return s.n ? `${s.mae.toFixed(2)} (${signed(s.bias)})` : '—';
  };
  table(
    '72-hour rolling snowfall totals: mean absolute error (bias), inches',
    ['Forecast', ...leadColumns],
    FORECASTERS.slice(0, 4).map(([name, pick]) => [name, ...leads.map((l) => rolling72(l, pick))])
  );
  const regions = [...new Set(rows.map((r) => r.region))];
  table(
    'Mean absolute error (bias) by region, all lead times',
    ['Region', 'Observed', ...FORECASTERS.slice(0, 4).map(([name]) => name)],
    regions.map((region) => {
      const subset = rows.filter((r) => r.region === region);
      return [
        region,
        mean(subset.map((r) => r.obs.snowIn)).toFixed(2),
        ...FORECASTERS.slice(0, 4).map(([, pick]) => cell(subset, pick)),
      ];
    })
  );
  table(
    'Resort page blend against others: difference in mean absolute error (95% interval over 5-day blocks)',
    ['Compared with', ...leadColumns],
    FORECASTERS.slice(1).map(([name, pick]) => [
      name,
      ...leads.map((l) => {
        const diffs = atLead(l).flatMap((r) => {
          const other = pick(r.forecast);
          if (other === undefined) return [];
          const value = Math.abs(r.forecast.apex - r.obs.snowIn) - Math.abs(other - r.obs.snowIn);
          return [{ block: String(Math.floor(Date.parse(r.date) / (5 * 86_400_000))), value }];
        });
        if (diffs.length === 0) return '—';
        const [low, high] = blockInterval(diffs);
        return `${signed(mean(diffs.map((d) => d.value)))} (${signed(low)} to ${signed(high)})`;
      }),
    ])
  );
}

if (process.argv[1]?.endsWith('backtest.ts')) {
  const season = process.argv.includes('--held-out') ? 'held-out' : 'tuning';
  const { begin, end } = SEASONS[season];
  if (process.argv.includes('--northeast')) {
    report(await loadNortheastRows(begin, end, NOT_ARCHIVED), season, NORTHEAST_LEADS);
  } else {
    report(await loadRows(season), season);
    // Uses earlier winters only, so it does not touch the held-out season.
    if (season === 'tuning') await reportStations();
  }
}
