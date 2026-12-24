import { weatherExplorer } from './services/weatherExplorer.ts';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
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
import { fetchDailySnowReports } from './services/nws.ts';
import { fetchAvalancheZones } from './services/avalanche.ts';
import { fetchLocalMeteorologistBlogs } from './services/forecasters.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT ?? 3001);

app.use(cors());
app.use(express.json());

const API_CACHE_HEADER = 'public, max-age=180, stale-while-revalidate=900';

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
    res.status(500).json({ error: 'Failed to load snow forecast leaderboard' });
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
    res.status(500).json({ error: 'Failed to load resort forecast' });
  }
});

app.get('/api/custom-forecast', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const name = String(req.query.name ?? 'Custom Mountain Location');
  const state = String(req.query.state ?? '');
  const country = String(req.query.country ?? 'US').toUpperCase();
  const elevationFt = Math.max(0, Math.min(20000, Number(req.query.elevationFt) || 8500));

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    res.status(400).json({ error: 'Valid lat and lon are required' });
    return;
  }

  const customResort: Resort = {
    id: `custom-${lat.toFixed(3)}-${lon.toFixed(3)}`,
    name,
    state: state || 'Custom',
    country,
    region: 'colorado',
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
    res.status(500).json({ error: 'Failed to load custom location forecast' });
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
    res.status(500).json({ error: 'Geocoding failed' });
  }
});

app.get('/api/elevation', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    res.status(400).json({ error: 'Valid lat and lon are required' });
    return;
  }
  try {
    const elevationFt = await fetchPointElevation(lat, lon);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.json({ elevationFt });
  } catch (err) {
    console.error('Elevation error:', err);
    res.status(500).json({ error: 'Elevation lookup failed' });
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
    const { data: zones, updatedAt } = await fetchAvalancheZones();
    res.setHeader('Cache-Control', API_CACHE_HEADER);
    res.json({ zones, generatedAt: new Date(updatedAt).toISOString() });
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
app.all('/api/cron/refresh', async (_req, res) => {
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
  app.get('/{*path}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`❄️  WardSnow API running on http://0.0.0.0:${PORT}`);
});
