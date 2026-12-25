import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { SnowTimeline30d } from '../shared/types.ts';
import { json, resort, withFetch } from './helpers.ts';
import { fetchLiveResortOpsAndWebcams } from '../server/services/resortOps.ts';

const mammoth = resort('mammoth');
const camera = (route: string, locationName: string, file: string) => ({
  cctv: {
    inService: 'true',
    // The day the camera was set up.
    recordTimestamp: { recordDate: '2023-07-14', recordTime: '17:18:17' },
    location: { route, locationName, latitude: String(mammoth.lat), longitude: String(mammoth.lon) },
    imageData: { static: { currentImageURL: `https://cwwp2.dot.ca.gov/${file}.jpg` } },
  },
});
const image = (modified: string) => () => new Response(null, { headers: { 'last-modified': modified } });

test('a camera shows when its picture was taken, not when it was set up', async () => {
  const timeline = { report: { source: 'Modeled', totals: {} } } as unknown as SnowTimeline30d;
  const { webcams } = await withFetch(
    [
      [/cctvStatus/, json({ data: [
        camera('SR-203', 'SR-203 : Mammoth Mountain', 'fresh'),
        camera('I-80', 'Hwy 80 at Soda Springs EB', 'frozen'),
        camera('US-50', 'Pioneer Trail', 'unknown'),
      ] })],
      [/fresh\.jpg/, image('Thu, 24 Dec 2026 22:45:04 GMT')],
      [/frozen\.jpg/, image('Mon, 21 Dec 2026 08:00:00 GMT')],
      [/./, json({}, 503)],
    ],
    () => fetchLiveResortOpsAndWebcams({ resort: mammoth, snotel: null, timeline })
  );
  assert.deepEqual(
    webcams.map((c) => [c.name, c.updatedAt]),
    [
      ['SR-203: Mammoth Mountain (0.0 mi)', '2026-12-24T22:45:04.000Z'],
      ['Hwy 80 at Soda Springs EB (0.0 mi)', '2026-12-21T08:00:00.000Z'],
      ['US-50 · Pioneer Trail (0.0 mi)', undefined],
    ]
  );
});

test('a server that Caltrans refuses still lists the cameras that another one saved', async () => {
  const timeline = { report: { source: 'Modeled', totals: {} } } as unknown as SnowTimeline30d;
  const heavenly = resort('heavenly');
  const file = path.join(process.env.SNOW_CACHE_DIR!, 'caltrans-cams-d3-v1.json');
  const saved = { name: 'Hwy 50 at Meyers', route: 'US-50', lat: heavenly.lat, lon: heavenly.lon, imageUrl: 'https://cwwp2.dot.ca.gov/meyers.jpg' };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ updatedAt: Date.now() - 10 * 86_400_000, data: [saved] }));
  const { webcams } = await withFetch([[/./, json({}, 503)]], () =>
    fetchLiveResortOpsAndWebcams({ resort: heavenly, snotel: null, timeline })
  );
  assert.deepEqual(webcams.map((c) => [c.name, c.updatedAt]), [['Hwy 50 at Meyers (0.0 mi)', undefined]]);
});
