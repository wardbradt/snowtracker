import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { json, withFetch } from './helpers.ts';

let server: http.Server;
before(async () => {
  process.env.PORT = '0';
  process.env.NODE_ENV = 'production';
  ({ server } = await import('../server/index.ts'));
  if (!server.listening) await once(server, 'listening');
});
after(() => server.close());

/** Uses node:http because `fetch` is replaced in these tests and would also hide the compression. */
async function get(path: string): Promise<http.IncomingMessage> {
  const { port } = server.address() as AddressInfo;
  const req = http.get({ port, path, agent: false, headers: { 'accept-encoding': 'gzip' } });
  const [res] = (await once(req, 'response')) as [http.IncomingMessage];
  res.resume();
  return res;
}

test('API answers are compressed for phones on slow connections', async () => {
  const past = Array.from({ length: 60 }, (_, i) => ({ time: 1_760_000_000 + i * 600, path: `/v2/radar/${i}` }));
  const res = await withFetch(
    [[/rainviewer/, json({ host: 'https://tiles.test', radar: { past, nowcast: [] } })]],
    () => get('/api/radar')
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-encoding'], 'gzip');
});

test('a script that no longer exists answers 404 instead of the home page', async () => {
  const res = await get('/assets/old-page-123.js');
  assert.equal(res.statusCode, 404);
  assert.match(res.headers['content-type'] ?? '', /text\/plain/);
});

test('the highest mountains are forecast at their real height, and an unknown height is looked up', async () => {
  const heightAsked = (elevationFt: number) =>
    withFetch([[/\/v1\/elevation/, json({ elevation: [14] })], [/./, json({}, 404)]], async (calls) => {
      await get(`/api/custom-forecast?lat=27.98&lon=${86 + elevationFt / 1e6}&elevationFt=${elevationFt}`);
      return new URL(calls.find((url) => url.includes('/v1/forecast') && url.includes('elevation='))!).searchParams.get('elevation');
    });
  assert.equal(Math.round(Number(await heightAsked(29029))), 8848);
  assert.equal(Math.round(Number(await heightAsked(-32805))), 14);
});
