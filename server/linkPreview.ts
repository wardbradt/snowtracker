import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Express } from 'express';
import { RESORTS } from '../shared/resorts.ts';

const origin = 'https://wardsnow.com';
const image = origin + '/wardsnow-share.jpg';
const alt = 'WardSnow above a snow-covered mountain valley at sunrise';

// Only use public route data. A shared pin can include a private name and coordinates.
const pages = new Map<string, [string, string]>([
  ['/', ['WardSnow — Ski Resort Snow Forecasts',
    'Compare 10-day snow forecasts, check recent snowfall, and track incoming storms on the interactive map.']],
  ['/map', ['Snow Forecast Map & Live Radar | WardSnow',
    'See where snow is falling, compare forecasts across ski resorts, or drop a pin for a forecast at any peak.']],
  ['/daily-snow', ['Daily Snow Reports | WardSnow',
    'Read regional mountain weather updates and see what local forecasters expect from the next storm.']],
  ['/avalanche', ['Avalanche Forecasts | WardSnow',
    'Check regional danger ratings and follow links to the latest bulletins from local avalanche centers.']],
  ['/custom', ['Mountain Snow Forecast | WardSnow',
    'Explore the snow forecast, temperature, and wind for a point on the map.']],
]);
for (const { id, name } of RESORTS) {
  pages.set('/resort/' + id, [name + ' Snow Forecast | WardSnow',
    'Check the 10-day snow forecast for ' + name + ', compare elevations, and see hourly snowfall, wind, and temperature.']);
}

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function renderPage(template: string, path: string) {
  const route = path.replace(/\/+$/, '') || '/';
  const [title, description] = (pages.get(route) ?? pages.get('/')!).map(escapeHtml);
  // A pin's query string is essential to navigation. Don't canonicalize it to an empty pin.
  const url = route === '/custom' ? '' : origin + (pages.has(route) ? route : '/');
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    url && `<link rel="canonical" href="${url}" />`,
    url && `<meta property="og:url" content="${url}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="WardSnow" />',
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:image" content="${image}" />`,
    '<meta property="og:image:type" content="image/jpeg" />',
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    `<meta property="og:image:alt" content="${alt}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${image}" />`,
    `<meta name="twitter:image:alt" content="${alt}" />`,
  ];
  return template.replace(/<title>.*?<\/title>/, () => tags.filter(Boolean).join('\n    '));
}

// Serve the tags in the first response, before static file handling or client-side JS.
export function registerPreviewPages(app: Express, distDir: string) {
  let template: string | undefined;
  app.get([...pages.keys(), '/index.html'], async (req, res) => {
    template ??= await readFile(join(distDir, 'index.html'), 'utf8');
    res.set('Cache-Control', 'no-cache').send(renderPage(template, req.path));
  });
}
