import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchResorts } from '../src/utils/searchResorts.ts';

const names = (query: string) => searchResorts(query).map((r) => r.name);

test('resorts are found without accents, dots or apostrophes', () => {
  for (const [query, name] of [
    ['mt baker', 'Mt. Baker'],
    ['Mount Bachelor', 'Mt. Bachelor'],
    ['mount snow', 'Mount Snow'],
    ['mt snow', 'Mount Snow'],
    ['val disere', "Val d'Isère"],
    ['val d’isere', "Val d'Isère"],
    ['Val d’Isère', "Val d'Isère"],
    ['st anton', 'St. Anton am Arlberg'],
    ['kitzbuhel', 'Kitzbühel'],
    ['solden', 'Sölden'],
    ['a basin', 'Arapahoe Basin'],
    ['hanazono', 'Niseko United'],
  ]) {
    assert.ok(names(query).includes(name), `${query}: ${names(query)}`);
  }
});

test('partly typed names and regions still match, and nothing matches an empty search', () => {
  assert.ok(names('moun').includes('Mount Snow'));
  assert.ok(names('japan').length > 5);
  assert.deepEqual(names('  '), []);
  assert.deepEqual(names("'."), []);
  assert.deepEqual(names('everest'), []);
});
