import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAILY_SNOW_OFFICES, REGIONS, RESORTS, RESORT_BY_ID } from '../shared/resorts.ts';
import { searchResorts } from '../src/utils/searchResorts.ts';

test('resorts have distinct routes, searchable names and ordered elevation bands', () => {
  assert.equal(RESORT_BY_ID.size, RESORTS.length);
  for (const r of RESORTS) {
    assert.match(r.id, /^[a-z0-9-]+$/);
    assert.ok(searchResorts(r.name).slice(0, 8).includes(r), r.name);
    assert.equal(REGIONS.find(({ id }) => id === r.region)?.label, r.regionLabel, r.id);
    assert.ok(Math.abs(r.lat) <= 90 && Math.abs(r.lon) <= 180, r.id);
    assert.ok(r.baseElevationFt < r.midElevationFt && r.midElevationFt < r.summitElevationFt, r.id);
  }
});

test('every US resort links to its forecast office and back', () => {
  const ids = DAILY_SNOW_OFFICES.flatMap((office) => {
    assert.ok(office.resortIds.length, office.officeId);
    for (const id of office.resortIds) assert.equal(RESORT_BY_ID.get(id)?.nwsOffice, office.officeId);
    return office.resortIds;
  });
  assert.deepEqual(ids.sort(), RESORTS.filter((r) => r.country === 'US').map((r) => r.id).sort());
});

test('major destinations are found under familiar names with the right pass', () => {
  for (const [query, id, pass] of [
    ['Copper', 'copper-mountain', 'Ikon'], ['Keystone', 'keystone', 'Epic'],
    ['Beaver Creek', 'beaver-creek', 'Epic'], ['Loveland', 'loveland', 'Indy'],
    ['Deer Valley', 'deer-valley', 'Ikon'], ['Northstar', 'northstar', 'Epic'],
    ['Big Bear', 'snow-summit', 'Ikon'], ['SkiBig3', 'lake-louise', 'Ikon'],
    ['Blue Mountain PA', 'blue-mountain-pa', 'Ikon'], ['Blue Mountain Ontario', 'blue-mountain-on', 'Ikon'],
    ['Meribel', 'meribel', 'Epic'], ['Madarao', 'madarao', 'Ikon'],
    ['Yellowstone Club', 'yellowstone-club', 'Independent'],
  ]) {
    assert.equal(searchResorts(query).find((r) => r.id === id)?.pass, pass, query);
  }
});
