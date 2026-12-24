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
    textColor: bulletin.dangerLevel === 2 ? '#0f172a' : '#ffffff',
    expired: false,
  };
}

export function describeFeedProblem(feed: AvalancheFeedStatus): string | null {
  if (feed.state === 'failed') return `${feed.name} could not be loaded. Its zones are missing here.`;
  if (feed.state === 'stale') {
    return `${feed.name} could not be updated. Its zones are from ${feed.updatedAt ? formatClock(feed.updatedAt) : 'an earlier update'}.`;
  }
  return null;
}
