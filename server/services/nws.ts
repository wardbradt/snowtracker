import type { DailySnowReport, NwsAlert } from '../../shared/types.ts';
import { DAILY_SNOW_OFFICES } from '../../shared/resorts.ts';
import { cache } from './cache.ts';
import { persistentCache, type Snapshot } from './persistentCache.ts';

const NWS_HEADERS = {
  'User-Agent': 'SnowTracker/1.0 (open-source snow forecast prototype)',
  Accept: 'application/geo+json, application/ld+json, application/json',
};

interface NwsAlertsResponse {
  features?: {
    id: string;
    properties: {
      event: string;
      severity: string;
      urgency: string;
      headline?: string;
      description?: string;
      onset?: string;
      expires?: string;
      senderName?: string;
      areaDesc?: string;
    };
  }[];
}

export async function fetchNwsAlertsForPoint(
  lat: number,
  lon: number
): Promise<NwsAlert[]> {
  const key = `nws:alerts:${lat.toFixed(2)},${lon.toFixed(2)}`;
  return cache.getOrSet(key, 10 * 60 * 1000, async () => {
    try {
      const url = `https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`;
      const res = await fetch(url, {
        headers: NWS_HEADERS,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as NwsAlertsResponse;
      return (data.features ?? []).map((f) => ({
        id: f.id,
        event: f.properties.event,
        severity: f.properties.severity,
        urgency: f.properties.urgency,
        headline: f.properties.headline ?? f.properties.event,
        description: f.properties.description ?? '',
        onset: f.properties.onset,
        expires: f.properties.expires,
        senderName: f.properties.senderName,
      }));
    } catch {
      return [];
    }
  });
}

/**
 * Fetch active winter-related NWS alerts across major US ski states
 * for fast leaderboard badges.
 */
export async function fetchWinterAlertsByState(): Promise<Map<string, NwsAlert[]>> {
  return cache.getOrSet('nws:winter-alerts-states', 15 * 60 * 1000, async () => {
    const map = new Map<string, NwsAlert[]>();
    const states = ['UT', 'CO', 'CA', 'NV', 'WY', 'MT', 'ID', 'WA', 'OR', 'NM', 'VT', 'NH', 'ME', 'NY', 'AK'];
    try {
      const url = `https://api.weather.gov/alerts/active?area=${states.join(',')}&status=actual&message_type=alert`;
      const res = await fetch(url, {
        headers: NWS_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return map;
      const data = (await res.json()) as NwsAlertsResponse;
      const winterKeywords = /winter|snow|blizzard|avalanche|wind|freeze|ice|storm|gale/i;

      for (const f of data.features ?? []) {
        const ev = f.properties.event ?? '';
        if (!winterKeywords.test(ev)) continue;

        const alert: NwsAlert = {
          id: f.id,
          event: ev,
          severity: f.properties.severity,
          urgency: f.properties.urgency,
          headline: f.properties.headline ?? ev,
          description: f.properties.description ?? '',
          onset: f.properties.onset,
          expires: f.properties.expires,
          senderName: f.properties.senderName,
        };

        // Map to state from senderName or areaDesc heuristic
        const sender = `${f.properties.senderName ?? ''} ${f.properties.areaDesc ?? ''}`;
        for (const st of states) {
          if (new RegExp(`\\b${st}\\b`).test(sender)) {
            const list = map.get(st) ?? [];
            if (!list.some((a) => a.event === alert.event)) {
              list.push(alert);
              map.set(st, list);
            }
          }
        }
      }
    } catch {
      // Non-fatal
    }
    return map;
  });
}

function cleanAfdParagraphs(text: string): string {
  // Unwrap hard 70-char NWS line wraps while preserving paragraph breaks and bullet lists
  return text
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n\n')
    .map((block) => {
      const trimmed = block.trim();
      return trimmed
        .replace(/\n(?!\s*[-*•])/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .replace(/^\s*[-*•]\s*/, '• ');
    })
    .filter(Boolean)
    .join('\n\n');
}

function parseAfdText(rawText: string): {
  headline: string;
  keyTakeaways: string[];
  sections: { title: string; body: string }[];
} {
  const sections: { title: string; body: string }[] = [];
  const sectionRegex =
    /^\.([A-Z0-9 /()-]{3,50})\.\.\.([\s\S]*?)(?=^\.[A-Z0-9 /()-]{3,50}\.\.\.|^&&|^\$\$|\Z)/gm;

  let match: RegExpExecArray | null;
  while ((match = sectionRegex.exec(rawText)) !== null) {
    const title = match[1].trim();
    const body = cleanAfdParagraphs(match[2].trim());
    // Skip aviation / marine / fire unless nothing else
    if (/AVIATION|MARINE|BEACH|HYDROLOGY|FIRE|CLIMATE/i.test(title)) continue;
    if (body.length < 30) continue;
    sections.push({ title, body });
  }

  // Extract mountain / snow-relevant sentences as "Key Takeaways"
  const prioritySource = sections
    .filter((s) => /KEY MESSAGES|SYNOPSIS|SHORT TERM|DISCUSSION|LONG TERM|UPDATE/i.test(s.title))
    .map((s) => s.body)
    .join(' ');

  const sentences = prioritySource
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 35 && s.length <= 260);

  const snowScorer = (s: string): number => {
    let score = 0;
    if (/snow|powder|accumulation|inches|feet|blizzard|squall/i.test(s)) score += 4;
    if (/mountain|elevation|pass|ridge|summit|wasatch|sierra|cascade|teton|rockies|green mountain|white mountain|adirondack|catskill/i.test(s)) score += 3;
    if (/snow level|freezing level|feet|ft|slr|ratio|wind|gust/i.test(s)) score += 2;
    if (/tonight|tomorrow|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday|storm|front|trough/i.test(s)) score += 1;
    if (/uncertainty|models|ecmwf|gfs|ensemble|cluster/i.test(s)) score += 1;
    return score;
  };

  const ranked = [...sentences]
    .map((s) => ({ s, score: snowScorer(s) }))
    .sort((a, b) => b.score - a.score);

  const keyTakeaways: string[] = [];
  for (const item of ranked) {
    if (keyTakeaways.length >= 4) break;
    if (!keyTakeaways.some((k) => k.slice(0, 40) === item.s.slice(0, 40))) {
      keyTakeaways.push(item.s);
    }
  }

  const headline =
    keyTakeaways[0] ??
    sections[0]?.body.split(/(?<=[.!?])\s+/)[0] ??
    'Latest regional mountain forecast discussion from the National Weather Service.';

  return {
    headline,
    keyTakeaways,
    sections: sections.slice(0, 5),
  };
}

export async function fetchDailySnowReports(force = false): Promise<Snapshot<DailySnowReport[]>> {
  const loader = async (previous: DailySnowReport[] | null): Promise<DailySnowReport[]> => {
    const results = await Promise.all(
      DAILY_SNOW_OFFICES.map(async (cfg): Promise<DailySnowReport | null> => {
        try {
          const listRes = await fetch(
            `https://api.weather.gov/products/types/AFD/locations/${cfg.officeId}`,
            { headers: NWS_HEADERS, signal: AbortSignal.timeout(10000) }
          );
          if (!listRes.ok) return null;
          const listJson = (await listRes.json()) as {
            '@graph'?: { id: string; issuingOffice: string; issuanceTime: string }[];
          };
          const latest = listJson['@graph']?.[0];
          if (!latest) return null;

          const prodRes = await fetch(
            `https://api.weather.gov/products/${latest.id}`,
            { headers: NWS_HEADERS, signal: AbortSignal.timeout(10000) }
          );
          if (!prodRes.ok) return null;
          const prodJson = (await prodRes.json()) as {
            productText?: string;
            issuingOffice?: string;
            issuanceTime?: string;
          };

          const rawText = prodJson.productText ?? '';
          const parsed = parseAfdText(rawText);

          return {
            officeId: cfg.officeId,
            regionName: cfg.regionName,
            subRegions: cfg.subRegions,
            issuingOffice: prodJson.issuingOffice ?? `K${cfg.officeId}`,
            issuedAt: prodJson.issuanceTime ?? latest.issuanceTime,
            headline: parsed.headline,
            keyTakeaways: parsed.keyTakeaways,
            sections: parsed.sections,
            rawText,
            resortIds: cfg.resortIds,
          };
        } catch {
          return null;
        }
      })
    );

    if (results.every((r) => r === null)) throw new Error('No NWS forecast discussion could be loaded');
    // Each discussion shows its own issue time, so the last one stands in when an office fails.
    return DAILY_SNOW_OFFICES.map(
      (cfg, i) => results[i] ?? previous?.find((r) => r.officeId === cfg.officeId) ?? null
    ).filter((r): r is DailySnowReport => r !== null);
  };

  if (force) {
    return persistentCache.forceRefresh('daily-snow-v2.json', loader);
  }
  const hour = 60 * 60 * 1000;
  return persistentCache.getOrRefresh(
    'daily-snow-v2.json',
    { freshMs: hour / 2, maxStaleMs: 12 * hour, maxFallbackMs: 48 * hour },
    loader
  );
}
