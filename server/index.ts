import { weatherExplorer } from './services/weatherExplorer.ts';
import express, { type Request, type Response } from 'express';
import compression from 'compression';
import cors from 'cors';
import path from 'node:path';
import { registerPreviewPages } from './linkPreview.ts';
import { fileURLToPath } from 'node:url';
import { RESORT_BY_ID, RESORTS } from '../shared/resorts.ts';
import type { ElevationBand, Resort } from '../shared/types.ts';
import {
  fetchLeaderboard,
  fetchPointElevation,
  fetchRadarFrames,
  fetchResortDetail,
  geocodeLocation,
  refreshAllSnapshots,
} from './services/openMeteo.ts';
import { RateLimitError } from './services/openMeteoFetch.ts';
import { getModelProfileForLocation } from './services/snowEngine.ts';
import { checkCronSecret } from './services/cronAuth.ts';
import { fetchDailySnowReports } from './services/nws.ts';
import { fetchAvalancheReport } from './services/avalanche.ts';
import { fetchLocalMeteorologistBlogs } from './services/forecasters.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT ?? 3001);

app.use(compression());
app.use(cors());
app.use(express.json());

const API_CACHE_HEADER = 'public, max-age=180, stale-while-revalidate=900';

/** A rate limit passes by itself, so the visitor is told when to try again. */
function sendError(res: Response, err: unknown, message: string): void {
  const limited = err instanceof RateLimitError;
  res.status(limited ? 503 : 500).json({ error: limited ? err.message : message });
}

app.get('/api/weather-explorer', weatherExplorer);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    resortsCount: RESORTS.length,
    gcsBucketConfigured: Boolean(process.env.GCS_CACHE_BUCKET),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/leaderboard', async (_req, res) => {
  try {
    const { data: items, updatedAt } = await fetchLeaderboard();
    res.setHeader('Cache-Control', API_CACHE_HEADER);
    res.json({ items, generatedAt: new Date(updatedAt).toISOString() });
  } catch (err) {
    console.error('Leaderboard error:', err);
    sendError(res, err, 'Failed to load snow forecast leaderboard');
  }
});

app.get('/api/forecaster-blogs', async (_req, res) => {
  try {
    const posts = await fetchLocalMeteorologistBlogs();
    res.setHeader('Cache-Control', API_CACHE_HEADER);
    res.json({ posts });
  } catch (err) {
    console.error('Blogs error:', err);
    res.status(500).json({ error: 'Failed to load local meteorologist blogs' });
  }
});

app.get('/api/resort/:id', async (req, res) => {
  const resort = RESORT_BY_ID.get(req.params.id);
  if (!resort) {
    res.status(404).json({ error: 'Resort not found' });
    return;
  }
  const bandRaw = String(req.query.band ?? 'mid');
  const band: ElevationBand =
    bandRaw === 'base' || bandRaw === 'summit' ? bandRaw : 'mid';

  try {
    const detail = await fetchResortDetail(resort, band);
    res.setHeader('Cache-Control', API_CACHE_HEADER);
    res.json(detail);
  } catch (err) {
    console.error('Resort detail error:', err);
    sendError(res, err, 'Failed to load resort forecast');
  }
});

