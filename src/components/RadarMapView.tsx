import { darkCanvas } from '../utils/basemap.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { FeatureCollection, Geometry } from 'geojson';
import {
  Box,
  CloudSnow,
  Crosshair,
  Layers,
  Map as MapIcon,
  Mountain,
  Pause,
  Play,
  Radio,
  ShieldAlert,
  Snowflake,
  Triangle,
} from 'lucide-react';
import type {
  AvalancheZone,
  CustomLocationResult,
  RadarFrame,
  ResortLeaderboardItem,
} from '../../shared/types.ts';
import { getPointElevation } from '../api.ts';
import { html, webLink } from '../utils/html.ts';
import { formatClock, formatElevation, formatSnow, snowHeatColor } from '../utils/weather.ts';
import { currentRating } from '../utils/avalanche.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import { ensureMapProtocols } from '../utils/mapProtocols.ts';
import { useExpiredCount } from '../utils/useExpiredCount.ts';
import { MapLayerNotice, useFailedLayers } from './MapLayerNotice.tsx';

type MapMetric = 'report24h' | 'report7d' | 'snow24h' | 'snow5d' | 'snow10d' | 'snow15d' | 'snotelDepth';
function pinAmount(item: ResortLeaderboardItem, metric: MapMetric) {
  switch (metric) {
    case 'report24h': return item.timeline.report?.totals[1] ?? null;
    case 'report7d': return item.timeline.report?.totals[7] ?? null;
    case 'snow24h': return item.snow24hIn;
    case 'snow5d': return item.snow5dIn;
    case 'snow10d': return item.snow10dIn;
    case 'snow15d': return item.snow15dIn;
    case 'snotelDepth': return item.snotelDepthIn;
  }
}
type BasemapStyle = 'dark' | 'satellite' | 'topo';
type WpcDay = 1 | 2 | 3;

const WPC_LAYER_BY_DAY: Record<WpcDay, number> = {
  1: 1, // Day 1 probability of >= 4" snow
  2: 6, // Day 2 probability of >= 4" snow
  3: 11, // Day 3 probability of >= 4" snow
};

function buildWpcTileUrl(day: WpcDay): string {
  const layerId = WPC_LAYER_BY_DAY[day];
  return `https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_prob_winter_precip/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&layers=show:${layerId}&f=image`;
}

const NOHRSC_SNOW_DEPTH_URL =
  'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&layers=show:0&f=image';

function buildInitialMapStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      'base-dark': darkCanvas('Base'),
      'base-satellite': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 18,
        attribution: '&copy; Esri World Imagery',
      },
      'base-labels': darkCanvas('Reference'),
      'base-topo': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 18,
        attribution: '&copy; Esri World Topo',
      },
      'aws-terrarium': {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 14,
        encoding: 'terrarium',
      },
      'slope-angle': {
        type: 'raster',
        tiles: ['slope-angle://{z}/{x}/{y}'],
        tileSize: 256,
        minzoom: 8,
        maxzoom: 16,
      },
      'ski-pistes': {
        type: 'raster',
        tiles: ['https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png'],
        tileSize: 256,
        minzoom: 9,
        maxzoom: 18,
        attribution: '&copy; OpenSnowMap',
      },
      'nohrsc-depth': {
        type: 'raster',
        tiles: [NOHRSC_SNOW_DEPTH_URL],
        tileSize: 256,
        maxzoom: 14,
        attribution: 'NOAA NOHRSC',
      },
      'wpc-snow-day1': {
        type: 'raster',
        tiles: [buildWpcTileUrl(1)],
        tileSize: 256,
        maxzoom: 12,
        attribution: 'NOAA WPC',
      },
      'wpc-snow-day2': {
        type: 'raster',
        tiles: [buildWpcTileUrl(2)],
        tileSize: 256,
        maxzoom: 12,
      },
      'wpc-snow-day3': {
        type: 'raster',
        tiles: [buildWpcTileUrl(3)],
        tileSize: 256,
        maxzoom: 12,
      },
      'avalanche-zones': {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      },
      'forecast-heatmap-pts': {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      },
    },
    layers: [
      { id: 'layer-base-dark', type: 'raster', source: 'base-dark', layout: { visibility: 'visible' } },
      { id: 'layer-base-satellite', type: 'raster', source: 'base-satellite', layout: { visibility: 'none' } },
      { id: 'layer-base-topo', type: 'raster', source: 'base-topo', layout: { visibility: 'none' } },
      {
        id: 'layer-hillshade',
        type: 'hillshade',
        source: 'aws-terrarium',
        layout: { visibility: 'visible' },
        paint: {
          'hillshade-shadow-color': '#020617',
          'hillshade-highlight-color': '#38bdf8',
          'hillshade-exaggeration': 0.25,
        },
      },
      {
        id: 'layer-forecast-heatmap',
        type: 'heatmap',
        source: 'forecast-heatmap-pts',
        layout: { visibility: 'none' },
        paint: {
          'heatmap-weight': ['interpolate', ['linear'], ['get', 'snowNorm'], 0, 0, 0.2, 0.35, 0.6, 0.75, 1, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 2, 0.85, 7, 1.4, 11, 1.7],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 2, 26, 5, 48, 8, 72, 11, 95],
          'heatmap-opacity': 0.62,
          'heatmap-color': [
            'interpolate',
            ['linear'],
            ['heatmap-density'],
            0, 'rgba(14,165,233,0)',
            0.18, 'rgba(56,189,248,0.38)',
            0.42, 'rgba(14,165,233,0.68)',
            0.65, 'rgba(99,102,241,0.82)',
            0.84, 'rgba(168,85,247,0.9)',
            1, 'rgba(244,114,182,0.95)',
          ],
        },
      },
      {
        id: 'layer-nohrsc-depth',
        type: 'raster',
        source: 'nohrsc-depth',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.65 },
      },
      {
        id: 'layer-wpc-day1',
        type: 'raster',
        source: 'wpc-snow-day1',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.68 },
      },
      {
        id: 'layer-wpc-day2',
        type: 'raster',
        source: 'wpc-snow-day2',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.68 },
      },
      {
        id: 'layer-wpc-day3',
        type: 'raster',
        source: 'wpc-snow-day3',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.68 },
      },
      {
        id: 'layer-slope-angle',
        type: 'raster',
        source: 'slope-angle',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.72 },
      },
      {
        id: 'layer-avy-fill',
        type: 'fill',
        source: 'avalanche-zones',
        layout: { visibility: 'visible' },
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['case', ['>=', ['get', 'dangerLevel'], 3], 0.36, 0.22],
        },
      },
      {
        id: 'layer-avy-line',
        type: 'line',
        source: 'avalanche-zones',
        layout: { visibility: 'visible' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 1.5,
          'line-opacity': 0.85,
        },
      },
      {
        id: 'layer-ski-pistes',
        type: 'raster',
        source: 'ski-pistes',
        layout: { visibility: 'visible' },
        paint: { 'raster-opacity': 0.9 },
      },
      {
        id: 'layer-base-labels',
        type: 'raster',
        source: 'base-labels',
        layout: { visibility: 'visible' },
        paint: { 'raster-opacity': 0.9 },
      },
    ],
  };
}

interface RadarMapViewProps {
  leaderboard: ResortLeaderboardItem[];
  avalancheZones: AvalancheZone[];
  avalancheProblem: string | null;
  radarFrames: RadarFrame[];
  radarFailed: boolean;
  onSelectResort: (resortId: string) => void;
  onSelectCustomLocation: (loc: CustomLocationResult) => void;
}

