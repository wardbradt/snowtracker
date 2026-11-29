import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  Layers,
  Pause,
  Play,
  Radio,
  ShieldAlert,
  Snowflake,
} from 'lucide-react';
import type {
  AvalancheZone,
  CustomLocationResult,
  RadarFrame,
  ResortLeaderboardItem,
} from '../../shared/types.ts';
import { getPointElevation } from '../api.ts';
import { formatElevation, formatSnow, snowHeatColor } from '../utils/weather.ts';
import { useUnits } from '../context/UnitsContext.tsx';

type MapMetric = 'snow5d' | 'snow24h' | 'snow10d' | 'snotelDepth';

const CARTO_API_KEY = import.meta.env.VITE_CARTO_API_KEY || '';

// RainViewer's Universal Blue ramp anchors (dBZ low -> high)
const RV_STOPS: readonly [number, number, number, number][] = [
  [0x70, 0x6a, 0x58, 0.04], // muddy trace edge
  [0xb8, 0xa8, 0x78, 0.12], // light beige
  [0xd8, 0xc8, 0x90, 0.20], // pale khaki
  [0x88, 0xd8, 0xe8, 0.32], // light icy cyan
  [0x18, 0xa8, 0xe0, 0.44], // moderate sky blue
  [0x00, 0x68, 0xa0, 0.56], // deeper blue
  [0x00, 0x3c, 0x68, 0.66], // dark navy
  [0xf8, 0xe0, 0x00, 0.76], // yellow heavy
  [0xf8, 0x80, 0x00, 0.86], // orange very heavy
  [0xd8, 0x18, 0x00, 0.94], // red intense
  [0xe8, 0x60, 0xe8, 1.00], // magenta extreme
];

// Clean Apple Weather / OpenSnow-inspired Alpine dark-mode palette:
// [t, r, g, b, alphaMultiplier]
const ALPINE_RAMP: readonly [number, number, number, number, number][] = [
  [0.00, 0x38, 0xbd, 0xf8, 0.00], // fade out muddy virga/noise
  [0.14, 0x7d, 0xd3, 0xfc, 0.26], // whisper-light ice mist
  [0.30, 0x38, 0xbd, 0xf8, 0.56], // crisp glacial sky
  [0.48, 0x0e, 0xa5, 0xe9, 0.74], // steady alpine snow/rain
  [0.64, 0x3b, 0x82, 0xf6, 0.84], // solid storm cobalt
  [0.77, 0x63, 0x66, 0xf1, 0.90], // heavy indigo
  [0.88, 0xa8, 0x55, 0xf7, 0.95], // intense violet
  [1.00, 0xf4, 0x72, 0xb6, 0.98], // extreme core rose-magenta
];

function classifyRainViewerPixel(r: number, g: number, b: number): number {
  let bestDist = Infinity;
  let bestT = 0;

  for (let i = 0; i < RV_STOPS.length - 1; i++) {
    const [r0, g0, b0, t0] = RV_STOPS[i];
    const [r1, g1, b1, t1] = RV_STOPS[i + 1];
    const dr = r1 - r0;
    const dg = g1 - g0;
    const db = b1 - b0;
    const lenSq = dr * dr + dg * dg + db * db;
    let u = lenSq > 0 ? ((r - r0) * dr + (g - g0) * dg + (b - b0) * db) / lenSq : 0;
    if (u < 0) u = 0;
    else if (u > 1) u = 1;
    const pr = r0 + dr * u - r;
    const pg = g0 + dg * u - g;
    const pb = b0 + db * u - b;
    const dist = pr * pr + pg * pg + pb * pb;
    if (dist < bestDist) {
      bestDist = dist;
      bestT = t0 + (t1 - t0) * u;
    }
  }
  return bestT;
}

function sampleAlpineRamp(t: number): [number, number, number, number] {
  if (t <= ALPINE_RAMP[0][0]) {
    return [ALPINE_RAMP[0][1], ALPINE_RAMP[0][2], ALPINE_RAMP[0][3], ALPINE_RAMP[0][4]];
  }
  for (let i = 0; i < ALPINE_RAMP.length - 1; i++) {
    const a = ALPINE_RAMP[i];
    const b = ALPINE_RAMP[i + 1];
    if (t <= b[0]) {
      const f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [
        Math.round(a[1] + (b[1] - a[1]) * f),
        Math.round(a[2] + (b[2] - a[2]) * f),
        Math.round(a[3] + (b[3] - a[3]) * f),
        a[4] + (b[4] - a[4]) * f,
      ];
    }
  }
  const last = ALPINE_RAMP[ALPINE_RAMP.length - 1];
  return [last[1], last[2], last[3], last[4]];
}

