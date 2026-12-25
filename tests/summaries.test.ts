import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DailyForecastPoint } from '../shared/types.ts';
import { hours, resort } from './helpers.ts';
import { buildApexSynthesis } from '../server/services/forecasters.ts';
import type { HourlyForecastPoint } from '../shared/types.ts';
import { computeAspectGuidance, computeFirstChairBrief } from '../server/services/mountainOps.ts';
import { buildApexForecast, computePowderQuality } from '../server/services/snowEngine.ts';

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

const week = (patch: (i: number) => Partial<DailyForecastPoint>, next5dIn = 0, powderQuality = quality) =>
  buildApexSynthesis({
    resort: snowbird,
    totals: {
      next24hIn: 0, next48hIn: 0, next72hIn: 0, next5dIn, next10dIn: 60, next15dIn: 60, next5dMinIn: 5, next5dMaxIn: 20,
    },
    firstChair: null, powderQuality, confidence: 'Low', windHolds: [], snotel: null, nwsDiscussion: null,
    daily: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((dayName, i) => ({
      date: `2026-01-1${i}`, dayName, snowIn: 0, rainIn: 0, avgSlr: 12, snowLevelAvgFt: 3000, powderQuality: quality, ...patch(i),
    })) as DailyForecastPoint[],
  });

