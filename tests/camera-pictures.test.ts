import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MountainWebcam } from '../shared/types.ts';
import { LiveOpsAndWebcamsCard } from '../src/components/LiveOpsAndWebcamsCard.tsx';

const picture = (cam: Partial<MountainWebcam>) => {
  const webcam: MountainWebcam = { id: 'c1', name: 'Donner Summit', category: 'highway', source: 'Caltrans', imageUrl: 'https://cams.test/donner.jpg', ...cam };
  const props = { liveReport: null, localTimeIso: '2026-12-25T08:00', webcams: [webcam], resortName: 'Palisades Tahoe' };
  return renderToStaticMarkup(createElement(LiveOpsAndWebcamsCard, props)).match(/<img[^>]* src="([^"]+)"/)![1];
};

test('a newer camera picture has a new address, so the browser does not show the old one under the new time', () => {
  const night = picture({ updatedAt: '2026-12-25T08:16:00.000Z' });
  assert.equal(picture({ updatedAt: '2026-12-25T08:16:00.000Z' }), night);
  assert.notEqual(picture({ updatedAt: '2026-12-25T16:16:00.000Z' }), night);
  // Ski Utah has no picture under an address with any other parameter.
  assert.match(picture({ imageUrl: 'https://cams.test/a?_ts=1', updatedAt: '2026-12-25T08:16:00.000Z' }), /\/a\?_ts=\d{13}$/);
  assert.equal(picture({}), 'https://cams.test/donner.jpg');
});
