/** Checks the app's elevation and snow ratio rules against SNOTEL stations alone, without forecasts. */
import { computeDynamicSLR, computeWetBulbF } from '../server/services/snowEngine.ts';
import { fetchStationDays, fetchStations, type Station } from './backtestData.ts';
import { observations, type Observation } from './backtestLib.ts';

// December to March of the two winters before the held-out season.
const WINTERS = [
  { name: 'winter-2024', begin: '2023-12-01', end: '2024-04-01' },
  { name: 'winter-2025', begin: '2024-12-01', end: '2025-04-01' },
];
const MAX_PAIR_MILES = 8;
const MIN_PAIR_FEET = 800;

interface Pair {
  low: Station;
  high: Station;
}

function distanceMiles(a: Station, b: Station): number {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, (b.lat - a.lat) * rad) * 3959;
}

/** Neighboring stations at clearly different elevations, each station used in one pair at most. */
export function findPairs(stations: Station[]): Pair[] {
  const candidates: (Pair & { miles: number })[] = [];
  for (const low of stations) {
    for (const high of stations) {
      if (high.elevationFt - low.elevationFt < MIN_PAIR_FEET) continue;
      const miles = distanceMiles(low, high);
      if (miles <= MAX_PAIR_MILES) candidates.push({ low, high, miles });
    }
  }
  const used = new Set<string>();
  return candidates
    .sort((a, b) => a.miles - b.miles)
    .filter(({ low, high }) => {
      if (used.has(low.triplet) || used.has(high.triplet)) return false;
      used.add(low.triplet).add(high.triplet);
      return true;
    });
}

export function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

const spread = (values: number[], digits: number) =>
  `${quantile(values, 0.5).toFixed(digits)} (${quantile(values, 0.25).toFixed(digits)} to ${quantile(values, 0.75).toFixed(digits)})`;

export async function reportStations(): Promise<void> {
  const stations = (await fetchStations()).filter((s) => !s.triplet.includes(':AK:'));
  const pairs = findPairs(stations);
  const triplets = [...new Set(pairs.flatMap((p) => [p.low.triplet, p.high.triplet]))].sort();

  const perThousand = { snow: [] as number[], coldSnow: [] as number[], water: [] as number[], gauge: [] as number[], temp: [] as number[] };
  const ratios: { tempF: number; observed: number; app: number }[] = [];
  for (const { name, begin, end } of WINTERS) {
    const history = await fetchStationDays(name, triplets, begin, end);
    const observed = new Map(triplets.map((t) => [t, observations(history.get(t) ?? [])]));
    for (const { low, high } of pairs) {
      const [a, b] = [observed.get(low.triplet)!, observed.get(high.triplet)!];
      const shared = [...a.keys()].filter((d) => b.has(d));
      if (shared.length < 100) continue;
      const thousands = (high.elevationFt - low.elevationFt) / 1000;
      const growth = (pick: (o: Observation) => number | null, days = shared) => {
        let [lower, upper] = [0, 0];
        for (const d of days) {
          const [x, y] = [pick(a.get(d)!), pick(b.get(d)!)];
          if (x === null || y === null) continue;
          lower += x;
          upper += y;
        }
        return lower > 5 ? ((upper / lower) ** (1 / thousands) - 1) * 100 : null;
      };
      const push = (list: number[], value: number | null) => value !== null && list.push(value);
      push(perThousand.snow, growth((o) => o.snowIn));
      // Too cold for rain at either station, so only the amount differs.
      const cold = shared.filter((d) => (a.get(d)!.tempF ?? 99) <= 26);
      push(perThousand.coldSnow, growth((o) => o.snowIn, cold));
      push(perThousand.water, growth((o) => o.sweGainIn));
      push(perThousand.gauge, growth((o) => o.gaugeIn));
      const lapses = shared.flatMap((d) => {
        const [x, y] = [a.get(d)!, b.get(d)!];
        // Storm days only: the app applies its cooling rate to snowfall.
        return x.tempF !== null && y.tempF !== null && y.sweGainIn >= 0.2 ? [(x.tempF - y.tempF) / thousands] : [];
      });
      if (lapses.length >= 10) perThousand.temp.push(lapses.reduce((s, v) => s + v, 0) / lapses.length);
    }
    for (const days of observed.values()) {
      for (const o of days.values()) {
        // No condition on depth: that would keep only the days with a high ratio.
        if (o.tempF === null || o.depthGainIn === null || o.sweGainIn < 0.7) continue;
        ratios.push({
          tempF: o.tempF,
          observed: o.depthGainIn / o.sweGainIn,
          app: computeDynamicSLR(computeWetBulbF(o.tempF, 90), 10),
        });
      }
    }
  }

  console.log(`\n### Change with elevation, ${pairs.length} pairs of neighboring stations, two winters\n`);
  console.log('| Per 1,000 ft higher | Observed median (middle half) | App |');
  console.log('| :--- | ---: | ---: |');
  console.log(`| Estimated snowfall | ${spread(perThousand.snow, 0)}% | +14% (past days and days 11–15) |`);
  console.log(`| Estimated snowfall, days at 26°F or colder | ${spread(perThousand.coldSnow, 0)}% | |`);
  console.log(`| Snowpack water gained | ${spread(perThousand.water, 0)}% | |`);
  console.log(`| Precipitation gauge | ${spread(perThousand.gauge, 0)}% | +8% |`);
  console.log(`| Cooling on snowy days, °F | ${spread(perThousand.temp, 1)} | 3.3 |`);

  console.log(`\n### Snow ratio on ${ratios.length} station-days with 0.7 inches of water or more\n`);
  console.log('| Day mean temperature | Days | Observed depth gain ÷ water gain | App ratio |');
  console.log('| :--- | ---: | ---: | ---: |');
  for (const [from, to] of [[-20, 10], [10, 15], [15, 20], [20, 25], [25, 30], [30, 36]]) {
    const bin = ratios.filter((r) => r.tempF >= from && r.tempF < to);
    if (bin.length < 20) continue;
    const label = from < 0 ? `below ${to}°F` : `${from}–${to}°F`;
    console.log(
      `| ${label} | ${bin.length} | ${spread(bin.map((r) => r.observed), 1)} | ${quantile(bin.map((r) => r.app), 0.5).toFixed(1)} |`
    );
  }
}
