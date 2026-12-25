import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderPage } from '../server/linkPreview.ts';

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('shared links have a large card and point to the page being shared', () => {
  for (const [route, label] of [
    ['/', 'WardSnow'],
    ['/map', 'Snow Forecast Map &amp; Live Radar'],
    ['/resort/alta', 'Alta Snow Forecast'],
    ['/daily-snow', 'Daily Snow Reports'],
    ['/avalanche', 'Avalanche Forecasts'],
  ]) {
    const page = renderPage(template, route);
    assert.ok(page.includes(`property="og:url" content="https://wardsnow.com${route}"`));
    assert.ok(page.includes(`property="og:title" content="${label}`));
    assert.ok(page.includes(`name="twitter:title" content="${label}`));
    assert.ok(page.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(page.includes('property="og:image" content="https://wardsnow.com/wardsnow-share.jpg"'));
    assert.equal(page.match(/<title>/g)?.length, 1);
    assert.match(page, /<script type="module"/);
  }
});

test('a custom pin has a generic card without a canonical URL that would discard its location', () => {
  const page = renderPage(template, '/custom');
  assert.match(page, /Mountain Snow Forecast \| WardSnow/);
  assert.doesNotMatch(page, /og:url|rel="canonical"/);
});
