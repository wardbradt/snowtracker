import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resort } from './helpers.ts';
import { bandLabel, textInUnits } from '../src/utils/weather.ts';

test('server sentences follow the metric setting', () => {
  const metric = (text: string) => textInUnits(text, 'metric');
  assert.equal(
    metric('Best ski window: Wed (12-30) leads the week with ~10" (2"–20" across models) at 16.8:1 SLR.'),
    'Best ski window: Wed (12-30) leads the week with ~25 cm (5 cm–51 cm across models) at 16.8:1 SLR.'
  );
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