const RADAR_MAX_NATIVE_ZOOM = 7;

function createAlpineRadarLayer(tileUrlTemplate: string, initialOpacity: number): L.GridLayer {
  const AlpineGridLayer = L.GridLayer.extend({
    createTile(coords: L.Coords, done: L.DoneCallback) {
      const tile = document.createElement('canvas');
      const size = this.getTileSize();
      tile.width = size.x;
      tile.height = size.y;

      const z = coords.z;
      const srcZ = Math.min(z, RADAR_MAX_NATIVE_ZOOM);
      const scale = Math.pow(2, z - srcZ);
      const srcX = Math.floor(coords.x / scale);
      const srcY = Math.floor(coords.y / scale);
      const maxTile = Math.pow(2, srcZ);
      const wrappedX = ((srcX % maxTile) + maxTile) % maxTile;

      if (srcY < 0 || srcY >= maxTile) {
        setTimeout(() => done(undefined, tile), 0);
        return tile;
      }

      const url = tileUrlTemplate
        .replace('{z}', String(srcZ))
        .replace('{x}', String(wrappedX))
        .replace('{y}', String(srcY));

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const ctx = tile.getContext('2d');
          if (!ctx) {
            done(undefined, tile);
            return;
          }

          // Crop sub-region when zoomed past native max zoom 7
          const subW = img.width / scale;
          const subH = img.height / scale;
          const subX = (coords.x - srcX * scale) * subW;
          const subY = (coords.y - srcY * scale) * subH;

          // Draw raw RainViewer pixels to scratch canvas
          const scratch = document.createElement('canvas');
          scratch.width = size.x;
          scratch.height = size.y;
          const sctx = scratch.getContext('2d', { willReadFrequently: true });
          if (!sctx) {
            done(undefined, tile);
            return;
          }
          sctx.drawImage(img, subX, subY, subW, subH, 0, 0, size.x, size.y);

          const imgData = sctx.getImageData(0, 0, size.x, size.y);
          const d = imgData.data;
          for (let i = 0; i < d.length; i += 4) {
            const a = d[i + 3];
            if (a < 12) {
              d[i + 3] = 0;
              continue;
            }
            const t = classifyRainViewerPixel(d[i], d[i + 1], d[i + 2]);
            const [nr, ng, nb, na] = sampleAlpineRamp(t);
            d[i] = nr;
            d[i + 1] = ng;
            d[i + 2] = nb;
            d[i + 3] = Math.round(a * na);
          }
          sctx.putImageData(imgData, 0, 0);

          // Soft atmospheric anti-alias pass so precipitation looks smooth instead of pixelated
          ctx.filter = 'blur(0.75px)';
          ctx.drawImage(scratch, 0, 0);
          ctx.filter = 'none';
        } catch {
          // Ignore tainted canvas errors if any
        }
        done(undefined, tile);
      };
      img.onerror = () => {
        done(undefined, tile);
      };
      img.src = url;
      return tile;
    },
  });

  return new (AlpineGridLayer as unknown as new (opts: L.GridLayerOptions) => L.GridLayer)({
    opacity: initialOpacity,
    zIndex: 250,
    maxZoom: 19,
    tileSize: 256,
  });
}

interface RadarMapViewProps {
  leaderboard: ResortLeaderboardItem[];
  avalancheZones: AvalancheZone[];
  radarFrames: RadarFrame[];
  onSelectResort: (resortId: string) => void;
  onSelectCustomLocation: (loc: CustomLocationResult) => void;
}

