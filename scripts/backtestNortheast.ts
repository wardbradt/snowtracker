import { cachedJson, fetchArchive } from './backtestData.ts';
import { forecastDay, MODELS, type Model } from './backtestLib.ts';

/**
 * The Northeast has no SNOTEL stations. Here people measure new snow once a day, mostly at 6 or 7 AM.
 * Chosen before any score: 1,700 ft or higher, at least 105 days in the tuning season, four states.
 */
const STATIONS = [
  { triplet: 'USC00276818', name: 'Pinkham Notch, NH', lat: 44.2581, lon: -71.2525, elevationFt: 2025 },
  { triplet: 'USC00271190', name: 'Carter Notch Hut, NH', lat: 44.2594, lon: -71.1956, elevationFt: 3317 },
  { triplet: 'USC00274810', name: 'Lonesome Lake Hut, NH', lat: 44.1383, lon: -71.703, elevationFt: 2746 },
  { triplet: 'USC00279970', name: 'Zealand Falls Hut, NH', lat: 44.1958, lon: -71.4944, elevationFt: 2700 },
  { triplet: 'USC00177039', name: 'Rangeley, ME', lat: 44.9892, lon: -70.6722, elevationFt: 1780 },
  { triplet: 'USC00436335', name: 'Peru, VT', lat: 43.2628, lon: -72.9056, elevationFt: 1700 },
  { triplet: 'USC00304555', name: 'Lake Placid, NY', lat: 44.3042, lon: -73.9839, elevationFt: 1888 },
  { triplet: 'US1VTWR0017', name: 'Rochester, VT', lat: 43.8942, lon: -72.7699, elevationFt: 2026 },
];
export const NORTHEAST_LEADS = [1, 3, 5];

export interface DailySummary {
  STATION: string;
  DATE: string;
  SNOW?: string;
  PRCP?: string;
  /** Four fields. The last one is the local time of the reading, like 0700, or empty. */
  SNOW_ATTRIBUTES?: string;
}

const DAY = 86_400_000;
const shift = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

/** The UTC hour of a reading. Without a time it counts as 7 AM, the usual one. */
export function readingHourUtc(date: string, attributes = ''): string {
  const time = attributes.split(',')[3] || '0700';
  const hour = Math.round(Number(time.slice(0, 2)) + Number(time.slice(2)) / 60);
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${date}T12:00Z`))
    .find((p) => p.type === 'timeZoneName')!.value;
  return new Date(Date.parse(`${date}T00:00Z`) + (hour - Number(offset.slice(3, 6))) * 3_600_000).toISOString().slice(0, 16);
}

export async function loadNortheastRows(begin: string, end: string, notArchived: Record<number, Model[]>) {
  const readings = await cachedJson<DailySummary[]>(
    `northeast-${begin}-${end}`,
    `https://www.ncei.noaa.gov/access/services/data/v1?dataset=daily-summaries&stations=${STATIONS.map((s) => s.triplet).join(',')}` +
      `&startDate=${begin}&endDate=${end}&dataTypes=SNOW,PRCP&format=json&units=standard&includeAttributes=true`
  );
  const rows = [];
  for (const station of STATIONS) {
    const byDate = new Map(readings.filter((r) => r.STATION === station.triplet && r.SNOW !== undefined).map((r) => [r.DATE, r]));
    for (const lead of NORTHEAST_LEADS) {
      const archive = await fetchArchive(station, lead, begin, shift(end, 1));
      const expected = MODELS.filter((m) => !notArchived[lead]?.includes(m));
      for (const [date, reading] of byDate) {
        // After a gap, a reading can hold the snow of several days.
        if (!byDate.has(shift(date, -1))) continue;
        // The last of the 24 hours is stamped with the time of the reading.
        const start = archive.time.indexOf(readingHourUtc(date, reading.SNOW_ATTRIBUTES)) - 23;
        const forecast = forecastDay(archive, date, station.elevationFt, expected, start, lead * 24);
        if (!forecast) continue;
        const obs = { snowIn: Number(reading.SNOW), gaugeIn: reading.PRCP === undefined ? null : Number(reading.PRCP) };
        rows.push({ station: station.name, region: station.name, date, lead, obs, forecast });
      }
    }
  }
  return rows;
}
