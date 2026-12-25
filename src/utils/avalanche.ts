import type { AvalancheFeedStatus } from '../../shared/types.ts';
import { formatClock } from './weather.ts';

const DANGER_LABELS: Record<number, string> = {
  1: 'Low (1)',
  2: 'Moderate (2)',
  3: 'Considerable (3)',
  4: 'High (4)',
  5: 'Extreme (5)',
};

const WARNING_LABELS: Record<string, string> = {
  warning: 'Avalanche Warning in effect',
  watch: 'Avalanche Watch in effect',
  special: 'Special Avalanche Bulletin in effect',
};

export function warningLabel(product: string): string {
  return WARNING_LABELS[product.toLowerCase()] ?? 'Avalanche alert in effect';
}

/** Dark or white text, whichever stands out more on a #rrggbb background. */
export function readableOn(background: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(background.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // #0f172a has a luminance of 0.0085. An unreadable color gives NaN, and white text.
  return (luminance + 0.05) / 0.0585 > 1.05 / (luminance + 0.05) ? '#0f172a' : '#ffffff';
}

/** What to show for a bulletin right now. Once it expires, its rating no longer counts. */
export function currentRating(
  bulletin: { danger: string; dangerLevel: number; color: string },
  expiresAt: string | null,
  now = Date.now()
): { level: number; label: string; color: string; textColor: string; expired: boolean } {
  if (expiresAt && Date.parse(expiresAt) < now) {
    return { level: -1, label: 'Expired', color: '#475569', textColor: '#ffffff', expired: true };
  }
  return {
    level: bulletin.dangerLevel,
    label: DANGER_LABELS[bulletin.dangerLevel] ?? bulletin.danger,
    color: bulletin.color || '#475569',
    textColor: readableOn(bulletin.color || '#475569'),
    expired: false,
  };
}

export function describeFeedProblem(feed: AvalancheFeedStatus): string | null {
  if (feed.state === 'failed') return `No ratings could be loaded from ${feed.name}. Its zones are missing here.`;
  if (feed.state === 'stale') {
    return `${feed.name} could not be updated. Its zones are from ${feed.updatedAt ? formatClock(feed.updatedAt) : 'an earlier update'}.`;
  }
  return null;
}
