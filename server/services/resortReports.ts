import type { LiveResortReport, Resort } from '../../shared/types.ts';
import { cache } from './cache.ts';
import { decodeEntities } from './entities.ts';

/**
 * Snow reports from the resorts' own websites. Most resorts share one of a few website systems, so there
 * is one reader per system and a table of the resorts that use it. Nothing here needs a key or a sign-in.
 * Left out on purpose: sites that refuse programs (all of Vail Resorts, Whiteface, Gore), and pages whose
 * "last updated" is only the time they were opened (Telluride), because an old report would look new.
 */

export const HEADERS = { 'User-Agent': 'WardSnow/1.0 (open-data snow forecast)' };

export interface OwnReport {
  report: LiveResortReport;
  /** Reports of the days before, newest first, when the site keeps them. */
  earlier?: LiveResortReport[];
}

/** A morning report counts the day before. One filed later may count snow of its own day, or repeat old zeros. */
export const MORNING_ENDS = '11';

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
export const round1 = (v: number) => Math.round(v * 10) / 10;

export function parseFloatOrNull(val: unknown): number | null {
  const digits = String(val ?? '').replace(/[^0-9.-]/g, '');
  // "N/A" has no digits, and Number('') is 0.
  if (!/\d/.test(digits)) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? round1(n) : null;
}

export function parseIntOrNull(val: unknown): number | null {
  const n = parseFloatOrNull(val);
  return n === null ? null : Math.round(n);
}

const cmToIn = (cm: number | null) => (cm === null ? null : round1(cm / 2.54));

export const oneLine = (text: string) => decodeEntities(text).replace(/\s+/g, ' ').trim();

const comment = (html: string | null | undefined) => oneLine((html ?? '').replace(/<[^>]+>/g, ' ')).slice(0, 320) || null;

/** No feed documents its own status, so only the counts decide. */
export function statusFromCounts(
  trailsOpen: number | null,
  liftsOpen: number | null
): LiveResortReport['operatingStatus'] {
  if ((trailsOpen ?? 0) > 0 || (liftsOpen ?? 0) > 0) return 'Open';
  return trailsOpen === null && liftsOpen === null ? 'Unknown' : 'Closed';
}

function official(resort: Resort, fields: Partial<LiveResortReport>): LiveResortReport {
  const { trailsOpen = null, trailsTotal = null, liftsOpen = null } = fields;
  // Resorts that do not fill the depth in show 0, even with runs open.
  const depth = (v: number | null | undefined) => v || null;
  return {
    source: resort.name,
    isOfficial: true,
    operatingStatus: statusFromCounts(trailsOpen, liftsOpen),
    updatedAt: null,
    overnightIn: null,
    snow24hIn: null,
    snow48hIn: null,
    seasonTotalIn: null,
    liftsOpen,
    liftsTotal: null,
    trailsOpen,
    trailsTotal,
    acresOpen: null,
    acresTotal: null,
    openPct: trailsOpen !== null && trailsTotal ? Math.round((trailsOpen / trailsTotal) * 100) : null,
    surfaceCondition: null,
    resortComments: null,
    ...fields,
    baseDepthIn: depth(fields.baseDepthIn),
    baseDepthMaxIn: depth(fields.baseDepthMaxIn),
  };
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res;
}

const getJson = async <T>(url: string) => (await (await get(url)).json()) as T;

/** "2026-12-27T07:47:10" on the clock of a time zone. */
const localTime = (at: number | string, timeZone: string) =>
  new Date(at).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T');

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = `(${MONTHS.join('|')})[a-z]*\\.?`;