export const RadarMapView: React.FC<RadarMapViewProps> = ({
  leaderboard,
  avalancheZones,
  avalancheProblem,
  radarFrames,
  radarFailed,
  onSelectResort,
  onSelectCustomLocation,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const resortMarkersRef = useRef<maplibregl.Marker[]>([]);
  const customPinMarkerRef = useRef<maplibregl.Marker | null>(null);
  const radarLayerIdsRef = useRef<Map<string, string>>(new Map());
  const onSelectResortRef = useRef(onSelectResort);
  onSelectResortRef.current = onSelectResort;
  const onSelectCustomRef = useRef(onSelectCustomLocation);
  onSelectCustomRef.current = onSelectCustomLocation;

  const { units } = useUnits();
  const unitsRef = useRef(units);
  unitsRef.current = units;

  const [metric, setMetric] = useState<MapMetric>('snow5d');
  const isForecast = metric.startsWith('snow');
  const [basemap, setBasemap] = useState<BasemapStyle>('dark');
  const [terrain3d, setTerrain3d] = useState(false);
  const [showRadar, setShowRadar] = useState(true);
  const [showForecastSnow, setShowForecastSnow] = useState(false);
  const [wpcDay, setWpcDay] = useState<WpcDay>(1);
  const [showSnowDepth, setShowSnowDepth] = useState(false);
  const [showPistes, setShowPistes] = useState(true);
  const [showSlopeAngle, setShowSlopeAngle] = useState(false);
  const [showAvalanche, setShowAvalanche] = useState(true);
  const [pinDropMode, setPinDropMode] = useState(false);
  const pinDropModeRef = useRef(pinDropMode);
  pinDropModeRef.current = pinDropMode;
  const [playing, setPlaying] = useState(false);
  const [frameIdx, setFrameIdx] = useState(0);
  const [mapReady, setMapReady] = useState(false);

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
    }, 700);
    return () => clearInterval(id);
  }, [playing, radarFrames.length]);

  // Build Avalanche GeoJSON FeatureCollection
  const expiredCount = useExpiredCount(avalancheZones);
  const avyGeoJson = useMemo<FeatureCollection>(() => {
    const features = avalancheZones
      .filter((z) => Boolean(z.geometry))
      .map((z) => {
        const rating = currentRating(z, z.endDate);
        return {
          type: 'Feature' as const,
          properties: {
            id: z.id,
            name: z.name,
            center: z.center,
            danger: rating.label,
            dangerLevel: rating.level,
            color: rating.color,
            textColor: rating.textColor,
            dates: z.endDate ? `${rating.expired ? 'Expired' : 'Expires'} ${formatClock(z.endDate)}` : '',
            travelAdvice: (!rating.expired && z.travelAdvice) || '',
            link: z.link,
          },
          geometry: z.geometry as Geometry,
        };
      });
    return { type: 'FeatureCollection', features };
  }, [avalancheZones, expiredCount]);

  // Build global Forecast Snow Heatmap points
  const heatmapGeoJson = useMemo(() => {
    const maxScale =
      metric === 'snow24h' || metric === 'report24h'
        ? 10
        : metric === 'snow5d' || metric === 'report7d'
        ? 24
        : metric === 'snow10d'
        ? 36
        : metric === 'snow15d'
        ? 48
        : 60;

    const features = leaderboard.map((item) => {
      const val = pinAmount(item, metric) ?? 0;
      return {
        type: 'Feature' as const,
        properties: {
          snowNorm: Math.min(1, Math.max(0, val / maxScale)),
        },
        geometry: {
          type: 'Point' as const,
          coordinates: [item.resort.lon, item.resort.lat],
        },
      };
    });
    return { type: 'FeatureCollection' as const, features };
  }, [leaderboard, metric]);

  // Initialize MapLibre GL map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    ensureMapProtocols();

    const map = new maplibregl.Map({
      container,
      style: buildInitialMapStyle(),
      center: [-110.5, 42.2],
      zoom: 4.5,
      minZoom: 2,
      maxZoom: 18,
      pitch: 0,
      maxPitch: 75,
    });

    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      'top-left'
    );

    const dropForecastPin = async (lngLat: maplibregl.LngLat) => {
      customPinMarkerRef.current?.remove();

      const lat = Math.round(lngLat.lat * 10000) / 10000;
      const lon = Math.round(lngLat.lng * 10000) / 10000;

      const el = document.createElement('div');
      el.style.cssText =
        'width:18px;height:18px;border-radius:999px;background:#22d3ee;border:3px solid #020617;box-shadow:0 0 0 5px rgba(34,211,238,0.35),0 4px 12px rgba(0,0,0,0.65);cursor:pointer;';

      const popup = new maplibregl.Popup({ offset: 14, maxWidth: '250px' });
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([lon, lat])
        .setPopup(popup)
        .addTo(map);
      customPinMarkerRef.current = marker;

      const renderPopup = (elevFt: number | null, failed = false) => {
        const box = document.createElement('div');
        box.style.minWidth = '200px';
        const elevLabel =
          elevFt !== null
            ? formatElevation(elevFt, unitsRef.current)
            : failed
            ? 'could not be loaded'
            : 'looking up...';

        box.innerHTML = `
          <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:#22d3ee;font-weight:700">Forecast Anywhere Pin</div>
          <div style="font-size:13px;font-weight:800;color:#fff;margin-top:2px;font-family:'JetBrains Mono',monospace">${lat.toFixed(3)}°, ${lon.toFixed(3)}°</div>
          <div style="font-size:11px;color:#cbd5e1;margin-top:4px">DEM Elevation: <strong style="color:#38bdf8">${elevLabel}</strong></div>
        `;

        if (elevFt !== null || failed) {
          const btn = document.createElement('button');
          btn.textContent = 'Forecast This Peak →';
          btn.style.cssText =
            'margin-top:10px;width:100%;padding:9px 12px;border-radius:10px;background:#22d3ee;color:#020617;font-weight:800;font-size:12.5px;border:none;cursor:pointer;';
          btn.onclick = () => {
            onSelectCustomRef.current({
              id: `pin-${lat.toFixed(3)}-${lon.toFixed(3)}`,
              name: `Pin ${lat.toFixed(2)}°, ${lon.toFixed(2)}°`,
              country: 'Custom',
              countryCode: '',
              lat,
              lon,
              elevationFt: elevFt,
            });
          };
          box.appendChild(btn);
        }
        popup.setDOMContent(box);
        if (!popup.isOpen()) marker.togglePopup();
      };

      renderPopup(null);
      try {
        const elevFt = await getPointElevation(lat, lon);
        renderPopup(elevFt);
      } catch {
        // The forecast looks the elevation up again.
        renderPopup(null, true);
      }
    };

    map.on('load', () => {
      mapLoadedRef.current = true;
      setMapReady(true);
    });

    // Click avalanche zone popup (unless in pin-drop mode)
    map.on('click', 'layer-avy-fill', (e) => {
      if (pinDropModeRef.current) return;
      const feat = e.features?.[0];
      if (!feat?.properties) return;
      const p = feat.properties as Record<string, string | number>;
      const content = html`
        <div style="min-width:210px">
          <div style="font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:#94a3b8;font-weight:700">${p.center}</div>
          <div style="font-size:14px;font-weight:700;color:#fff;margin-top:2px">${p.name}</div>
          <div style="display:inline-block;margin-top:6px;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:800;text-transform:uppercase;background:${p.color};color:${p.textColor}">
            ${p.danger}
          </div>
          <div style="font-size:11px;color:#94a3b8;margin-top:4px">${p.dates}</div>
          <p style="font-size:11.5px;color:#cbd5e1;margin-top:8px;line-height:1.4">${String(p.travelAdvice || 'Check official avalanche forecast before entering backcountry terrain.').slice(0, 220)}</p>
          <a href="${webLink(p.link)}" target="_blank" rel="noreferrer" style="display:inline-block;margin-top:6px;font-size:12px;color:#38bdf8;font-weight:600">
            Official Bulletin →
          </a>
        </div>
      `;
      new maplibregl.Popup({ maxWidth: '280px' })
        .setLngLat(e.lngLat)
        .setHTML(content)
        .addTo(map);
    });

    map.on('mouseenter', 'layer-avy-fill', () => {
      if (!pinDropModeRef.current) map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'layer-avy-fill', () => {
      map.getCanvas().style.cursor = pinDropModeRef.current ? 'crosshair' : '';
    });

    map.on('click', (e) => {
      if (pinDropModeRef.current) {
        dropForecastPin(e.lngLat);
      }
    });

    map.on('contextmenu', (e) => {
      e.preventDefault();
      dropForecastPin(e.lngLat);
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      resortMarkersRef.current.forEach((m) => m.remove());
      resortMarkersRef.current = [];
      customPinMarkerRef.current?.remove();
      radarLayerIdsRef.current.clear();
      mapLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync Basemap Style
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setLayoutProperty('layer-base-dark', 'visibility', basemap === 'dark' ? 'visible' : 'none');
    map.setLayoutProperty('layer-base-satellite', 'visibility', basemap === 'satellite' ? 'visible' : 'none');
    map.setLayoutProperty('layer-base-topo', 'visibility', basemap === 'topo' ? 'visible' : 'none');
    map.setLayoutProperty('layer-base-labels', 'visibility', basemap !== 'topo' ? 'visible' : 'none');
    map.setLayoutProperty('layer-hillshade', 'visibility', basemap === 'dark' ? 'visible' : 'none');
  }, [basemap, mapReady]);

  // Sync 3D Terrain
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (terrain3d) {
      map.setTerrain({ source: 'aws-terrarium', exaggeration: 1.35 });
      if (map.getPitch() < 30) {
        map.easeTo({ pitch: 56, duration: 750 });
      }
    } else {
      map.setTerrain(null);
      if (map.getPitch() > 0) {
        map.easeTo({ pitch: 0, bearing: 0, duration: 550 });
      }
    }
  }, [terrain3d, mapReady]);

  // Sync Overlays Visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setLayoutProperty('layer-forecast-heatmap', 'visibility', showForecastSnow ? 'visible' : 'none');
    map.setLayoutProperty('layer-wpc-day1', 'visibility', showForecastSnow && isForecast && wpcDay === 1 ? 'visible' : 'none');
    map.setLayoutProperty('layer-wpc-day2', 'visibility', showForecastSnow && isForecast && wpcDay === 2 ? 'visible' : 'none');
    map.setLayoutProperty('layer-wpc-day3', 'visibility', showForecastSnow && isForecast && wpcDay === 3 ? 'visible' : 'none');
    map.setLayoutProperty('layer-nohrsc-depth', 'visibility', showSnowDepth ? 'visible' : 'none');
    map.setLayoutProperty('layer-ski-pistes', 'visibility', showPistes ? 'visible' : 'none');
    map.setLayoutProperty('layer-slope-angle', 'visibility', showSlopeAngle ? 'visible' : 'none');
    map.setLayoutProperty('layer-avy-fill', 'visibility', showAvalanche ? 'visible' : 'none');
    map.setLayoutProperty('layer-avy-line', 'visibility', showAvalanche ? 'visible' : 'none');
  }, [
    showForecastSnow,
    isForecast,
    wpcDay,
    showSnowDepth,
    showPistes,
    showSlopeAngle,
    showAvalanche,
    mapReady,
  ]);

  // Sync Avalanche GeoJSON source
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('avalanche-zones') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(avyGeoJson);
  }, [avyGeoJson, mapReady]);

  // Sync Forecast Heatmap GeoJSON source
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('forecast-heatmap-pts') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(heatmapGeoJson);
  }, [heatmapGeoJson, mapReady]);

  // Sync Pin-drop cursor
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.getCanvas().style.cursor = pinDropMode ? 'crosshair' : '';
  }, [pinDropMode, mapReady]);

  // Sync Animated Radar Layers via alpine-radar:// protocol
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const cache = radarLayerIdsRef.current;
    const validUrls = new Set(radarFrames.map((f) => f.tileUrl));

    for (const [url, layerId] of cache.entries()) {
      if (!validUrls.has(url)) {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(layerId)) map.removeSource(layerId);
        cache.delete(url);
      }
    }

    if (!showRadar || radarFrames.length === 0) {
      for (const layerId of cache.values()) {
        if (map.getLayer(layerId)) {
          map.setPaintProperty(layerId, 'raster-opacity', 0);
        }
      }
      return;
    }

    const activeUrl = radarFrames[frameIdx]?.tileUrl;
    if (!activeUrl) return;

    const urlsToEnsure = [activeUrl];
    if (playing && radarFrames.length > 1) {
      const nextUrl = radarFrames[(frameIdx + 1) % radarFrames.length]?.tileUrl;
      if (nextUrl) urlsToEnsure.push(nextUrl);
    }

    for (const url of urlsToEnsure) {
      if (!cache.has(url)) {
        const id = `radar-frame-${cache.size}-${Date.now()}`;
        map.addSource(id, {
          type: 'raster',
          tiles: [`alpine-radar://{z}/{x}/{y}?tpl=${encodeURIComponent(url)}`],
          tileSize: 256,
          maxzoom: 16,
        });
        map.addLayer(
          {
            id,
            type: 'raster',
            source: id,
            paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 },
          },
          'layer-avy-fill'
        );
        cache.set(url, id);
      }
    }

    for (const [url, layerId] of cache.entries()) {
      if (map.getLayer(layerId)) {
        map.setPaintProperty(layerId, 'raster-opacity', url === activeUrl ? 0.8 : 0);
      }
    }
  }, [showRadar, frameIdx, radarFrames, playing, mapReady]);

  // Sync Resort Snow Pill Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    resortMarkersRef.current.forEach((m) => m.remove());
    resortMarkersRef.current = [];

    for (const item of leaderboard) {
      const val = pinAmount(item, metric) ?? 0;

      const labelText =
        pinAmount(item, metric) === null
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

      const el = document.createElement('div');
      el.title = `${item.resort.name}: ${labelText}`;
      el.style.cssText = `
        display:inline-flex;align-items:center;gap:4px;
        background:${bg};color:#fff;font-weight:800;font-size:11px;
        padding:3px 7px;border-radius:999px;border:1.5px solid rgba(255,255,255,0.7);
        box-shadow:0 4px 12px rgba(0,0,0,0.55);white-space:nowrap;cursor:pointer;
        font-family:'JetBrains Mono',monospace;
      `;
      el.textContent = labelText;

      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '215px';
      popupEl.innerHTML = `
        <div style="font-size:14px;font-weight:800;color:#fff">${item.resort.name}, ${item.resort.state}</div>
        <div style="font-size:11px;color:#94a3b8;margin-bottom:8px">${formatElevation(item.resort.midElevationFt, units)} mid · ${item.resort.pass}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;text-align:center;background:#020617;padding:8px;border-radius:8px;font-family:'JetBrains Mono',monospace">
          <div><div style="font-size:10px;color:#8391a7">Next 24h</div><div style="font-size:13px;font-weight:700;color:#7dd3fc">${formatSnow(item.snow24hIn, units, true)}</div></div>
          <div><div style="font-size:10px;color:#8391a7">5-Day</div><div style="font-size:13px;font-weight:800;color:#22d3ee">${formatSnow(item.snow5dIn, units, true)}</div></div>
          <div><div style="font-size:10px;color:#8391a7">15-Day</div><div style="font-size:13px;font-weight:700;color:#fbbf24">${formatSnow(item.snow15dIn, units, true)}</div></div>
        </div>
        ${
          item.powderQuality
            ? `<div style="margin-top:8px;font-size:11px;color:#cbd5e1">Quality: <strong>${item.powderQuality.label}</strong> (${item.powderQuality.avgSlr}:1)</div>`
            : ''
        }
      `;

      if (metric === 'report24h' || metric === 'report7d') {
        const source = document.createElement('p');
        source.style.cssText = 'color:#7dd3fc;font-size:12px;margin-top:6px';
        source.textContent = [metric === 'report24h' ? 'Past 24h' : 'Past 7d', labelText,
          item.timeline.report?.source, item.timeline.last24hTimestamp].join(' · ');
        popupEl.appendChild(source);
      }
      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:grid;grid-template-columns:1fr auto;gap:6px;margin-top:10px;';

      const btn = document.createElement('button');
      btn.textContent = 'Full Forecast →';
      btn.style.cssText =
        'padding:9px 10px;border-radius:10px;background:#0ea5e9;color:#020617;font-weight:800;font-size:12px;border:none;cursor:pointer;';
      btn.onclick = () => onSelectResortRef.current(item.resort.id);

      const zoomBtn = document.createElement('button');
      zoomBtn.textContent = '3D Trails';
      zoomBtn.style.cssText =
        'padding:9px 10px;border-radius:10px;background:#1e293b;color:#38bdf8;font-weight:700;font-size:11.5px;border:1px solid #334155;cursor:pointer;';
      zoomBtn.onclick = () => {
        setBasemap('satellite');
        setTerrain3d(true);
        setShowPistes(true);
        map.flyTo({
          center: [item.resort.lon, item.resort.lat],
          zoom: 13.2,
          pitch: 62,
          bearing: -15,
          duration: 1200,
        });
      };

      btnRow.appendChild(btn);
      btnRow.appendChild(zoomBtn);
      popupEl.appendChild(btnRow);

      const popup = new maplibregl.Popup({ offset: 14, maxWidth: '270px' }).setDOMContent(popupEl);
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([item.resort.lon, item.resort.lat])
        .setPopup(popup)
        .addTo(map);
      resortMarkersRef.current.push(marker);
    }
  }, [leaderboard, metric, units, mapReady]);

  const activeFrame = radarFrames[frameIdx];

  const jumpToRegion = (center: [number, number], zoom: number) => {
    mapRef.current?.flyTo({
      center,
      zoom,
      pitch: terrain3d ? 52 : 0,
      duration: 950,
    });
  };

  const { failed, retry } = useFailedLayers(mapRef, mapReady);
  const layersOn = {
    'slope-angle': showSlopeAngle,
    'radar-frame': showRadar,
    'nohrsc-depth': showSnowDepth,
    'wpc-snow': showForecastSnow && isForecast,
  };

  const toggleSlopeWithZoomHint = () => {
    setShowSlopeAngle((prev) => {
      const next = !prev;
      const map = mapRef.current;
      if (next && map && map.getZoom() < 8.5) {
        map.easeTo({ zoom: 10.5, duration: 750 });
      }
      return next;
    });
  };

  return (
    <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-3 sm:space-y-3.5">
      <h1 className="sr-only">Snow, radar and avalanche map</h1>
      {/* Row 1: Metric Pins + Region Jumps + Basemap & 3D Terrain */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 bg-slate-900/85 border border-slate-800 rounded-2xl p-2.5 sm:p-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-touch">
          <span className="hidden sm:flex text-[11px] font-semibold uppercase tracking-wider text-slate-400 items-center gap-1 mr-1 shrink-0">
            <Layers className="w-3.5 h-3.5 text-sky-400" /> Pins:
          </span>
          {(
            [
              { id: 'report24h', label: 'Past 24h' },
              { id: 'report7d', label: 'Past 7d' },
              { id: 'snow24h', label: 'Next 24h' },
              { id: 'snow5d', label: '5-Day' },
              { id: 'snow10d', label: '10-Day' },
              { id: 'snow15d', label: '15-Day' },
              { id: 'snotelDepth', label: 'Base' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              onClick={() => setMetric(m.id)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition cursor-pointer shrink-0 ${
                metric === m.id
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Region Quick-Jump */}
          <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-xl p-1 overflow-x-auto no-scrollbar">
            {(
              [
                { label: 'US West', center: [-111.5, 41.2] as [number, number], zoom: 5 },
                { label: 'NE', center: [-72.3, 44.1] as [number, number], zoom: 6.5 },
                { label: 'Canada', center: [-118.5, 50.8] as [number, number], zoom: 5.5 },
                { label: 'Europe', center: [9.0, 46.3] as [number, number], zoom: 6 },
                { label: 'Japan', center: [139.5, 39.5] as [number, number], zoom: 5.2 },
              ] as const
            ).map((preset) => (
              <button
                key={preset.label}
                onClick={() => jumpToRegion(preset.center, preset.zoom)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition cursor-pointer whitespace-nowrap"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Basemap Switcher */}
          <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-xl p-1">
            {(
              [
                { id: 'dark', label: 'Dark' },
                { id: 'satellite', label: 'Satellite' },
                { id: 'topo', label: 'Topo' },
              ] as const
            ).map((b) => (
              <button
                key={b.id}
                onClick={() => setBasemap(b.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  basemap === b.id
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>

          {/* 3D Terrain Toggle */}
          <button
            onClick={() => setTerrain3d((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              terrain3d
                ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/60 shadow-sm'
                : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
            }`}
            title="Toggle interactive 3D WebGL mountain terrain (drag with right-click or Ctrl+drag to tilt/rotate)"
          >
            <Box className="w-3.5 h-3.5" />
            3D Terrain
          </button>
        </div>
      </div>

      {/* Row 2: Weather & Backcountry Overlays Bar */}
      <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar scroll-touch bg-slate-900/75 border border-slate-800 rounded-2xl p-2 sm:p-2.5">
        <button
          onClick={() => setPinDropMode((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 ${
            pinDropMode
              ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-sm'
              : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
          }`}
          title="Click anywhere on the map (or right-click) to forecast any peak"
        >
          <Crosshair className="w-3.5 h-3.5" />
          {pinDropMode ? 'Tap Map to Pin' : 'Pin Anywhere'}
        </button>

        <button
          onClick={() => setShowRadar((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 ${
            showRadar
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
        >
          <Radio className="w-3.5 h-3.5" />
          Live Radar
        </button>

        <button
          onClick={() => setShowForecastSnow((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 ${
            showForecastSnow
              ? 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
          title={isForecast ? "Forecast heatmap and NOAA WPC snow probability" : "Heatmap of selected resort measurements and estimates"}
        >
          <CloudSnow className="w-3.5 h-3.5" />
          {isForecast ? 'Forecast Snow' : 'Resort heatmap'}
        </button>

        {showForecastSnow && isForecast && (
          <div className="inline-flex items-center bg-slate-950 border border-fuchsia-500/35 rounded-xl p-0.5 shrink-0">
            {([1, 2, 3] as const).map((d) => (
              <button
                key={d}
                onClick={() => setWpcDay(d)}
                className={`px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  wpcDay === d ? 'bg-fuchsia-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                WPC D{d}
              </button>
            ))}
          </div>
        )}

        <button
          onClick={() => setShowSnowDepth((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 ${
            showSnowDepth
              ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
          title="NOAA NOHRSC Live Gridded US Snowpack Depth"
        >
          <Mountain className="w-3.5 h-3.5" />
          Snow Depth
        </button>

        <button
          onClick={() => setShowPistes((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 ${
            showPistes
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
          title="OpenSnowMap Ski Trails & Lifts (visible at mountain zoom)"
        >
          <MapIcon className="w-3.5 h-3.5" />
          Ski Trails
        </button>

        <button
          onClick={toggleSlopeWithZoomHint}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 ${
            showSlopeAngle
              ? 'bg-rose-500/20 text-rose-300 border-rose-500/45'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
          title="CalTopo/OpenSnow-style 27°–50°+ Avalanche Terrain Slope Angle Shading (zoom >= 8)"
        >
          <Triangle className="w-3.5 h-3.5" />
          Slope Angle
        </button>

        <button
          onClick={() => setShowAvalanche((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 ${
            showAvalanche
              ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          Avy Zones ({avalancheZones.length})
        </button>
      </div>

      {avalancheProblem && showAvalanche && (
        <p role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          {avalancheProblem} An area without color is not necessarily safe.
        </p>
      )}

      {radarFailed && showRadar && (
        <p role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          {radarFrames.length > 0
            ? 'The radar could not be updated, so it may be out of date.'
            : 'The radar could not be loaded. A map without rain or snow does not mean it is dry.'}
        </p>
      )}

      <MapLayerNotice layers={failed.filter((id) => layersOn[id])} onRetry={retry} />

      {/* Interactive 3D WebGL Map Canvas */}
      <div
        className={`relative isolate z-0 rounded-2xl overflow-hidden border shadow-2xl ${
          pinDropMode ? 'border-cyan-400/70' : 'border-slate-800'
        }`}
      >
        <div
          ref={mapContainerRef}
          className="w-full h-[calc(100dvh-340px)] min-h-[380px] sm:h-[650px]"
        />

        {pinDropMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-slate-950/90 border border-cyan-400/50 text-cyan-200 text-xs font-semibold shadow-lg pointer-events-none whitespace-nowrap">
            Click anywhere on the map to forecast that peak &amp; elevation
          </div>
        )}

        {/* Slope Angle Legend (when active) */}
        {showSlopeAngle && (
          <div className="absolute top-14 right-3 sm:right-4 z-20 bg-slate-950/90 backdrop-blur-md border border-slate-700 rounded-xl px-3 py-2 text-[10.5px] font-mono-num text-slate-200 shadow-xl space-y-1">
            <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-rose-300">
              Slope Angle (Avy Terrain)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#facc15]" />27–29°</span>
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#f97316]" />30–34°</span>
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#ef4444]" />35–45°</span>
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#a855f7]" />46–50°</span>
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#3b82f6]" />50°+</span>
            </div>
            <div className="font-sans text-slate-400">No color: under 27°</div>
          </div>
        )}

        {/* Radar Playback Bar */}
        {showRadar && radarFrames.length > 0 && (
          <div className="absolute bottom-7 left-3 right-3 sm:bottom-6 sm:left-4 sm:right-auto sm:w-96 z-20 bg-slate-950/92 backdrop-blur-md border border-slate-700 rounded-xl p-2.5 sm:p-3 flex items-center gap-2.5 sm:gap-3 shadow-xl">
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
                aria-label="Radar time"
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
        <div className="hidden sm:flex absolute top-3 right-4 z-20 bg-slate-950/85 backdrop-blur-md border border-slate-700 rounded-xl px-3 py-2 items-center gap-2.5 text-[11px]">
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
