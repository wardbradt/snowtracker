import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchAllSnotelSummaries } from '../server/services/snotel.ts';
import { getAvalancheReport, getRadarFrames, getResortDetail, SAVED_HEADER, watchDataSource } from '../src/api.ts';
import { json, resort, withFetch } from './helpers.ts';

test('a live answer does not clear the notice for another source that is still a saved copy', async () => {
  const saved: Record<string, boolean> = {};
  watchDataSource((endpoint, isSaved) => (saved[endpoint] = isSaved));
  await withFetch(
    [
      [/avalanche/, () => new Response('{"zones":[],"feeds":[]}', { headers: { [SAVED_HEADER]: '1' } })],
      [/./, json({})],
    ],
    async () => {
      await getAvalancheReport();
      await getRadarFrames();
      await getResortDetail('alta', 'base');
    }
  );
  assert.deepEqual(saved, { avalanche: true, radar: false, resort: false });
});

test('a station too far away does not give the resort its base depth and season total', async () => {
  const near = resort('snowbird').snotel!;
  const far = resort('mammoth').snotel!;
  assert.ok(far.distanceMi > 30 && near.distanceMi < 10);
  const today = new Date(Date.now()).toISOString().slice(0, 10);
  const station = (stationTriplet: string) => ({
    stationTriplet,
    data: [{ stationElement: { elementCode: 'SNWD' }, values: [{ date: today, value: 40 }] }],
  });
  const summaries = await withFetch([[/awdbRestApi/, json([station(near.triplet), station(far.triplet)])]], () =>
    fetchAllSnotelSummaries()
  );
  assert.equal(summaries.get('snowbird')?.depthIn, 40);
  assert.equal(summaries.get('mammoth'), undefined);
});
