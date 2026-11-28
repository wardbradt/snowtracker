export function windDirectionLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

export function weatherCodeLabel(code: number): {
  label: string;
  emoji: string;
} {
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

export function formatInches(val: number | null | undefined, showDashOnZero = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  if (showDashOnZero && val < 0.1) return '0"';
  if (val >= 10) return `${Math.round(val)}"`;
  if (val >= 0.1) return `${val.toFixed(1)}"`;
  return '0"';
}

export function formatShortDate(isoDate: string): string {
  const [, m, d] = isoDate.split('-').map(Number);
  return `${m}/${d}`;
}

export function formatHourLabel(isoTime: string): string {
  const hour = Number(isoTime.slice(11, 13));
  if (hour === 0) return '12a';
  if (hour === 12) return '12p';
  return hour > 12 ? `${hour - 12}p` : `${hour}a`;
}

export function snowHeatColor(inches: number): string {
  if (inches >= 24) return '#c084fc'; // purple epic dump
  if (inches >= 12) return '#38bdf8'; // bright sky powder
  if (inches >= 6) return '#0ea5e9'; // solid storm
  if (inches >= 2) return '#0284c7'; // refresher
  if (inches >= 0.5) return '#334155'; // dusting
  return '#1e293b';
}

export function snowTextClass(inches: number): string {
  if (inches >= 20) return 'text-fuchsia-300';
  if (inches >= 10) return 'text-cyan-300';
  if (inches >= 4) return 'text-sky-300';
  if (inches >= 1) return 'text-slate-200';
  return 'text-slate-500';
}

export function confidenceBadgeClass(c: 'High' | 'Medium' | 'Low'): string {
  if (c === 'High') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  if (c === 'Medium') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
}
