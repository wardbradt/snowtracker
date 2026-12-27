import { RESORTS } from '../../shared/resorts.ts';
import type { LiveResortReport } from '../../shared/types.ts';
import { persistentCache } from './persistentCache.ts';
import { fetchOfficialReport } from './resortOps.ts';
import { addDays, MORNING_ENDS, round1 } from './resortReports.ts';

export interface ReportedDay {
  snowIn: number;
  /** Only when the resort measures it separately. */
  summitSnowIn?: number;
}

export interface ReportedSnow {
  /** When the newest morning report was filed, on the resort's clock. */
  filedAt: string;
  /** Snowfall by the date it fell on. */
  days: Record<string, ReportedDay>;
}

const DAY = 86_400_000;
const KEPT_DAYS = 16;
/** A report "updated" soon after midnight still has the figures of the last morning. */
const MORNING_STARTS = '03';
/** Reports come from about 45 websites. This many resorts are asked for at a time. */
const AT_ONCE = 16;


/** The filing time on the resort's clock. Only Ski Utah's times are in UTC. */
function filedLocally(updatedAt: string): string {
  if (!updatedAt.endsWith('Z')) return updatedAt.slice(0, 16);
  return new Date(updatedAt).toLocaleString('sv-SE', { timeZone: 'America/Denver' }).slice(0, 16).replace(' ', 'T');
}

/** Adds what a report says about the last two days to the days known from earlier reports. */
export function addReport(known: ReportedSnow | undefined, report: LiveResortReport): ReportedSnow | undefined {
  if (!report.updatedAt || Number.isNaN(Date.parse(report.updatedAt)) || report.snow24hIn === null) return known;
  const filedAt = filedLocally(report.updatedAt);
  const hour = filedAt.slice(11, 13);
  if (hour < MORNING_STARTS || hour >= MORNING_ENDS || (known && filedAt < known.filedAt)) return known;

  const filedOn = filedAt.slice(0, 10);
  const oldest = addDays(filedOn, -KEPT_DAYS);
  const days = Object.fromEntries(Object.entries(known?.days ?? {}).filter(([date]) => date >= oldest));

  const { snow24hIn, snow48hIn, summit24hIn = null, summit48hIn = null } = report;
  days[addDays(filedOn, -1)] = { snowIn: snow24hIn, ...(summit24hIn !== null && { summitSnowIn: summit24hIn }) };
  // The day before that is the rest of the 48 hours, unless its own report is known.
  const dayBefore = addDays(filedOn, -2);
  if (!days[dayBefore] && snow48hIn !== null && snow48hIn >= snow24hIn) {
    const summit = summit24hIn !== null && summit48hIn !== null && summit48hIn >= summit24hIn;
    days[dayBefore] = {
      snowIn: round1(snow48hIn - snow24hIn),
      ...(summit && { summitSnowIn: round1(summit48hIn - summit24hIn) }),
    };
  }
  return { filedAt, days };
}

/** Joins two records of one resort. A day's own report counts more than the rest of a later 48 hours. */
export function joinReported(a: ReportedSnow | undefined, b: ReportedSnow | undefined): ReportedSnow | undefined {
  if (!a || !b) return a ?? b;
  const [older, newer] = a.filedAt <= b.filedAt ? [a, b] : [b, a];
  const newest = addDays(newer.filedAt.slice(0, 10), -1);
  const days = { ...newer.days, ...older.days, [newest]: newer.days[newest] };
  const oldest = addDays(newest, 1 - KEPT_DAYS);
  return { filedAt: newer.filedAt, days: Object.fromEntries(Object.entries(days).filter(([date]) => date >= oldest)) };
}

const FILE = 'reported-snow-v1.json';
// A little less than the 30 minutes between scheduled refreshes, so that each of them asks again.
const LIMITS = { freshMs: 25 * 60_000, maxStaleMs: 3 * 3_600_000, maxFallbackMs: KEPT_DAYS * DAY };

/**
 * What resorts reported for the past days, by resort id. Saved, because most reports only cover the last two.
 * With `wait`, old reports are replaced before answering.
 */
export async function fetchReportedSnow(wait = false): Promise<Record<string, ReportedSnow>> {
  const { data } = await persistentCache.getOrRefresh<Record<string, ReportedSnow>>(
    FILE,
    wait ? { ...LIMITS, maxStaleMs: LIMITS.freshMs } : LIMITS,
    async (previous) => {
      // An instance that started while the storage did not answer knows only the last two days.
      const all = { ...(await persistentCache.stored<Record<string, ReportedSnow>>(FILE)) };
      for (const [id, snow] of Object.entries(previous ?? {})) all[id] = joinReported(all[id], snow)!;
      let answers = 0;
      const waiting = RESORTS.filter((r) => r.country === 'US' || r.country === 'CA');
      const askNext = async (): Promise<void> => {
        const resort = waiting.shift();
        if (!resort) return;
        const { report, earlier = [] } = await fetchOfficialReport(resort);
        if (report) {
          answers++;
          const oldestFirst = [report, ...earlier].reverse();
          const snow = joinReported(all[resort.id], oldestFirst.reduce(addReport, undefined as ReportedSnow | undefined));
          if (snow) all[resort.id] = snow;
        }
        return askNext();
      };
      await Promise.all(Array.from({ length: AT_ONCE }, askNext));
      if (answers === 0) throw new Error('No resort report could be loaded');
      return all;
    }
  );
  return data;
}