export const RadarMapView: React.FC<RadarMapViewProps> = ({
  leaderboard,
  avalancheZones,
  radarFrames,
  onSelectResort,
  onSelectCustomLocation,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const resortLayerRef = useRef<L.LayerGroup | null>(null);
  const avyLayerRef = useRef<L.LayerGroup | null>(null);
  const customPinLayerRef = useRef<L.LayerGroup | null>(null);
  const radarLayersRef = useRef<Map<string, L.GridLayer>>(new Map());
  const onSelectResortRef = useRef(onSelectResort);
  onSelectResortRef.current = onSelectResort;
  const onSelectCustomRef = useRef(onSelectCustomLocation);
  onSelectCustomRef.current = onSelectCustomLocation;

  const { units } = useUnits();
  const unitsRef = useRef(units);
  unitsRef.current = units;
  const [metric, setMetric] = useState<MapMetric>('snow5d');
  const [showRadar, setShowRadar] = useState(true);
  const [showAvalanche, setShowAvalanche] = useState(true);
  const [pinDropMode, setPinDropMode] = useState(false);
  const pinDropModeRef = useRef(pinDropMode);
  pinDropModeRef.current = pinDropMode;
  const [playing, setPlaying] = useState(false);
  const [frameIdx, setFrameIdx] = useState(0);

  // Default to latest radar frame once loaded
  useEffect(() => {
    if (radarFrames.length > 0) {
      setFrameIdx(radarFrames.length - 1);
    }
  }, [radarFrames.length]);

  // Animate radar timeline
  useEffect(() => {
    if (!playing || radarFrames.length === 0) return;
    const id = setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % radarFrames.length);
    }, 650);
    return () => clearInterval(id);
  }, [playing, radarFrames.length]);

  // Initialize Leaflet map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [42.2, -110.5],
      zoom: 5,
      minZoom: 3,
      maxZoom: 19,
      zoomControl: true,
    });

    const cartoUrl = CARTO_API_KEY
      ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(
          CARTO_API_KEY
        )}`
      : 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';

    L.tileLayer(
      cartoUrl,
      {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a> | Radar: RainViewer | Avy: Avalanche.org',
        subdomains: 'abcd',
        maxZoom: 19,
      }
    ).addTo(map);

    avyLayerRef.current = L.layerGroup().addTo(map);
    resortLayerRef.current = L.layerGroup().addTo(map);
    customPinLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const dropForecastPin = async (latlng: L.LatLng) => {
      const group = customPinLayerRef.current;
      if (!group) return;
      group.clearLayers();

      const lat = Math.round(latlng.lat * 10000) / 10000;
      const lon = Math.round(latlng.lng * 10000) / 10000;

      const pinIcon = L.divIcon({
        className: 'custom-pin-marker',
        html: `<div style="width:18px;height:18px;border-radius:999px;background:#22d3ee;border:3px solid #020617;box-shadow:0 0 0 4px rgba(34,211,238,0.35),0 4px 12px rgba(0,0,0,0.6);transform:translate(-50%,-50%);"></div>`,
        iconSize: [0, 0],
        popupAnchor: [0, -12],
      });

      const marker = L.marker([lat, lon], { icon: pinIcon }).addTo(group);

      const renderPopup = (elevFt: number | null) => {
        const popupEl = document.createElement('div');
        popupEl.style.minWidth = '210px';
        const elevLabel =
          elevFt !== null
            ? formatElevation(elevFt, unitsRef.current)
            : 'Looking up elevation...';

        popupEl.innerHTML = `
          <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:#22d3ee;font-weight:700">Forecast Anywhere Pin</div>
          <div style="font-size:13px;font-weight:800;color:#fff;margin-top:2px;font-family:'JetBrains Mono',monospace">${lat.toFixed(3)}°, ${lon.toFixed(3)}°</div>
          <div style="font-size:11px;color:#cbd5e1;margin-top:4px">DEM Elevation: <strong style="color:#38bdf8">${elevLabel}</strong></div>
        `;

        if (elevFt !== null) {
          const btn = document.createElement('button');
          btn.textContent = 'Forecast This Peak →';
          btn.style.cssText =
            'margin-top:10px;width:100%;padding:9px 12px;border-radius:10px;background:#22d3ee;color:#020617;font-weight:800;font-size:12.5px;border:none;cursor:pointer;';
          btn.onclick = () => {
            onSelectCustomRef.current({
              id: `pin-${lat.toFixed(3)}-${lon.toFixed(3)}`,
              name: `Pin ${lat.toFixed(2)}°, ${lon.toFixed(2)}°`,
              country: 'Custom',
              countryCode: 'US',
              lat,
              lon,
              elevationFt: elevFt,
            });
          };
          popupEl.appendChild(btn);
        }
        marker.bindPopup(popupEl, { maxWidth: 250 }).openPopup();
      };

      renderPopup(null);
      try {
        const elevFt = await getPointElevation(lat, lon);
        renderPopup(elevFt);
      } catch {
        renderPopup(8000);
      }
    };

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (pinDropModeRef.current) {
        dropForecastPin(e.latlng);
      }
    });
    map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      dropForecastPin(e.latlng);
    });

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      radarLayersRef.current.clear();
      avyLayerRef.current = null;
      resortLayerRef.current = null;
      customPinLayerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update Radar Tile Overlay (cached layers per frame for flicker-free animation + maxNativeZoom: 7)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const cache = radarLayersRef.current;
    const validUrls = new Set(radarFrames.map((f) => f.tileUrl));

    // Remove stale layers from previous radar frame lists
    for (const [url, layer] of cache.entries()) {
      if (!validUrls.has(url)) {
        map.removeLayer(layer);
        cache.delete(url);
      }
    }

    if (!showRadar || radarFrames.length === 0) {
      for (const layer of cache.values()) {
        layer.setOpacity(0);
      }
      return;
    }

    const activeFrameUrl = radarFrames[frameIdx]?.tileUrl;
    if (!activeFrameUrl) return;

    // Ensure active layer exists (and next frame is pre-warmed when playing)
    const urlsToEnsure = [activeFrameUrl];
    if (playing && radarFrames.length > 1) {
      const nextUrl = radarFrames[(frameIdx + 1) % radarFrames.length]?.tileUrl;
      if (nextUrl) urlsToEnsure.push(nextUrl);
    }

    for (const url of urlsToEnsure) {
      if (!cache.has(url)) {
        const layer = createAlpineRadarLayer(url, 0);
        layer.addTo(map);
        cache.set(url, layer);
      }
    }

    for (const [url, layer] of cache.entries()) {
      layer.setOpacity(url === activeFrameUrl ? 0.78 : 0);
    }
  }, [showRadar, frameIdx, radarFrames, playing]);

  // Update Avalanche GeoJSON Layer
  useEffect(() => {
    const group = avyLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showAvalanche) return;

    for (const z of avalancheZones) {
      if (!z.geometry) continue;
      try {
        const geo = L.geoJSON(z.geometry as GeoJSON.GeoJsonObject, {
          style: {
            color: z.color || '#64748b',
            weight: 1.5,
            fillColor: z.color || '#64748b',
            fillOpacity: z.dangerLevel >= 3 ? 0.36 : 0.22,
          },
        });
        geo.bindPopup(`
          <div style="min-width:210px">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#94a3b8;font-weight:700">${z.center}</div>
            <div style="font-size:14px;font-weight:700;color:#fff;margin-top:2px">${z.name}</div>
            <div style="display:inline-block;margin-top:6px;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:700;text-transform:uppercase;background:${z.color};color:#0f172a">
              ${z.danger}
            </div>
            <p style="font-size:12px;color:#cbd5e1;margin-top:8px;line-height:1.4">${z.travelAdvice || 'Check official avalanche forecast before entering backcountry terrain.'}</p>
            <a href="${z.link}" target="_blank" rel="noreferrer" style="display:inline-block;margin-top:6px;font-size:12px;color:#38bdf8;font-weight:600">
              Official Forecast →
            </a>
          </div>
        `);
        geo.addTo(group);
      } catch {
        // skip malformed geometry
      }
    }
  }, [showAvalanche, avalancheZones]);

  // Update Resort Snow Markers
  useEffect(() => {
    const group = resortLayerRef.current;
    if (!group) return;
    group.clearLayers();

    for (const item of leaderboard) {
      const val =
        metric === 'snow24h'
          ? item.snow24hIn
          : metric === 'snow10d'
          ? item.snow10dIn
          : metric === 'snotelDepth'
          ? item.snotelDepthIn ?? 0
          : item.snow5dIn;

      const labelText =
        metric === 'snotelDepth' && item.snotelDepthIn === null
          ? '—'
          : formatSnow(val, units, true);

      const bg =
        metric === 'snotelDepth'
          ? val >= 40
            ? '#6366f1'
            : val >= 20
            ? '#0ea5e9'
            : '#334155'
          : snowHeatColor(metric === 'snow24h' ? val * 2.5 : val);

      const safeName = item.resort.name.replace(/"/g, '&quot;');
      const icon = L.divIcon({
        className: 'snow-pill-marker',
        html: `<div title="${safeName}: ${labelText}" style="
          display:inline-flex;align-items:center;gap:4px;
          background:${bg};color:#fff;font-weight:800;font-size:11px;
          padding:3px 7px;border-radius:999px;border:1.5px solid rgba(255,255,255,0.65);
          box-shadow:0 4px 12px rgba(0,0,0,0.55);white-space:nowrap;cursor:pointer;
          font-family:'JetBrains Mono',monospace;transform:translate(-50%,-50%);
        ">${labelText}</div>`,
        iconSize: [0, 0],
        popupAnchor: [0, -14],
      });

      const marker = L.marker([item.resort.lat, item.resort.lon], { icon });

      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '210px';
      popupEl.innerHTML = `
        <div style="font-size:14px;font-weight:800;color:#fff">${item.resort.name}, ${item.resort.state}</div>
        <div style="font-size:11px;color:#94a3b8;margin-bottom:8px">${formatElevation(item.resort.midElevationFt, units)} mid · ${item.resort.pass}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;text-align:center;background:#020617;padding:8px;border-radius:8px;font-family:'JetBrains Mono',monospace">
          <div><div style="font-size:10px;color:#64748b">24h</div><div style="font-size:13px;font-weight:700;color:#7dd3fc">${formatSnow(item.snow24hIn, units, true)}</div></div>
          <div><div style="font-size:10px;color:#64748b">5-Day</div><div style="font-size:13px;font-weight:800;color:#22d3ee">${formatSnow(item.snow5dIn, units, true)}</div></div>
          <div><div style="font-size:10px;color:#64748b">10-Day</div><div style="font-size:13px;font-weight:700;color:#cbd5e1">${formatSnow(item.snow10dIn, units, true)}</div></div>
        </div>
        <div style="margin-top:8px;font-size:11px;color:#cbd5e1">
          Quality: <strong>${item.powderQuality.label}</strong> (${item.powderQuality.avgSlr}:1)
        </div>
      `;

      const btn = document.createElement('button');
      btn.textContent = 'Open Full Forecast →';
      btn.style.cssText =
        'margin-top:10px;width:100%;padding:10px 12px;border-radius:10px;background:#0ea5e9;color:#020617;font-weight:700;font-size:13px;border:none;cursor:pointer;';
      btn.onclick = () => onSelectResortRef.current(item.resort.id);
      popupEl.appendChild(btn);

      marker.bindPopup(popupEl, { maxWidth: 260 });
      marker.addTo(group);
    }
  }, [leaderboard, metric, units]);

  const activeFrame = radarFrames[frameIdx];

  const jumpToRegion = (center: [number, number], zoom: number) => {
    mapRef.current?.flyTo(center, zoom, { duration: 0.9 });
  };

  return (
    <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-3 sm:space-y-4">
      {/* Map Control Bar */}
      <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center justify-between gap-2.5 sm:gap-3 bg-slate-900/85 border border-slate-800 rounded-2xl p-2.5 sm:p-3.5">
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar scroll-touch">
          <span className="hidden sm:flex text-xs font-semibold uppercase tracking-wider text-slate-400 items-center gap-1.5 mr-1 shrink-0">
            <Layers className="w-3.5 h-3.5 text-sky-400" /> Map Pins:
          </span>
          {(
            [
              { id: 'snow24h', label: '24h Snow' },
              { id: 'snow5d', label: '5-Day Snow' },
              { id: 'snow10d', label: '10-Day Snow' },
              { id: 'snotelDepth', label: 'SNOTEL Base' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              onClick={() => setMetric(m.id)}
              className={`px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition cursor-pointer shrink-0 ${
                metric === m.id
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
          <div className="grid grid-cols-4 sm:flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-xl p-1">
            {(
              [
                { label: 'US West', center: [42.2, -110.5] as [number, number], zoom: 5 },
                { label: 'Northeast', center: [44.0, -72.1] as [number, number], zoom: 7 },
                { label: 'Europe', center: [46.2, 8.8] as [number, number], zoom: 6 },
                { label: 'Japan', center: [39.5, 139.5] as [number, number], zoom: 5 },
              ] as const
            ).map((preset) => (
              <button
                key={preset.label}
                onClick={() => jumpToRegion(preset.center, preset.zoom)}
                className="px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 active:bg-slate-800 transition cursor-pointer text-center"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 sm:flex items-center gap-2">
            <button
              onClick={() => setPinDropMode((v) => !v)}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                pinDropMode
                  ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-sm'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
              title="Tap anywhere on the map (or right-click) to forecast any peak or backcountry coordinate"
            >
              <Crosshair className="w-3.5 h-3.5" />
              {pinDropMode ? 'Tap Map to Pin' : 'Pin Anywhere'}
            </button>

            <button
              onClick={() => setShowRadar((v) => !v)}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                showRadar
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              Live Radar
            </button>

            <button
              onClick={() => setShowAvalanche((v) => !v)}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                showAvalanche
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Avy ({avalancheZones.length})
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Map Canvas — isolated stacking context so Leaflet panes stay below navbar/modals */}
      <div className={`relative isolate z-0 rounded-2xl overflow-hidden border shadow-2xl ${pinDropMode ? 'border-cyan-400/70' : 'border-slate-800'}`}>
        <div
          ref={mapContainerRef}
          className={`w-full h-[calc(100dvh-310px)] min-h-[360px] sm:h-[620px] ${pinDropMode ? 'cursor-crosshair' : ''}`}
        />
        {pinDropMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[650] px-3.5 py-1.5 rounded-full bg-slate-950/90 border border-cyan-400/50 text-cyan-200 text-xs font-semibold shadow-lg pointer-events-none whitespace-nowrap">
            Click anywhere on the map to forecast that peak &amp; elevation
          </div>
        )}

        {/* Radar Playback Bar */}
        {showRadar && radarFrames.length > 0 && (
          <div className="absolute bottom-7 left-3 right-3 sm:bottom-6 sm:left-4 sm:right-auto sm:w-96 z-[650] bg-slate-950/92 backdrop-blur-md border border-slate-700 rounded-xl p-2.5 sm:p-3 flex items-center gap-2.5 sm:gap-3 shadow-xl">
            <button
              onClick={() => setPlaying((p) => !p)}
              className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg bg-sky-500 text-slate-950 flex items-center justify-center shrink-0 hover:bg-sky-400 cursor-pointer"
              title={playing ? 'Pause radar' : 'Play radar loop'}
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-[11px] font-mono-num mb-1">
                <span className="text-sky-300 font-semibold">Live Precip Radar</span>
                <span className="text-slate-300">
                  {activeFrame
                    ? new Date(activeFrame.time * 1000).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : ''}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0, radarFrames.length - 1)}
                value={frameIdx}
                onChange={(e) => {
                  setPlaying(false);
                  setFrameIdx(Number(e.target.value));
                }}
                className="w-full accent-sky-400"
              />
              <div className="flex items-center gap-1.5 mt-1 text-[9.5px] text-slate-400 font-mono-num">
                <span>Light</span>
                <div className="flex-1 h-1.5 rounded-full bg-gradient-to-r from-sky-300/60 via-blue-500 via-65% via-indigo-500 to-fuchsia-400" />
                <span>Heavy</span>
              </div>
            </div>
          </div>
        )}

        {/* Desktop Snow Legend */}
        <div className="hidden sm:flex absolute top-4 right-4 z-[650] bg-slate-950/85 backdrop-blur-md border border-slate-700 rounded-xl px-3 py-2 items-center gap-2.5 text-[11px]">
          <Snowflake className="w-3.5 h-3.5 text-sky-400" />
          {units === 'metric' ? (
            <>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#334155]" /> &lt;5cm</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#0284c7]" /> 5–15cm</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#0ea5e9]" /> 15–30cm</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#38bdf8]" /> 30–60cm</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#c084fc]" /> 60cm+</span>
            </>
          ) : (
            <>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#334155]" /> &lt;2&quot;</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#0284c7]" /> 2–6&quot;</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#0ea5e9]" /> 6–12&quot;</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#38bdf8]" /> 12–24&quot;</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#c084fc]" /> 24&quot;+</span>
            </>
          )}
        </div>
      </div>

      {/* Compact Mobile Snow Legend */}
      <div className="flex sm:hidden items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-2 text-[10.5px] font-mono-num text-slate-300">
        <Snowflake className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        {units === 'metric' ? (
          <>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#334155]" />&lt;5cm</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#0284c7]" />5–15</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#0ea5e9]" />15–30</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#38bdf8]" />30–60</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#c084fc]" />60+</span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#334155]" />&lt;2&quot;</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#0284c7]" />2–6&quot;</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#0ea5e9]" />6–12&quot;</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#38bdf8]" />12–24&quot;</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#c084fc]" />24&quot;+</span>
          </>
        )}
      </div>
    </div>
  );
};
