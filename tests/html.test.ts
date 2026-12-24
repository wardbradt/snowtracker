import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html, webLink } from '../src/utils/html.ts';

test('text from a feed cannot add markup to a map popup', () => {
  const name = `<img src=x onerror="alert(1)"> Snow & 'Ice'`;
  assert.equal(
    html`<b title="${name}">${3}</b>`,
    '<b title="&lt;img src=x onerror=&quot;alert(1)&quot;&gt; Snow &amp; &#39;Ice&#39;">3</b>'
  );
});

test('only web addresses become popup links', () => {
  assert.equal(webLink('https://avalanche.org/x?a=1&b=2'), 'https://avalanche.org/x?a=1&b=2');
  assert.equal(webLink('javascript:alert(1)'), '#');
  assert.equal(webLink(undefined), '#');
});