test('the five-day headline names a day within those five days', () => {
  const { headline, bullets } = week((i) => ({ snowIn: [1, 9, 4, 1, 1, 0, 37][i] }), 16);
  assert.match(headline, /16" expected over 5 days \(peak on Tue\)/);
  assert.match(bullets[0], /^Snowiest of the next 7 days: Sun/);
});

test('rain on the whole mountain is not described as a wet mix lower down', () => {
  const rain = (snowLevelAvgFt: number) =>
    week((i) => (i === 3 ? { rainIn: 0.9, snowLevelAvgFt } : { rainIn: i === 0 ? 0.1 : 0 })).bullets.join(' ');
  assert.match(rain(12_500), /Rain is likely up to the summit on Thu, with the snow level near 12,500 ft/);
  assert.match(rain(9_536), /Rain or wet snow is likely below about 9,500 ft on Thu/);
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

test('the morning briefing names its date, because a saved page can be read a day later', () => {
  const label = (nowIndex: number) =>
    computeFirstChairBrief({ hourly: hours(48), nowIndex, resort: snowbird, snotel: null })!.targetLabel;
  assert.equal(label(20), 'Tomorrow (Sun 1/11) · 9:00 AM');
  assert.equal(label(25), 'Today (Sun 1/11) · 9:00 AM');
});

test('rain now is not shown as snow because colder snow follows', () => {
  // Rain to above the summit for 10 hours, then a cold front.
  const hourly = hours(48, { snowIn: 0.2, precipIn: 0.02, tempF: 20 }).map((h, i) =>
    i < 10 ? { ...h, snowIn: 0, rainIn: 0.2, tempF: 45, snowLevelFt: 13_000 } : h
  );
  const guide = computeAspectGuidance({ resort: snowbird, hourly, nowIndex: 0 })!;
  assert.equal(guide.snowLineStatus, 'Too Warm to Snow');
  assert.match(guide.surfaceNote, /^2\.0" of rain is forecast .* then 5\.2" of new snow on a refrozen crust once it cools to 20°F\.$/);
  assert.equal(computeAspectGuidance({ resort: snowbird, hourly, nowIndex: 12 })!.snowLineStatus, 'All Mountain Snow');
});

test('the morning briefing tells of rain in the night', () => {
  const brief = (rainIn: number, snowIn: number) =>
    computeFirstChairBrief({
      hourly: hours(48).map((h, i) => (i >= 18 && i < 30 ? { ...h, rainIn, snowIn } : h)), nowIndex: 12, resort: snowbird, snotel: null,
    })!;
  const wet = brief(0.2, 0.1);
  assert.equal(wet.verdict, 'Warm / Watch Snow Line');
  assert.match(wet.summary, /^1\.2" of snow overnight.* 2\.4" of rain falls overnight too, so expect a refrozen crust\.$/);
  assert.match(brief(0.005, 0).summary, /^Light rain overnight,/);
  const deep = brief(0.01, 0.8);
  assert.match(deep.verdict, /Powder/);
  assert.match(deep.summary, /0\.1" of rain falls overnight too/);
});

test('snow levels of a day are those during its rain and snow, and the parts of a day add up', () => {
  const time = Array.from({ length: 48 }, (_, i) => `2027-01-${20 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);
  // Warm rain until 6 AM, then dry and cold. On the second day snow from 6 PM on.
  const rains = (i: number) => i <= 6;
  const snows = (i: number) => i > 24 + 18;
  const { dailyPoints } = buildApexForecast({
    hourly: {
      time,
      temperature_2m_gfs_seamless: time.map((_, i) => (rains(i) ? 45 : 15)),
      relative_humidity_2m_gfs_seamless: time.map(() => 95),
      wind_speed_10m_gfs_seamless: time.map(() => 5),
      precipitation_gfs_seamless: time.map((_, i) => (rains(i) || snows(i) ? 0.1 : 0)),
    },
    queriedElevationFt: 4000,
  });
  const [wet, snowy] = dailyPoints;
  assert.ok(wet.rainLevelFt! > 7000 && wet.snowLevelAvgFt === wet.rainLevelFt, `${wet.rainLevelFt} ${wet.snowLevelAvgFt}`);
  assert.equal(snowy.rainLevelFt, null);
  assert.ok(snowy.eveningSnowIn > 3 && snowy.earlySnowIn + snowy.amSnowIn + snowy.pmSnowIn === 0);
  assert.equal(snowy.eveningSnowIn, snowy.snowIn);
});

test('a cold front is not called a freeze-thaw cycle', () => {
  const note = (tempAt: (i: number) => number) =>
    computeAspectGuidance({ resort: snowbird, hourly: hours(48).map((h, i) => ({ ...h, tempF: tempAt(i) })), nowIndex: 0 })!.surfaceNote;
  assert.match(note((i) => Math.max(20, 40 - i)), /^Cooling from 40°F to 20°F/);
  assert.match(note((i) => 30 + 10 * Math.cos((i / 24) * 2 * Math.PI)), /^Diurnal freeze-thaw cycle/);
});

test('surfaces are not said to stay the same while snow is forecast', () => {
  const note = (snowIn: number, tempF: number) =>
    computeAspectGuidance({ resort: snowbird, hourly: hours(48).map((h, i) => ({ ...h, tempF, snowIn: i % 6 ? 0 : snowIn })), nowIndex: 0 })!.surfaceNote;
  assert.equal(note(0.7, 33), '4.2" of new snow is forecast at this elevation in the next 36 hours. Some of it falls wet and heavy, at up to 33°F.');
  assert.match(note(0, 25), /surfaces should change little/);
});

test('a wet storm is not announced as a powder window', () => {
  const wet = computePowderQuality({ snowIn: 9, rainIn: 2, avgSlr: 8, maxWindMph: 5, avgTempF: 36 });
  assert.equal(wet.label, 'Wet / Mixed');
  const { headline } = week((i) => ({ snowIn: i === 2 ? 9 : 0 }), 9, wet);
  assert.match(headline, /^Wet storm ahead for Snowbird: 9" of heavy snow or a rain and snow mix over 5 days \(most on Wed\)/);
});

test('the shady side of a mountain faces south in the southern hemisphere', () => {
  const portillo = { ...snowbird, lat: -32.835, lon: -70.13 };
  const note = (where: typeof snowbird, hourly: HourlyForecastPoint[]) =>
    computeAspectGuidance({ resort: where, hourly, nowIndex: 0 })!.surfaceNote;
  const mild = hours(48, { tempF: 45 });
  assert.match(note(snowbird, mild), /higher N\/NE aspects/);
  assert.match(note(portillo, mild), /higher S\/SE aspects/);
  const freezeThaw = hours(48).map((h, i) => ({ ...h, tempF: i % 24 < 8 ? 24 : 42 }));
  assert.match(note(snowbird, freezeThaw), /early on S\/SE slopes.*N-facing chalk/);
  assert.match(note(portillo, freezeThaw), /early on N\/NE slopes.*S-facing chalk/);
});

test('strong wind is named however much snow falls', () => {
  const label = (snowIn: number, maxWindMph: number) =>
    computePowderQuality({ snowIn, rainIn: 0, avgSlr: 15, maxWindMph, avgTempF: 15 }).label;
  for (const snowIn of [3, 5, 9, 14, 30]) assert.equal(label(snowIn, 45), 'Wind-Affected', `${snowIn}"`);
  assert.equal(label(14, 20), 'Blower Pow');
});

test('an inch or two of light snow is not called powder and ranks below a storm', () => {
  const of = (snowIn: number, avgSlr = 18, maxWindMph = 5) => computePowderQuality({ snowIn, rainIn: 0, avgSlr, maxWindMph, avgTempF: 15 });
  assert.equal(of(1.8).label, 'Little New Snow');
  assert.equal(of(1.8).summary, 'Only 1.8" in total, too little to ski as powder.');
  assert.equal(of(3).label, 'Blower Pow');
  assert.ok(of(2.9).score < of(42, 11, 34).score, 'a deep, heavier and windy storm');
  assert.equal(of(1.8, 18, 45).label, 'Wind-Affected');
});

test('a week of rain is not called dry', () => {
  const of = (rainIn: number, snowIn = 0) => computePowderQuality({ snowIn, rainIn, avgSlr: 10, maxWindMph: 5, avgTempF: 40 });
  assert.equal(of(0.05).label, 'Dry / No Snow');
  assert.equal(of(1.4).label, 'Rain / No Snow');
  assert.match(week(() => ({}), 0, of(0)).headline, /^Mostly dry pattern for Snowbird over the next 5 days \(0"\);/);
  assert.match(week(() => ({ rainIn: 0.3 }), 0, of(1.4)).headline, /^Rain instead of snow for Snowbird over the next 5 days \(0" of snow\);/);
  assert.match(week(() => ({ rainIn: 0.3 }), 1, of(1.4, 1)).headline, /^Rain or a little wet snow for Snowbird/);
});

test('a resort page rates the wind by the strongest model, like the list', () => {
  const time = Array.from({ length: 24 }, (_, i) => `2027-01-20T${String(i).padStart(2, '0')}:00`);
  const wind = { ncep_nbm_conus: 20, gfs_seamless: 40 };
  const models = Object.entries(wind).map(([m, mph]) => ({
    [`temperature_2m_${m}`]: time.map(() => 15),
    [`relative_humidity_2m_${m}`]: time.map(() => 90),
    [`precipitation_${m}`]: time.map(() => 0.02),
    [`snowfall_${m}`]: time.map(() => 0.3),
    [`wind_speed_10m_${m}`]: time.map((_, i) => (i === 12 ? mph : 5)),
  }));
  const { hourlyPoints, dailyPoints } = buildApexForecast({ hourly: Object.assign({ time }, ...models), queriedElevationFt: 9000 });
  assert.equal(dailyPoints[0].windMaxMph, 40);
  assert.equal(dailyPoints[0].powderQuality.label, 'Wind-Affected');
  // The hourly wind stays a blend, because it also sets the snow ratio.
  assert.ok(hourlyPoints[12].windMph > 20 && hourlyPoints[12].windMph < 30, String(hourlyPoints[12].windMph));
});