/** Null unless both are real coordinates. An empty value must not turn into 0°, 0°. */
function parsePoint(query: Request['query']): { lat: number; lon: number } | null {
  const lat = parseFloat(String(query.lat));
  const lon = parseFloat(String(query.lon));
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

app.get('/api/custom-forecast', async (req, res) => {
  const point = parsePoint(req.query);
  const name = String(req.query.name ?? 'Custom Mountain Location').slice(0, 80);
  const state = String(req.query.state ?? '').slice(0, 80);
  const country = String(req.query.country ?? '').toUpperCase();
  if (!point) {
    res.status(400).json({ error: 'Valid lat and lon are required' });
    return;
  }
  const { lat, lon } = point;

  let elevationFt = parseFloat(String(req.query.elevationFt));
  // Older saved places can hold the place search's mark for an unknown height, -9999 m.
  if (!Number.isFinite(elevationFt) || elevationFt < -1500) {
    try {
      elevationFt = await fetchPointElevation(lat, lon);
    } catch (err) {
      console.error('Elevation error:', err);
      sendError(res, err, 'The elevation of this place could not be looked up');
      return;
    }
  }
  elevationFt = Math.max(0, Math.min(30000, elevationFt));

  const profile = getModelProfileForLocation({ lat, lon });
  const customResort: Resort = {
    id: `custom-${lat.toFixed(3)}-${lon.toFixed(3)}`,
    name,
    state,
    country,
    // Only Europe and Japan matter to a pin: they decide which weather service it points to.
    region: profile === 'north-america' ? 'colorado' : profile,
    regionLabel: 'Custom Pin',
    pass: 'Independent',
    lat,
    lon,
    baseElevationFt: Math.max(0, elevationFt - 1500),
    midElevationFt: elevationFt,
    summitElevationFt: elevationFt + 1500,
    verticalFt: 3000,
    isCustom: true,
  };

  const bandRaw = String(req.query.band ?? 'mid');
  const band: ElevationBand =
    bandRaw === 'base' || bandRaw === 'summit' ? bandRaw : 'mid';

  try {
    const detail = await fetchResortDetail(customResort, band);
    res.setHeader('Cache-Control', API_CACHE_HEADER);
    res.json(detail);
  } catch (err) {
    console.error('Custom forecast error:', err);
    sendError(res, err, 'Failed to load custom location forecast');
  }
});

app.get('/api/geocode', async (req, res) => {
  try {
    const q = String(req.query.q ?? '');
    const results = await geocodeLocation(q);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({ results });
  } catch (err) {
    console.error('Geocode error:', err);
    sendError(res, err, 'Geocoding failed');
  }
});

app.get('/api/elevation', async (req, res) => {
  const point = parsePoint(req.query);
  if (!point) {
    res.status(400).json({ error: 'Valid lat and lon are required' });
    return;
  }
  try {
    const elevationFt = await fetchPointElevation(point.lat, point.lon);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.json({ elevationFt });
  } catch (err) {
    console.error('Elevation error:', err);
    sendError(res, err, 'Elevation lookup failed');
  }
});

app.get('/api/daily-snow', async (_req, res) => {
  try {
    const { data: reports, updatedAt } = await fetchDailySnowReports();
    res.setHeader('Cache-Control', API_CACHE_HEADER);
    res.json({ reports, generatedAt: new Date(updatedAt).toISOString() });
  } catch (err) {
    console.error('Daily snow error:', err);
    res.status(500).json({ error: 'Failed to load NWS Daily Snow discussions' });
  }
});

app.get('/api/avalanche', async (_req, res) => {
  try {
    const { data, updatedAt } = await fetchAvalancheReport();
    res.setHeader('Cache-Control', API_CACHE_HEADER);
    res.json({ ...data, generatedAt: new Date(updatedAt).toISOString() });
  } catch (err) {
    console.error('Avalanche error:', err);
    res.status(500).json({ error: 'Failed to load avalanche forecasts' });
  }
});

app.get('/api/radar', async (_req, res) => {
  try {
    const frames = await fetchRadarFrames();
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({ frames });
  } catch (err) {
    console.error('Radar error:', err);
    res.status(500).json({ error: 'Failed to load radar frames' });
  }
});

// Background cache warmer (called by Cloud Scheduler every 30 min)
app.all('/api/cron/refresh', async (req, res) => {
  const access = checkCronSecret(req.get('x-cron-secret'));
  if (access !== 'ok') {
    if (access === 'not-configured') console.error('Refused /api/cron/refresh: CRON_SECRET is not set');
    res.status(access === 'denied' ? 401 : 503).json({ ok: false, error: 'Not authorized' });
    return;
  }
  const t0 = Date.now();
  try {
    const summary = await refreshAllSnapshots();
    res.json({
      ok: true,
      elapsedMs: Date.now() - t0,
      ...summary,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Cron refresh error:', err);
    res.status(500).json({ ok: false, error: 'Background refresh failed' });
  }
});

// Serve production frontend build if present
if (process.env.NODE_ENV === 'production') {
  const distDir = path.resolve(__dirname, '../dist');
  registerPreviewPages(app, distDir);
  app.use(
    express.static(distDir, {
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.includes('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  // A missing file must not get the page below, or a browser would keep HTML as a script.
  app.get('/assets/{*path}', (_req, res) => {
    res.status(404).type('text').send('Not found');
  });
  app.get('/{*path}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

/** Exported so that tests can stop it. */
export const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`❄️  WardSnow API running on http://0.0.0.0:${PORT}`);
});
