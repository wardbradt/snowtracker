import type { DailySnowReport } from '../../shared/types.ts';
import { DAILY_SNOW_OFFICES } from '../../shared/resorts.ts';
import { persistentCache, type Snapshot } from './persistentCache.ts';

export const NWS_HEADERS = {
  'User-Agent': 'SnowTracker/1.0 (open-source snow forecast prototype)',
  Accept: 'application/geo+json, application/ld+json, application/json',
};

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

// Offices write headings like ".DISCUSSION /Through Thursday/..." and wrap long ones onto a second line.
const AFD_HEADING = String.raw`[A-Z][^.\n]{2,80}(?:\n[^.\n]{1,60})?`;

export function parseAfdText(rawText: string): {
  headline: string;
  keyTakeaways: string[];
  sections: { title: string; body: string }[];
} {
  const sections: { title: string; body: string }[] = [];
  const sectionRegex = new RegExp(
    String.raw`^\.(${AFD_HEADING})\.\.\.([\s\S]*?)(?=^\.${AFD_HEADING}\.\.\.|^&&|^\$\$|$(?![\s\S]))`,
    'gm'
  );

  let match: RegExpExecArray | null;
  while ((match = sectionRegex.exec(rawText)) !== null) {
    const title = match[1].replace(/\s+/g, ' ').trim();
    const body = cleanAfdParagraphs(match[2].trim());
    // Not readable as text, or not about snow at the resorts. Anchorage also covers Southwest Alaska, far from Alyeska.
    if (/AVIATION|MARINE|BEACH|HYDROLOGY|FIRE|CLIMATE|POINT TEMPS|SOUTHWEST ALASKA/i.test(title)) continue;
    if (body.length < 30) continue;
    sections.push({ title, body });
  }

  // Extract mountain / snow-relevant sentences as "Key Takeaways"
  const prioritySource = sections
    .filter((s) => /KEY MESSAGES|SYNOPSIS|SHORT TERM|DISCUSSION|LONG TERM|UPDATE/i.test(s.title))
    .map((s) => s.body)
    .join(' ');

  const sentences = prioritySource
    // A blank line ends a sentence too, or a heading above it would be quoted with it.
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 35 && s.length <= 260 && !/^Issued at /.test(s));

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
          if (!rawText.trim()) return null;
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
    // The last discussion stands in when an office fails, for a day at most. Resort pages quote it without its date.
    const lastFrom = (officeId: string) =>
      previous?.find((r) => r.officeId === officeId && Date.now() - Date.parse(r.issuedAt) < 24 * 60 * 60 * 1000);
    return DAILY_SNOW_OFFICES.map(
      (cfg, i) => results[i] ?? lastFrom(cfg.officeId) ?? null
    ).filter((r): r is DailySnowReport => r !== null);
  };

  if (force) {
    return persistentCache.forceRefresh('daily-snow-v4.json', loader);
  }
  const hour = 60 * 60 * 1000;
  return persistentCache.getOrRefresh(
    'daily-snow-v4.json',
    { freshMs: hour / 2, maxStaleMs: 12 * hour, maxFallbackMs: 48 * hour },
    loader
  );
}
