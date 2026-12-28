/** A color of a line, bar or its axis. Bright colors are hard to see on white, so light mode adds black to them (index.css). */
export const seriesColor = (color: string) => `color-mix(in srgb, ${color}, #000 var(--series-shade))`;

/** Shared by all charts. */
export const CHART_GRID = 'var(--color-slate-800)';
export const CHART_TEXT = 'var(--color-slate-400)';
export const CHART_TOOLTIP = {
  backgroundColor: 'var(--color-slate-900)',
  borderColor: 'var(--color-slate-700)',
  borderRadius: 12,
  fontSize: 12,
};
