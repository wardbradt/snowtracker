import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html, webLink } from '../src/utils/html.ts';
import { decodeEntities } from '../server/services/entities.ts';
import { fetchLocalMeteorologistBlogs } from '../server/services/forecasters.ts';
import { withFetch } from './helpers.ts';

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

test('HTML codes from feeds become characters', () => {
  assert.equal(decodeEntities('wet pattern&#8211;first in NorCal'), 'wet pattern–first in NorCal');
  assert.equal(decodeEntities('S&amp;P &amp;nbsp;12&deg; &#x27;ok&#x27; &hellip;'), "S&P  12° 'ok' …");
  assert.equal(decodeEntities('&unknown; &#0; &#9999999;'), '&unknown; &#0; &#9999999;');
});

test('a blog feed that escapes its HTML does not show tags', async () => {
  const rss = (description: string) =>
    `<rss><channel><item><title>Storm</title><link>https://x.test/1</link><pubDate>Thu, 24 Dec 2026 12:00:00 GMT</pubDate>
     <description>${description}</description></item></channel></rss>`;
  const posts = await withFetch(
    [
      [/weatherweenies/, () => new Response(rss('&lt;div class="separator" style="clear: both;"&gt;&lt;a href="https://b.test"&gt;Deep&lt;/a&gt; snow, winds &amp;lt;20 mph&lt;/div&gt;'))],
      [/weatherwest/, () => new Response(rss('<![CDATA[<p>Plain</p>]]>'))],
    ],
    fetchLocalMeteorologistBlogs
  );
  assert.deepEqual(posts.map((p) => p.excerpt).sort(), ['Deep snow, winds <20 mph', 'Plain']);
});
