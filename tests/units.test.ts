import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resort } from './helpers.ts';
import { baseDepthColor } from '../src/components/MapKeys.tsx';
import { readableOn } from '../src/utils/avalanche.ts';
import { bandLabel, formatDepthChange, formatHourSnow, formatRain, formatShortDate, snowHeatColor, textInUnits } from '../src/utils/weather.ts';

test('server sentences follow the metric setting', () => {
  const metric = (text: string) => textInUnits(text, 'metric');
  assert.equal(
    metric('Snowiest of the next 7 days: Wed (12-30) with ~10" (2"–20" across models) at 16.8:1 SLR.'),
    'Snowiest of the next 7 days: Wed (12-30) with ~25 cm (5 cm–51 cm across models) at 16.8:1 SLR.'
  );
  assert.equal(metric('Crestview (10.0 mi)'), 'Crestview (16.1 km)');
  assert.equal(metric('Snow levels near 10,000 ft on Fri, gusts 50 mph.'), 'Snow levels near 3,048 m on Fri, gusts 80 km/h.');
  assert.equal(metric('Freeze-thaw (14°–41°F), then -4°F.'), 'Freeze-thaw (-10°–5°C), then -20°C.');
});

test('sentences stay as written in imperial units, and so do quotes from forecasters', () => {
  assert.equal(textInUnits('10" at 20°F', 'imperial'), '10" at 20°F');
  const quote = 'NWS SLC meteorologist note: "6 to 12" above 8000 ft"';
  assert.equal(textInUnits(quote, 'metric'), quote);
});

test('a map pin is not given a base or a summit', () => {
  const pin = { ...resort('snowbird'), isCustom: true, baseElevationFt: 7500, midElevationFt: 9000, summitElevationFt: 10500 };
  assert.deepEqual(
    (['base', 'mid', 'summit'] as const).map((b) => bandLabel(pin, b)),
    ['1,500 ft lower', 'Pin', '1,500 ft higher']
  );
  assert.equal(bandLabel(pin, 'base', 'metric'), '457 m lower');
  assert.equal(bandLabel(resort('snowbird'), 'summit'), 'Summit');
});

test('danger labels and map pins are readable on every color', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const pins = [0, 1, 2, 6, 12, 24, 40].flatMap((inches) => [snowHeatColor(inches), baseDepthColor(inches)]);
  for (const color of [...pins, '#22c55e', '#50b848', '#facc15', '#fff200', '#f97316', '#f7941e', '#ef4444', '#111827', '#94a3b8', '#475569']) {
    const [dark, light] = [luminance(color), luminance(readableOn(color))].sort((a, b) => a - b);
    assert.ok((light + 0.05) / (dark + 0.05) >= 4.5, color);
  }
});

test('a short date can be taken from a date or a local time', () => {
  assert.equal(formatShortDate('2026-12-24'), '12/24');
  assert.equal(formatShortDate('2026-12-24T12:00'), '12/24');
});

test('a drop in snow depth is not shown as no change', () => {
  assert.deepEqual([-3, 9.3, 0, -0.04, null].map((v) => formatDepthChange(v)), ['−3.0"', '+9.3"', '0"', '0"', '—']);
  assert.equal(formatDepthChange(-3, 'metric'), '−8cm');
});

test('rain in a sentence is in millimeters for metric users, and snow in centimeters', () => {
  assert.equal(textInUnits('2.7" of rain, then 5" of new snow at 20°F.', 'metric'), '69 mm of rain, then 13 cm of new snow at -7°C.');
});

test('light snow and rain in an hour are not shown as zero', () => {
  assert.equal(formatDepthChange(-0.5), '−0.5"');
  assert.deepEqual([0, 0.03, 0.4].map((v) => formatHourSnow(v)), ['0"', '<0.1"', '0.4"']);
  assert.deepEqual([0, 0.03, 0.4].map((v) => formatHourSnow(v, 'metric')), ['0cm', '<0.3cm', '1cm']);
  assert.deepEqual([0, 0.003, 0.04].map((v) => formatRain(v)), ['0.00"', '<0.01"', '0.04"']);
  assert.deepEqual([0, 0.003, 0.02, 0.038, 0.3].map((v) => formatRain(v, 'metric')), ['0mm', '<0.1mm', '0.5mm', '1mm', '8mm']);
});
