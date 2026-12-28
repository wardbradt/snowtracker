import type { Confidence, ElevationBand, Resort, UnitSystem } from '../../shared/types.ts';

export const IN_TO_CM = 2.54;
export const IN_TO_MM = 25.4;
export const FT_TO_M = 0.3048;
export const MPH_TO_KMH = 1.60934;
export const MI_TO_KM = 1.60934;

export function windDirectionLabel(deg: number | null): string {
  if (deg === null) return '—';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

export function weatherCodeLabel(code: number | null): {
  label: string;
  emoji: string;
} {
  if (code === null) return { label: 'Not available', emoji: '—' };
  if (code === 0) return { label: 'Clear', emoji: '☀️' };
  if (code <= 2) return { label: 'Partly Cloudy', emoji: '⛅' };
  if (code === 3) return { label: 'Overcast', emoji: '☁️' };
  if (code === 45 || code === 48) return { label: 'Fog / Rime', emoji: '🌫️' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle / Freezing', emoji: '🌧️' };
  if (code >= 61 && code <= 67) return { label: 'Rain / Mix', emoji: '🌧️' };
  if (code >= 71 && code <= 77) return { label: 'Snow', emoji: '❄️' };
  if (code >= 80 && code <= 82) return { label: 'Showers', emoji: '🌦️' };
  if (code >= 85 && code <= 86) return { label: 'Heavy Snow Showers', emoji: '🌨️' };
  if (code >= 95) return { label: 'Thunderstorm', emoji: '⛈️' };
  return { label: 'Mixed', emoji: '🌤️' };
}

export function convertSnow(inches: number, units: UnitSystem = 'imperial'): number {
  return units === 'metric' ? Math.round(inches * IN_TO_CM * 10) / 10 : Math.round(inches * 10) / 10;
}

/** The inverse of `convertSnow`, for amounts typed by the user. */
export function snowToInches(value: number, units: UnitSystem = 'imperial'): number {
  return units === 'metric' ? value / IN_TO_CM : value;
}

export function convertSnowInt(inches: number, units: UnitSystem = 'imperial'): number {
  return units === 'metric' ? Math.round(inches * IN_TO_CM) : Math.round(inches);
}

export function formatInches(
  val: number | null | undefined,
  showDashOnZero = false,
  units: UnitSystem = 'imperial'
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  if (units === 'metric') {
    const cm = val * IN_TO_CM;
    if (showDashOnZero && cm < 0.25) return '0 cm';
    if (cm >= 1) return `${Math.round(cm)} cm`;
    if (cm >= 0.25) return `${cm.toFixed(1)} cm`;
    return '0 cm';
  }
  if (showDashOnZero && val < 0.1) return '0"';
  if (val >= 10) return `${Math.round(val)}"`;
  if (val >= 0.1) return `${val.toFixed(1)}"`;
  return '0"';
}

export function formatSnow(
  val: number | null | undefined,
  units: UnitSystem = 'imperial',
  compact = false
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  if (units === 'metric') {
    const cm = val * IN_TO_CM;
    const suffix = compact ? 'cm' : ' cm';
    if (cm >= 1) return `${Math.round(cm)}${suffix}`;
    if (cm >= 0.25) return `${cm.toFixed(1)}${suffix}`;
    return `0${suffix}`;
  }
  if (val >= 10) return `${Math.round(val)}"`;
  if (val >= 0.1) return `${val.toFixed(1)}"`;
  return '0"';
}

const ZERO_SNOW = /^0("|cm)$/;

/** A change in snow depth. Unlike an amount of snow, it can be below zero. */
export function formatDepthChange(val: number | null | undefined, units: UnitSystem = 'imperial'): string {
  const size = formatSnow(val === null || val === undefined ? val : Math.abs(val), units, true);
  return !val || ZERO_SNOW.test(size) || size === '—' ? size : `${val > 0 ? '+' : '−'}${size}`;
}

export function formatSnowInt(val: number | null | undefined, units: UnitSystem = 'imperial'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  if (units === 'metric') return `${Math.round(val * IN_TO_CM)}cm`;
  return `${Math.round(val)}"`;
}

export function formatRain(inches: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') {
    const mm = inches * IN_TO_MM;
    if (mm > 0 && mm < 0.95) return mm < 0.1 ? '<0.1mm' : `${mm.toFixed(1)}mm`;
    return `${Math.round(mm)}mm`;
  }
  return inches > 0 && inches < 0.005 ? '<0.01"' : `${inches.toFixed(2)}"`;
}

/** Snow of one hour. Light snow adds up over a day, so it is not shown as zero. */
export function formatHourSnow(inches: number, units: UnitSystem = 'imperial'): string {
  const text = formatSnow(inches, units, true);
  return inches > 0 && ZERO_SNOW.test(text) ? (units === 'metric' ? '<0.3cm' : '<0.1"') : text;
}

export function convertElevation(ft: number, units: UnitSystem = 'imperial'): number {
  return units === 'metric' ? Math.round(ft * FT_TO_M) : Math.round(ft);
}

export function formatElevation(ft: number | null, units: UnitSystem = 'imperial'): string {
  if (ft === null) return '—';
  if (units === 'metric') return `${Math.round(ft * FT_TO_M).toLocaleString()} m`;
  return `${Math.round(ft).toLocaleString()} ft`;
}

/**
 * What to call an elevation band. A map pin has no base or summit, only heights below and above it.
 */
export function bandLabel(
  resort: Pick<Resort, 'isCustom' | 'baseElevationFt' | 'midElevationFt' | 'summitElevationFt'>,
  band: ElevationBand,
  units: UnitSystem = 'imperial'
): string {
  if (!resort.isCustom) return { base: 'Base', mid: 'Mid-Mtn', summit: 'Summit' }[band];
  if (band === 'mid') return 'Pin';
  return band === 'base'
    ? `${formatElevation(resort.midElevationFt - resort.baseElevationFt, units)} lower`
    : `${formatElevation(resort.summitElevationFt - resort.midElevationFt, units)} higher`;
}

export function formatElevationShort(ft: number | null, units: UnitSystem = 'imperial'): string {
  if (ft === null) return '—';
  if (units === 'metric') return `${Math.round(ft * FT_TO_M).toLocaleString()}m`;
  return `${(ft / 1000).toFixed(1)}k`;
}

export function convertTemp(tempF: number, units: UnitSystem = 'imperial'): number {
  return units === 'metric' ? Math.round(((tempF - 32) * 5) / 9) : Math.round(tempF);
}

export function formatTemp(tempF: number | null, units: UnitSystem = 'imperial'): string {
  if (tempF === null) return '—';
  return units === 'metric' ? `${convertTemp(tempF, 'metric')}°C` : `${Math.round(tempF)}°F`;
}

export function convertWind(mph: number, units: UnitSystem = 'imperial'): number {
  return units === 'metric' ? Math.round(mph * MPH_TO_KMH) : Math.round(mph);
}

export function formatWind(mph: number | null, units: UnitSystem = 'imperial'): string {
  if (mph === null) return '—';
  return units === 'metric' ? `${convertWind(mph, 'metric')} km/h` : `${Math.round(mph)} mph`;
}

export function formatWindShort(mph: number | null, units: UnitSystem = 'imperial'): string {
  if (mph === null) return '—';
  return units === 'metric' ? `${convertWind(mph, 'metric')}k` : `${Math.round(mph)}m`;
}

export function formatDistance(miles: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') return `${(miles * MI_TO_KM).toFixed(1)} km`;
  return `${miles} mi`;
}

export function snowUnitSuffix(units: UnitSystem): string {
  return units === 'metric' ? 'cm' : '"';
}

export function windUnitSuffix(units: UnitSystem): string {
  return units === 'metric' ? ' km/h' : ' mph';
}

/** "12/24" from a date or from a local time such as "2026-12-24T00:00". */
export function formatShortDate(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${m}/${d}`;
}

/** Clock time in the viewer's zone, with the day when it is not today. */
export function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

export function describeAge(minutes: number): string {
  if (minutes < 90) return `${Math.max(1, Math.round(minutes))} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
}

export function formatHourLabel(isoTime: string): string {
  const hour = Number(isoTime.slice(11, 13));
  if (hour === 0) return '12a';
  if (hour === 12) return '12p';
  return hour > 12 ? `${hour - 12}p` : `${hour}a`;
}

/**
 * Labels every `step` rows on a chart's time axis. A narrow chart shows every second or third of them, so that none overlap.
 * A label at the very end never fits, and would halve the others too.
 */
export const axisLabels = (labels: string[], step: number) => ({
  ticks: labels.filter((_, i) => i % step === 0 && i < labels.length - step / 2),
  interval: 'equidistantPreserveStart' as const,
});

export function snowHeatColor(inches: number | null): string {
  if (inches === null) return '#475569';
  if (inches >= 24) return '#c084fc'; // purple epic dump
  if (inches >= 12) return '#38bdf8'; // bright sky powder
  if (inches >= 6) return '#0ea5e9'; // solid storm
  if (inches >= 2) return '#0284c7'; // refresher
  if (inches >= 0.5) return '#334155'; // dusting
  return '#1e293b';
}

/** For bars on a card. The darkest two colors of the pins would stand out most on white, for the least snow. */
export function snowBarColor(inches: number | null): string {
  if (inches === null || inches >= 2) return snowHeatColor(inches);
  return inches >= 0.5 ? 'var(--color-slate-700)' : 'var(--color-slate-800)';
}

export function snowTextClass(inches: number | null): string {
  if (inches === null) return 'text-slate-500';
  if (inches >= 20) return 'text-fuchsia-300';
  if (inches >= 10) return 'text-cyan-300';
  if (inches >= 4) return 'text-sky-300';
  if (inches >= 1) return 'text-slate-200';
  return 'text-slate-500';
}

/** The spread between the lowest and highest model. */
/** Snowpack as a share of the 30-year median. */
export function pctNormalClass(pct: number): string {
  return pct >= 100 ? 'text-emerald-400' : pct >= 75 ? 'text-amber-300' : 'text-rose-400';
}

export function formatSnowRange(min: number | null, max: number | null, units: UnitSystem = 'imperial'): string {
  if (min === null || max === null) return 'No model range';
  return `${formatSnow(min, units, true)}–${formatSnow(max, units, true)}`;
}

/** Sorts missing values last, whatever the direction. */
export function byMostSnow(a: number | null, b: number | null): number {
  return (b ?? -1) - (a ?? -1);
}

export function confidenceBadgeClass(c: Confidence): string {
  if (c === 'High') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  if (c === 'Medium') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
}

/** Converts the amounts in a sentence written by our server, which always writes inches, °F, mph and feet. */
export function textInUnits(text: string, units: UnitSystem): string {
  // Quotes from NWS forecasters stay as they were written.
  if (units !== 'metric' || text.startsWith('NWS ')) return text;
  return text
    .replace(/(\d+(?:\.\d+)?)" of rain/g, (_, digits: string) => `${Math.round(Number(digits) * IN_TO_MM)} mm of rain`)
    .replace(/(-?\d+)°–(-?\d+)°F/g, (_, a, b) => `${convertTemp(Number(a), units)}°–${formatTemp(Number(b), units)}`)
    .replace(/(-?\d[\d,]*(?:\.\d+)?)("|°F| mph| ft\b| mi\b)/g, (_, digits: string, unit: string) => {
      const n = Number(digits.replaceAll(',', ''));
      if (unit === '"') return formatSnow(n, units);
      if (unit === '°F') return formatTemp(n, units);
      if (unit === ' mi') return `${(n * 1.609344).toFixed(1)} km`;
      return unit === ' mph' ? formatWind(n, units) : formatElevation(n, units);
    });
}

/** Names the days with an inch or more in the forecast that only few runs of the ensemble expect. */
export function noteOnDoubt(
  daily: { date: string; dayName: string; snowIn: number; rainIn: number; tempHighF: number }[],
  ensemble: { date: string; chanceSnowPct: number; memberCount: number }[],
  today: string
): string | null {
  const byDate = new Map(ensemble.map((d) => [d.date, d]));
  const days = daily.flatMap((day) => {
    const odds = byDate.get(day.date);
    return day.date > today && day.snowIn >= 1 && odds && odds.chanceSnowPct < 35 ? [{ ...day, ...odds }] : [];
  });
  if (days.length === 0) return null;
  const runs = (d: (typeof days)[0]) => `${Math.round((d.chanceSnowPct / 100) * d.memberCount)} of ${d.memberCount}`;
  const list = days.map((d) => `${d.dayName} ${formatShortDate(d.date)} (${runs(d)})`).join(', ');
  const mayRain = days.some((d) => d.rainIn >= 0.05 || d.tempHighF > 34);
  return `Few ensemble runs expect snow here on ${list}, so these amounts are uncertain.${mayRain ? ' It may rain instead.' : ''}`;
}
