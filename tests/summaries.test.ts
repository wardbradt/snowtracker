import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DailyForecastPoint } from '../shared/types.ts';
import { hours, resort } from './helpers.ts';
import { buildApexSynthesis } from '../server/services/forecasters.ts';
import { computeAspectGuidance, computeFirstChairBrief } from '../server/services/mountainOps.ts';
import { computePowderQuality } from '../server/services/snowEngine.ts';

const snowbird = resort('snowbird');
const quality = computePowderQuality({ snowIn: 0, rainIn: 0, avgSlr: 12, maxWindMph: 5, avgTempF: 25 });
const synthesis = (snowLevelAvgFt: number) =>
  buildApexSynthesis({
    resort: snowbird,
    totals: {
      next24hIn: 0, next48hIn: 0, next72hIn: 0, next5dIn: 0, next10dIn: 1, next15dIn: 2, next5dMinIn: 0, next5dMaxIn: 0,
    },
    firstChair: null, powderQuality: quality, confidence: 'High', windHolds: [], snotel: null, nwsDiscussion: null,
    daily: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((dayName, i) => ({
      date: `2026-01-1${i}`, dayName, snowIn: 0, rainIn: 0, snowLevelAvgFt: i === 2 ? snowLevelAvgFt : 3000,
    })) as DailyForecastPoint[],
  });

test('a dry week is not called sunny, and warm days are not called cold', () => {
  const warm = synthesis(13_000);
  assert.doesNotMatch(warm.headline, /sunny/i);
  assert.match(warm.bullets.join(' '), /Snow levels rise to about 13,000 ft on Wed, above mid-mountain/);
  assert.match(synthesis(4000).bullets.join(' '), /Snow levels stay below mid-mountain/);
});

test('surface notes do not sound like a stability rating', () => {
  const calm = computeAspectGuidance({ resort: snowbird, hourly: hours(48), nowIndex: 0 });
  assert.match(calm!.surfaceNote, /says nothing about avalanche danger/);
  const storm = computeAspectGuidance({ resort: snowbird, hourly: hours(48, { snowIn: 0.5 }), nowIndex: 0 });
  assert.match(storm!.surfaceNote, /avalanches are more likely/);
});

test('snow overnight is not called dry', () => {
  const brief = (snowIn: number) =>
    computeFirstChairBrief({ hourly: hours(48, { snowIn }), nowIndex: 12, resort: snowbird, snotel: null })!.summary;
  assert.match(brief(0.1), /^1\.6" of snow overnight/);
  assert.match(brief(0), /^Dry overnight,/);
});