/** Reads the time that a page prints, in any of the forms that resorts use. Null without a date and a time of day. */
export function parseReportTime(text: string, now = Date.now()): string | null {
  let year: string | undefined;
  let month: number;
  let day: string;
  let m: RegExpMatchArray | null;
  if ((m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) [year, month, day] = [m[1], Number(m[2]), m[3]];
  else if ((m = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/))) [month, day, year] = [Number(m[1]), m[2], m[3]];
  else if ((m = text.match(new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (\\d{4})\\b)?`, 'i'))))
    [month, day, year] = [MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2], m[3]];
  else if ((m = text.match(new RegExp(`\\b(\\d{1,2}) ${MONTH},? (\\d{4})\\b`, 'i'))))
    [day, month, year] = [m[1], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[3]];
  else return null;

  const rest = text.replace(m[0], ' ');
  const clock = rest.match(/\b(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])\.?m\b/i) ?? rest.match(/\b(\d{1,2}):(\d{2})/);
  if (!clock) return null;
  const hour = clock[3] ? (Number(clock[1]) % 12) + (clock[3].toLowerCase() === 'p' ? 12 : 0) : Number(clock[1]);
  const two = (v: number | string) => String(v).padStart(2, '0');
  const inYear = (y: number) => `${y}-${two(month)}-${two(day)}T${two(hour)}:${clock[2] ?? '00'}:00`;
  const distance = (iso: string) => Math.abs(Date.parse(`${iso}Z`) - now);
  const thisYear = new Date(now).getUTCFullYear();
  const iso = year
    ? inYear(year.length === 2 ? 2000 + Number(year) : Number(year))
    : // Around New Year, "December 31" is last year's.
      [thisYear - 1, thisYear, thisYear + 1].map(inYear).reduce((a, b) => (distance(b) < distance(a) ? b : a));
  return Number.isNaN(Date.parse(`${iso}Z`)) ? null : iso;
}

// --- Jackson Hole -----------------------------------------------------------------------------------------

type Quantity = { value?: string } | null | undefined;
interface JacksonHoleSnow {
  newSnowLast24H?: Quantity;
  newSnowLast48H?: Quantity;
  newSnowSinceLiftsClosed?: Quantity;
  totalSnowDepth?: Quantity;
  seasonTotalSnow?: Quantity;
}

async function readJacksonHole(resort: Resort): Promise<OwnReport> {
  const json = await getJson<{
    lastModified?: string;
    snow?: { detail?: string; midMountain?: JacksonHoleSnow; tramSummit?: JacksonHoleSnow };
    liftStatus?: { openLifts?: number; totalLifts?: number };
    trailStatus?: { openTrails?: number; totalTrails?: number };
  }>('https://jacksonhole-prod.zaneray.com/api/all.json');
  const { midMountain: mid, tramSummit: summit } = json.snow ?? {};
  const inches = (q: Quantity) => parseFloatOrNull(q?.value);
  return {
    report: official(resort, {
      // "2026-12-27T06:07:00.000-07:00" is already the resort's own time.
      updatedAt: json.lastModified?.slice(0, 19) ?? null,
      overnightIn: inches(mid?.newSnowSinceLiftsClosed),
      snow24hIn: inches(mid?.newSnowLast24H),
      snow48hIn: inches(mid?.newSnowLast48H),
      summit24hIn: inches(summit?.newSnowLast24H),
      summit48hIn: inches(summit?.newSnowLast48H),
      baseDepthIn: inches(mid?.totalSnowDepth),
      baseDepthMaxIn: inches(summit?.totalSnowDepth),
      seasonTotalIn: inches(mid?.seasonTotalSnow),
      liftsOpen: parseIntOrNull(json.liftStatus?.openLifts),
      liftsTotal: parseIntOrNull(json.liftStatus?.totalLifts),
      trailsOpen: parseIntOrNull(json.trailStatus?.openTrails),
      trailsTotal: parseIntOrNull(json.trailStatus?.totalTrails),
      resortComments: comment(json.snow?.detail),
    }),
  };
}

// --- mtnfeed: Alterra and others --------------------------------------------------------------------------

const MTNFEED_IDS: Record<string, number> = {
  stratton: 1, snowshoe: 2, 'blue-mountain-on': 3, tremblant: 4, 'winter-park': 5, steamboat: 6,
  'bear-mountain': 57, 'snow-summit': 58, 'june-mountain': 59, mammoth: 60, 'palisades-tahoe': 61,
  sugarbush: 70, 'crystal-mountain': 80, 'a-basin': 93, schweitzer: 168, 'snow-valley': 173,
};

type MtnfeedArea = Partial<Record<'SinceLiftsClosedIn' | 'BaseIn' | 'Last24HoursIn' | 'Last48HoursIn', string>>;

async function readMtnfeed(resort: Resort): Promise<OwnReport> {
  const { SnowReport: snow } = await getJson<{
    SnowReport?: {
      LastUpdate?: string;
      BaseConditions?: string;
      Report?: string;
      SeasonTotalIn?: string;
      OpenTerrainAcres?: string;
      TotalTerrainAcres?: string;
      TotalOpenLifts?: number;
      TotalLifts?: number;
      TotalOpenTrails?: number;
      TotalTrails?: number;
      BaseArea?: MtnfeedArea;
      MidMountainArea?: MtnfeedArea;
      SummitArea?: MtnfeedArea;
    };
  }>(`https://mtnpowder.com/feed?resortId=${MTNFEED_IDS[resort.id]}`);
  if (!snow) throw new Error(`mtnpowder.com has no report for ${resort.id}`);
  // Many resorts measure in one or two places only and leave "--" in the others.
  const measures = (area?: MtnfeedArea) => parseFloatOrNull(area?.Last24HoursIn) !== null;
  const { BaseArea: base, MidMountainArea: mid, SummitArea: top } = snow;
  const main = [mid, base, top].find(measures);
  const summit = main !== top && measures(top) ? top : undefined;
  return {
    report: official(resort, {
      // "2026-12-27T07:47:10-0800" is already the resort's own time.
      updatedAt: snow.LastUpdate?.slice(0, 19) ?? null,
      overnightIn: parseFloatOrNull(main?.SinceLiftsClosedIn),
      snow24hIn: parseFloatOrNull(main?.Last24HoursIn),
      snow48hIn: parseFloatOrNull(main?.Last48HoursIn),
      summit24hIn: parseFloatOrNull(summit?.Last24HoursIn),
      summit48hIn: parseFloatOrNull(summit?.Last48HoursIn),
      baseDepthIn: parseFloatOrNull(main?.BaseIn),
      baseDepthMaxIn: deeper(parseFloatOrNull(summit?.BaseIn), parseFloatOrNull(main?.BaseIn)),
      seasonTotalIn: parseFloatOrNull(snow.SeasonTotalIn),
      liftsOpen: parseIntOrNull(snow.TotalOpenLifts),
      liftsTotal: parseIntOrNull(snow.TotalLifts),
      trailsOpen: parseIntOrNull(snow.TotalOpenTrails),
      trailsTotal: parseIntOrNull(snow.TotalTrails),
      acresOpen: parseIntOrNull(snow.OpenTerrainAcres),
      acresTotal: parseIntOrNull(snow.TotalTerrainAcres),
      surfaceCondition: snow.BaseConditions?.replace(/^--$/, '') || null,
      resortComments: comment(snow.Report?.replace(/^--$/, '')),
    }),
  };
}

/** The upper end of a range of depths, or null when there is no range. */
const deeper = (upper: number | null, lower: number | null) =>
  upper !== null && lower !== null && upper > lower ? upper : null;

// --- ReportPal: Boyne Resorts -----------------------------------------------------------------------------

interface ReportPalSite {
  origin: string;
  code: string;
  timeZone: string;
  /** The place to read when the resort lists several. */
  place?: string;
  summit?: string;
  /** The counts of lifts and runs cover other mountains too. */
  sharedCounts?: true;
}

const REPORTPAL_SITES: Record<string, ReportPalSite> = {
  'big-sky': { origin: 'https://www.bigskyresort.com', code: 'bs', timeZone: 'America/Denver' },
  'boyne-mountain': { origin: 'https://www.boynemountain.com', code: 'bm', timeZone: 'America/Detroit' },
  'the-highlands': { origin: 'https://www.highlandsharborsprings.com', code: 'th', timeZone: 'America/Detroit' },
  'loon-mountain': { origin: 'https://www.loonmtn.com', code: 'lm', timeZone: 'America/New_York' },
  sugarloaf: { origin: 'https://www.sugarloaf.com', code: 'sl', timeZone: 'America/New_York' },
  'sunday-river': { origin: 'https://www.sundayriver.com', code: 'sr', timeZone: 'America/New_York' },
  // British Columbia stays on UTC-7 in winter since 2026, which older time zone data does not know.
  cypress: { origin: 'https://www.cypressmountain.com', code: 'cy', timeZone: 'Etc/GMT+7', place: 'Mid Mountain' },
  snoqualmie: { origin: 'https://www.summitatsnoqualmie.com', code: 'ss', timeZone: 'America/Los_Angeles', place: 'Summit West' },
  alpental: {
    origin: 'https://www.summitatsnoqualmie.com', code: 'ss', timeZone: 'America/Los_Angeles',
    place: 'Alpental Mid', summit: 'Alpental Top', sharedCounts: true,
  },
};

type Inches = { inches?: string } | null | undefined;
interface ReportPalPlace {
  name: string;
  primarySurface?: string;
  snowOverNight?: Inches;
  snow24Hours?: Inches;
  snow48Hours?: Inches;
  snowSeasonTotal?: Inches;
  baseMin?: Inches;
  baseMax?: Inches;
}

async function readReportPal(resort: Resort): Promise<OwnReport> {
  const site = REPORTPAL_SITES[resort.id];
  const json = await getJson<{
    commentsUpdated?: string;
    comments?: { comment?: { text?: string }[] };
    currentConditions?: {
      resortwide?: { numTrailsOpen?: number; numTrailsTotal?: number; numLiftsOpen?: number; numLiftsTotal?: number };
      resortLocations?: { location?: ReportPalPlace[] };
    };
  }>(`${site.origin}/api/reportpal?resortName=${site.code}&useReportPal=true`);
  const places = json.currentConditions?.resortLocations?.location ?? [];
  const main = site.place ? places.find((p) => p.name === site.place) : places[0];
  const summit = site.summit ? places.find((p) => p.name === site.summit) : undefined;
  if (!main) throw new Error(`${resort.id} does not list ${site.place ?? 'any place'}`);
  const counts = site.sharedCounts ? undefined : json.currentConditions?.resortwide;
  const inches = (q: Inches) => parseFloatOrNull(q?.inches);
  return {
    report: official(resort, {
      // The time of the snow reporter's text. The one of the whole feed changes with every lift.
      updatedAt: json.commentsUpdated ? localTime(json.commentsUpdated, site.timeZone) : null,
      overnightIn: inches(main.snowOverNight),
      snow24hIn: inches(main.snow24Hours),
      snow48hIn: inches(main.snow48Hours),
      summit24hIn: inches(summit?.snow24Hours),
      summit48hIn: inches(summit?.snow48Hours),
      baseDepthIn: inches(main.baseMin),
      baseDepthMaxIn: deeper(inches(summit ? summit.baseMax : main.baseMax), inches(main.baseMin)),
      seasonTotalIn: inches(main.snowSeasonTotal),
      liftsOpen: parseIntOrNull(counts?.numLiftsOpen),
      liftsTotal: parseIntOrNull(counts?.numLiftsTotal),
      trailsOpen: parseIntOrNull(counts?.numTrailsOpen),
      trailsTotal: parseIntOrNull(counts?.numTrailsTotal),
      surfaceCondition: main.primarySurface || null,
      resortComments: comment(json.comments?.comment?.find((c) => c.text)?.text),
    }),
  };
}

// --- Powdr ------------------------------------------------------------------------------------------------

const POWDR_HOSTS: Record<string, string> = {
  'copper-mountain': 'api.coppercolorado.com',
  eldora: 'api.eldora.com',
  'mt-bachelor': 'api.mtbachelor.com',
  silverstar: 'api.skisilverstar.com',
};

interface PowdrReport {
  date: string;
  location?: { name?: string };
  report?: string;
  /** New snow since the report before. */
  amount?: number;
  overnight_amount?: number;
  base_depth?: number;
  unit_of_measurement?: string;
  /** Has 24 and 48 hours too, but counted back from now, so they become 0 as a report gets older. */
  computed?: { total?: number };
}

async function readPowdr(resort: Resort): Promise<OwnReport> {
  const all = await getJson<PowdrReport[]>(
    `https://${POWDR_HOSTS[resort.id]}/api/v1/dor/drupal/snow-reports?sort=date&direction=desc`
  );
  // Mt. Bachelor also reports its cross-country center.
  const newestFirst = all.filter((r) => r.location?.name === 'Primary').sort((a, b) => b.date.localeCompare(a.date));
  /** Snow since the morning report of some days before. Null when that one is missing, because then the time is unknown. */
  const snowSince = (daysBefore: number, i: number) => {
    const morning = (days: number) => `${addDays(newestFirst[i].date.slice(0, 10), -days)} ${MORNING_ENDS}`;
    const since = newestFirst.slice(i).filter((r) => r.date > morning(daysBefore));
    const start = newestFirst[i + since.length];
    if (!start || start.date <= morning(daysBefore + 1)) return null;
    return since.some((r) => typeof r.amount !== 'number') ? null : since.reduce((sum, r) => sum + r.amount!, 0);
  };
  const [report, ...earlier] = newestFirst
    .map((r, i) => {
      const inches = (v: number | null | undefined) =>
        r.unit_of_measurement === 'cm' ? cmToIn(parseFloatOrNull(v)) : parseFloatOrNull(v);
      return official(resort, {
        updatedAt: r.date.replace(' ', 'T'),
        overnightIn: inches(r.overnight_amount),
        snow24hIn: inches(snowSince(1, i)),
        snow48hIn: inches(snowSince(2, i)),
        baseDepthIn: inches(r.base_depth),
        seasonTotalIn: inches(r.computed?.total),
        resortComments: comment(r.report),
      });
    });
  if (!report) throw new Error(`${resort.id} has no snow reports`);
  return { report, earlier };
}

// --- Resorts of the Canadian Rockies ----------------------------------------------------------------------

/** Mont-Sainte-Anne has the same file, but it is a copy of Nakiska's from 2022. */
const RCR_HOSTS: Record<string, string> = {
  fernie: 'skifernie.com',
  kimberley: 'skikimberley.com',
  'kicking-horse': 'kickinghorseresort.com',
  nakiska: 'skinakiska.com',
};

async function readRcr(resort: Resort): Promise<OwnReport> {
  const json = await getJson<Record<string, string | undefined>>(
    `https://${RCR_HOSTS[resort.id]}/wp-content/themes/kallyas-child/reportData/snowReport.json`
  );
  const text = (key: string) => decodeURIComponent(json[key] ?? '');
  const inches = (key: string) => cmToIn(parseFloatOrNull(text(key)));
  return {
    report: official(resort, {
      // "Sun Dec 27 2026 07:27:28 GMT-0600 (…)" is already the resort's own time.
      updatedAt: parseReportTime(text('saveDate')),
      overnightIn: inches('newSnowOvernight'),
      snow24hIn: inches('newSnow24'),
      snow48hIn: inches('newSnow48'),
      baseDepthIn: inches('snowPack'),
      seasonTotalIn: inches('newSnowYTD'),
      // Fernie and Kicking Horse leave the lifts at 0 while they are open.
      liftsOpen: parseIntOrNull(text('liftsOperating')) || null,
      trailsOpen: parseIntOrNull(text('runsOpen')),
      surfaceCondition: text('upperMtnConditions') || null,
      resortComments: comment(text('editor')),
    }),
  };
}

// --- Aspen ------------------------------------------------------------------------------------------------

const ASPEN_MOUNTAINS: Record<string, string> = {
  'aspen-mountain': 'AspenMountain',
  'aspen-snowmass': 'Snowmass',
  'aspen-highlands': 'AspenHighlands',
  buttermilk: 'Buttermilk',
};

async function readAspen(resort: Resort): Promise<OwnReport> {
  type Count = { openCount?: number; totalCount?: number };
  const json = await getJson<{
    lastUpdated?: string;
    today?: string;
    snow24Hours?: Inches;
    snow48Hours?: Inches;
    snowBase?: Inches;
    trails?: Count;
    lifts?: Count;
    acres?: Count;
  }>(`https://www.aspensnowmass.com/AspenSnowmass/SnowReport/Feed?mountain=${ASPEN_MOUNTAINS[resort.id]}`);
  return {
    report: official(resort, {
      updatedAt: parseReportTime(json.lastUpdated ?? ''),
      snow24hIn: parseFloatOrNull(json.snow24Hours?.inches),
      snow48hIn: parseFloatOrNull(json.snow48Hours?.inches),
      baseDepthIn: parseFloatOrNull(json.snowBase?.inches),
      liftsOpen: parseIntOrNull(json.lifts?.openCount),
      liftsTotal: parseIntOrNull(json.lifts?.totalCount),
      trailsOpen: parseIntOrNull(json.trails?.openCount),
      trailsTotal: parseIntOrNull(json.trails?.totalCount),
      acresOpen: parseIntOrNull(json.acres?.openCount),
      acresTotal: parseIntOrNull(json.acres?.totalCount),
      resortComments: comment(json.today),
    }),
  };
}

// --- Report pages without a feed --------------------------------------------------------------------------

interface ReportPage {
  url: string;
  unit?: 'cm';
  /** Everything it captures together has to hold the date and the time of day. */
  time: RegExp;
  /** The past 24 hours: `mid` is the resort's main figure, `summit` a separate one. */
  day: RegExp;
  /** The past 48 hours, for `mid`. */
  twoDays?: RegExp;
}

/**
 * The patterns run on the page's text with " | " between its parts. A page that changes stops matching, and
 * then the resort goes back to the estimate. Only pages that print when they were updated can be used.
 */
const REPORT_PAGES: Record<string, ReportPage> = {
  loveland: {
    url: 'https://skiloveland.com/snow-report/',
    time: /([\d:]+ [AP]M REPORT – [^|]+)/,
    day: /(?<mid>[\d.]+)" \| 24 HOUR/,
    twoDays: /(?<mid>[\d.]+)" \| 48 HOUR/,
  },
  'wolf-creek': {
    url: 'https://wolfcreekski.com/wcs-snow-report/',
    time: /Snow Conditions \| Updated: \| ([^|]+)/,
    day: /in the last\.\.\. \| 24 hours \| (?<mid>[\d.]+)/,
    twoDays: /in the last\.\.\. \| 24 hours \| [^|]+\| " \| 48 hours \| (?<mid>[\d.]+)/,
  },
  monarch: {
    url: 'https://skimonarch.com/conditions/',
    time: /Season total \| Last Updated: ([^|]+)/,
    day: /Snow Report \| [\d.]+" \| (?<mid>[\d.]+)" \| (?:[\d.]+" \| ){4}Overnight \| 24 hours \| 48 hours/,
    twoDays: /Snow Report \| (?:[\d.]+" \| ){2}(?<mid>[\d.]+)" \| (?:[\d.]+" \| ){3}Overnight \| 24 hours \| 48 hours/,
  },
  'sugar-bowl': {
    url: 'https://www.sugarbowl.com/conditions',
    time: /Last Updated: \| (\d[^|]+)/,
    day: /(?<mid>[\d.]+) \| "\/24hr/,
  },
  'sierra-at-tahoe': {
    url: 'https://sierraattahoe.com/weather-snow-report/',
    time: /(\w{3} \d+, \d{4} [\d:]+ [AP]M) \| Snow Reporter/,
    day: /24 Hour \| (?<mid>[\d.]+)"/,
    twoDays: /48 Hour \| (?<mid>[\d.]+)"/,
  },
  'mission-ridge': {
    url: 'https://www.missionridge.com/mountain-report/',
    // The time is the one when the page was opened. Only the report below it has a real date.
    time: /Last updated: ([\d:]+),.*?(\d+\/\d+\/\d+) Conditions Report/,
    day: /24 hr snow \| (?<summit>[\d.]+)" \| (?<mid>[\d.]+)"/,
    twoDays: /48 hr snow \| [\d.]+" \| (?<mid>[\d.]+)"/,
  },
  'mt-baker': {
    url: 'https://www.mtbaker.us/snow-report/',
    time: /(\w+ \d+, \d{4}) \| Last Updated \| ([^|]+)/,
    day: /(?<mid>[\d.]+) \| " \| [\d.]+ \| cm \| 24 HR/,
    twoDays: /(?<mid>[\d.]+) \| " \| [\d.]+ \| cm \| 48 HR/,
  },
  timberline: {
    url: 'https://timberlinelodge.com/conditions/',
    time: /Weather \| Updated ([^|]+)/,
    day: /(?<mid>[\d.]+) \| " \| 24 Hours \|/,
  },
  whitefish: {
    url: 'https://skiwhitefish.com/snowreport/',
    time: /Snow Reporter: [^|]*\| ([^|]+\| [^|]+?) update/,
    day: /Overnight Fresh \| [\d.]+" \| Past 24 Hours \| (?<mid>[\d.]+)"/,
  },
  discovery: {
    url: 'https://www.skidiscovery.com/snow-report/',
    time: /Updated: ([^|]+)/,
    day: /New Snow, 24 hours \| (?<mid>[\d.]+)/,
    twoDays: /New Snow, 48 hours \| (?<mid>[\d.]+)/,
  },
  'lost-trail': {
    url: 'https://losttrail.com/snow-report/',
    time: /Snow Report for ([^|]+)/,
    day: /New Snow, 24 hours \| (?<mid>[\d.]+)/,
    twoDays: /New Snow, 48 hours \| (?<mid>[\d.]+)/,
  },
  'red-lodge': {
    url: 'https://www.redlodgemountain.com/mountain/snow-report/',
    time: /(\d+\/\d+\/\d+) \| (\d+ ?[AP]M):/,
    day: /Mid-Mountain \| [\d.]+" \| (?<mid>[\d.]+)"/,
    twoDays: /Mid-Mountain \| (?:[\d.]+" \| ){2}(?<mid>[\d.]+)"/,
  },
  'silver-mountain': {
    url: 'https://silvermt.com/snow-report/',
    time: /(\d+\/\d+\/\d+ [\d:]+ [AP]M)/,
    day: /24hr: (?<mid>[\d.]+) in/,
  },
  killington: {
    url: 'https://killington.com/mountain-report',
    time: /Updated ([^|]+) \| 24 Hour/,
    day: /24 Hour \| (?<mid>[\d.]+)"/,
    twoDays: /48 Hour \| (?<mid>[\d.]+)"/,
  },
  pico: {
    url: 'https://picomountain.com/mountain-report',
    time: /Updated ([^|]+) \| 24 Hour/,
    day: /24 Hour \| (?<mid>[\d.]+)"/,
    twoDays: /48 Hour \| (?<mid>[\d.]+)"/,
  },
  'jay-peak': {
    url: 'https://digital.jaypeakresort.com/conditions/snow-report/snow-report/',
    time: /Snow Report \| (\w+ \w+ \d+ at [\d:]+ [AP]M)/,
    day: /Last 24 Hours \| (?<mid>[\d.]+)/,
    twoDays: /Last 48 Hours \| (?<mid>[\d.]+)/,
  },
  'bretton-woods': {
    url: 'https://www.brettonwoods.com/snow-trail-report/',
    time: /Updated: ([^|]+) \| Trail & Snow Report/,
    day: /(?<mid>[\d.]+)" \| 24 Hour Snowfall/,
  },
  'banff-sunshine': {
    url: 'https://www.skibanff.com/the-mountain/mountain-report/current-conditions',
    unit: 'cm',
    time: /Updated: ([^|]+)/,
    day: /Upper Mountain Snow Report.*?24hr \| (?<summit>[\d.]+) \| cm.*?Mid Mountain Snow Report.*?24 Hours \| (?<mid>[\d.]+) \| cm/,
  },
  'lake-louise': {
    url: 'https://www.skilouise.com/snow-conditions/',
    unit: 'cm',
    time: /Mid Mountain Snowfall \| ([^|]+)\| ([^|]+)/,
    day: /Upper Mountain Snowfall.*?(?<summit>[\d.]+) \| cm \| [\d.]+ \| in \| Last 24 Hours.*?Mid Mountain Snowfall.*?(?<mid>[\d.]+) \| cm \| [\d.]+ \| in \| Last 24 Hours/,
    twoDays: /Mid Mountain Snowfall.*?(?<mid>[\d.]+) \| cm \| [\d.]+ \| in \| Last 48 Hours/,
  },
  'castle-mountain': {
    url: 'https://www.skicastle.ca/snowreport/',
    unit: 'cm',
    time: /Last updated: ([^|]+)/,
    day: /(?<mid>[\d.]+) cm \| Fresh Snow \(24 hrs\)/,
  },
  panorama: {
    url: 'https://www.panoramaresort.com/panorama-today/daily-snow-report',
    unit: 'cm',
    time: /Last published ([^|]+)/,
    day: /(?<mid>[\d.]+) \| cm \| 24 Hours/,
    twoDays: /(?<mid>[\d.]+) \| cm \| 48 Hours/,
  },
  'sun-peaks': {
    url: 'https://www.sunpeaksresort.com/ski-ride/weather-conditions-cams/weather-snow-report',
    unit: 'cm',
    time: /Snow Conditions \| Updated ([^|]+)/,
    day: /24 Hr \| (?<mid>[\d.]+) \| cm/,
    twoDays: /48 Hr \| (?<mid>[\d.]+) \| cm/,
  },
  whitewater: {
    url: 'https://whitewatermountainresort.com/conditions/',
    unit: 'cm',
    time: /Updated on ([^|]+)/,
    day: /24 Hour \| Snow \| (?<mid>[\d.]+) \| cm/,
  },
  'mt-washington': {
    url: 'https://www.mountwashington.ca/the-mountain/snow-report/',
    unit: 'cm',
    time: /Updated ([^|]+) \| Snow Conditions/,
    day: /(?<mid>[\d.]+) \| 24 Hours \(cm\)/,
    twoDays: /(?<mid>[\d.]+) \| 48 Hours \(cm\)/,
  },
};

/** Every kind of inch mark becomes a plain one. */
const pageText = (html: string) =>
  oneLine(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' | ')
      .replace(/&nbsp;?/g, ' ')
  )
    .replace(/[“”″]/g, '"')
    .replace(/(\| ?)+/g, '| ');

async function readPage(resort: Resort): Promise<OwnReport> {
  const page = REPORT_PAGES[resort.id];
  const text = pageText(await (await get(page.url)).text());
  const amount = (pattern: RegExp | undefined, place: 'mid' | 'summit') => {
    const value = parseFloatOrNull(pattern && text.match(pattern)?.groups?.[place]);
    return page.unit === 'cm' ? cmToIn(value) : value;
  };
  return {
    report: official(resort, {
      updatedAt: parseReportTime(text.match(page.time)?.slice(1).join(' ') ?? ''),
      snow24hIn: amount(page.day, 'mid'),
      snow48hIn: amount(page.twoDays, 'mid'),
      summit24hIn: amount(page.day, 'summit'),
    }),
  };
}

// ----------------------------------------------------------------------------------------------------------

const readers = (ids: object, read: (resort: Resort) => Promise<OwnReport>) => Object.keys(ids).map((id) => [id, read] as const);

const READERS = new Map([
  ['jackson-hole', readJacksonHole] as const,
  ...readers(MTNFEED_IDS, readMtnfeed),
  ...readers(REPORTPAL_SITES, readReportPal),
  ...readers(POWDR_HOSTS, readPowdr),
  ...readers(RCR_HOSTS, readRcr),
  ...readers(ASPEN_MOUNTAINS, readAspen),
  ...readers(REPORT_PAGES, readPage),
]);

export const RESORTS_WITH_OWN_REPORT = [...READERS.keys()];

const TOO_OLD_MS = 14 * 86_400_000;

/** The report on the resort's own website. Null when it is not read, an error when it could not be. */
export async function fetchOwnReport(resort: Resort): Promise<OwnReport | null> {
  const read = READERS.get(resort.id);
  if (!read) return null;
  return cache.getOrSet(`ops:own-report:${resort.id}`, 20 * 60 * 1000, async () => {
    const own = await read(resort);
    const { updatedAt, snow24hIn, trailsOpen } = own.report;
    if (snow24hIn === null && trailsOpen === null) throw new Error(`The report of ${resort.id} is empty`);
    if (!updatedAt) throw new Error(`The report of ${resort.id} has no date`);
    if (Date.now() - Date.parse(`${updatedAt}Z`) > TOO_OLD_MS) throw new Error(`The report of ${resort.id} is from ${updatedAt}`);
    return own;
  });
}
