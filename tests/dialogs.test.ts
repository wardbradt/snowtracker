import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sharedDates } from '../src/components/CompareResortsModal.tsx';
import { limitFromText } from '../src/components/PowderAlertModal.tsx';
import { monthFromText } from '../src/components/WeatherExplorer.tsx';
import { pctNormalClass } from '../src/utils/weather.ts';

test('resorts a day apart are compared over the days both have', () => {
  const days = (first: number) => Array.from({ length: 15 }, (_, i) => `2027-01-${first + i}`);
  const both = sharedDates([days(10), days(11)]);
  assert.equal(both[0], '2027-01-11');
  assert.equal(both.at(-1), '2027-01-24');
  assert.deepEqual(sharedDates([]), []);
});

test('a typed alert limit is kept within its range, and an empty one is ignored', () => {
  assert.equal(limitFromText('12', 'imperial', 2, 60), 12);
  assert.equal(limitFromText('1', 'imperial', 2, 60), 2);
  assert.equal(limitFromText('500', 'imperial', 2, 60), 60);
  assert.ok(Math.abs(limitFromText('30', 'metric', 2, 60)! - 11.81) < 0.01);
  assert.equal(limitFromText('', 'imperial', 2, 60), null);
});

test('a month typed key by key is only used once it is complete and in range', () => {
  const read = (text: string) => monthFromText(text, '2000-01', '2026-11');
  assert.deepEqual(['2', '2025', '2025-1', '2025-13', '2026-12', '1999-12'].map(read), Array(6).fill(null));
  assert.equal(read('2025-12'), '2025-12');
  assert.equal(read(''), '');
});

test('a poor snowpack is not shown in green', () => {
  assert.match(pctNormalClass(50), /rose/);
  assert.match(pctNormalClass(90), /amber/);
  assert.match(pctNormalClass(110), /emerald/);
});
