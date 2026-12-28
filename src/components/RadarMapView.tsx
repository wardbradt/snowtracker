import { grayCanvas, setCanvasTheme } from '../utils/basemap.ts';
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
import { describeAge, formatClock, formatElevation, formatSnow, snowHeatColor } from '../utils/weather.ts';
import { currentRating, readableOn } from '../utils/avalanche.ts';
import { useTheme, type Theme } from '../context/ThemeContext.tsx';
import { useUnits } from '../context/UnitsContext.tsx';
import { ensureMapProtocols, RADAR_TILE_SIZE } from '../utils/mapProtocols.ts';
import { inDrawingOrder, MAP_REGIONS, pinAmount, type MapMetric } from '../utils/mapPins.ts';
import { NOAA_TILE_SIZE, snowDepthTiles, wpcTiles, type WpcDay } from '../utils/noaaLayers.ts';
import { useExpiredCount, useNow } from '../utils/useNow.ts';
import { MapLayerNotice, useFailedSources, useLayerLoading } from './MapLayerNotice.tsx';
import { baseDepthColor, OverlayKeys, PinScale } from './MapKeys.tsx';
import { SLOPE_MIN_ZOOM, SlopeLegend } from './SlopeLegend.tsx';

const pinColor = (amount: number, metric: MapMetric) =>
  metric === 'snotelDepth' ? baseDepthColor(amount) : snowHeatColor(amount);

type BasemapStyle = 'canvas' | 'satellite' | 'topo';

/** Lights up the slopes in dark mode, and only shades them in light mode. */
const HILLSHADE: Record<Theme, { shadow: string; highlight: string }> = {
  dark: { shadow: '#020617', highlight: '#38bdf8' },
  light: { shadow: '#475569', highlight: '#ffffff' },
};

function buildInitialMapStyle(theme: Theme): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      'base-canvas': grayCanvas('Base', theme),
      'base-satellite': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 18,
        attribution: '&copy; Esri World Imagery',
      },
      'base-labels': grayCanvas('Reference', theme),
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
        // The elevation tiles end here. MapLibre enlarges the finished colors beyond it.
        maxzoom: 14,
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
        tiles: [snowDepthTiles],
        tileSize: NOAA_TILE_SIZE,
        maxzoom: 14,
        attribution: 'NOAA NOHRSC',
      },
      'wpc-snow-day1': {
        type: 'raster',
        tiles: [wpcTiles(1)],
        tileSize: NOAA_TILE_SIZE,
        maxzoom: 12,
        attribution: 'NOAA WPC',
      },
      'wpc-snow-day2': {
        type: 'raster',
        tiles: [wpcTiles(2)],
        tileSize: NOAA_TILE_SIZE,
        maxzoom: 12,
      },
      'wpc-snow-day3': {
        type: 'raster',
        tiles: [wpcTiles(3)],
        tileSize: NOAA_TILE_SIZE,
        maxzoom: 12,
      },
      'avalanche-zones': {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      },
      'resort-snow': {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      },
    },
    layers: [
      { id: 'layer-base-canvas', type: 'raster', source: 'base-canvas', layout: { visibility: 'visible' } },
      { id: 'layer-base-satellite', type: 'raster', source: 'base-satellite', layout: { visibility: 'none' } },
      { id: 'layer-base-topo', type: 'raster', source: 'base-topo', layout: { visibility: 'none' } },
      {
        id: 'layer-hillshade',
        type: 'hillshade',
        source: 'aws-terrarium',
        layout: { visibility: 'visible' },
        paint: {
          'hillshade-shadow-color': HILLSHADE[theme].shadow,
          'hillshade-highlight-color': HILLSHADE[theme].highlight,
          'hillshade-exaggeration': 0.25,
        },
      },
      {
        // One spot per resort in the color of its pin. A heatmap adds up neighbors, so five resorts with 5" looked like 25".
        id: 'layer-resort-snow',
        type: 'circle',
        source: 'resort-snow',
        layout: { visibility: 'none', 'circle-sort-key': ['get', 'amount'] },
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 16, 5, 40, 8, 72, 11, 95],
          'circle-blur': 0.6,
          'circle-opacity': 0.6,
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

const radarSourceId = (time: number) => `radar-frame-${time}`;

/** Kept while the app is open, so that Back from a forecast returns to the same place. */
const lastView: { center: [number, number]; zoom: number; metric: MapMetric } = {
  center: [-110.5, 42.2],
  zoom: 4.5,
  metric: 'snow5d',
};

/** On a phone the map is not much larger than a popup. Moves the map when part of it would be cut off. */
function keepInView(map: maplibregl.Map, popup: maplibregl.Popup): maplibregl.Popup {
  popup.on('open', () => {
    const container = map.getContainer();
    // The popup takes the focus when it opens, and the browser scrolls the map to it.
    container.scrollTo(0, 0);
    // The arrow is there now and makes the popup higher, so MapLibre may want it on the other side of the pin.
    popup.setMaxWidth(popup.options.maxWidth!);
    const fit = (triesLeft: number) => {
      if (!popup.isOpen()) return;
      const box = popup.getElement().getBoundingClientRect();
      const view = container.getBoundingClientRect();
      const over = (px: number) => (px > 0 ? px + 8 : 0);
      const right = over(box.right - view.right) - over(view.left - box.left);
      const down = over(box.bottom - view.bottom);
      if (!right && !down) return;
      map.panBy([right, down], { duration: 250 });
      // The popup can change to the other side of its pin while the map moves.
      if (triesLeft > 0) map.once('moveend', () => fit(triesLeft - 1));
    };
    fit(2);
  });
  return popup;
}

const frameTime = (frame: RadarFrame) =>
  new Date(frame.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** True once `value` has been true for a while, so that short waits do not flicker. */
function useLasting(value: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!value) return setLasting(false);
    const id = setTimeout(() => setLasting(true), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return value && lasting;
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
  const resortMarkersRef = useRef<maplibregl.Marker[]>([]);
  const customPinMarkerRef = useRef<maplibregl.Marker | null>(null);
  const radarLayerIdsRef = useRef<Map<string, string>>(new Map());
  const onSelectResortRef = useRef(onSelectResort);
  onSelectResortRef.current = onSelectResort;
  const onSelectCustomRef = useRef(onSelectCustomLocation);
  onSelectCustomRef.current = onSelectCustomLocation;

  const { theme } = useTheme();
  const { units } = useUnits();
  const unitsRef = useRef(units);
  unitsRef.current = units;

  const [metric, setMetric] = useState<MapMetric>(lastView.metric);
  const isForecast = metric.startsWith('snow');
  const [basemap, setBasemap] = useState<BasemapStyle>('canvas');
  // Weak echoes are pale blue, which would be lost on the light canvas.
  const radarBrightness = theme === 'light' && basemap === 'canvas' ? 0.7 : 1;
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
  // Null stands for the newest frame.
  const [chosenIdx, setChosenIdx] = useState<number | null>(null);
  const frameIdx = chosenIdx ?? Math.max(0, radarFrames.length - 1);
  // The frame on the map. It stays there, with its time, until the chosen one has loaded.
  const [shownFrame, setShownFrame] = useState<RadarFrame | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // Animate radar timeline. The next frame waits until the current one is on the map.
  const chosenUrl = radarFrames[frameIdx]?.tileUrl;
  const frameIsShown = shownFrame !== null && shownFrame.tileUrl === chosenUrl;
  useEffect(() => {
    if (!playing || !frameIsShown) return;
    const id = setTimeout(() => setChosenIdx((frameIdx + 1) % radarFrames.length), 700);
    return () => clearTimeout(id);
  }, [playing, frameIsShown, frameIdx, radarFrames.length]);

  // Build Avalanche GeoJSON FeatureCollection
  const now = useNow();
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

  const resortSnow = useMemo<FeatureCollection>(() => {
    const features = leaderboard.flatMap((item) => {
      const amount = pinAmount(item, metric);
      if (amount === null || amount < 0.5) return [];
      return {
        type: 'Feature' as const,
        properties: { amount, color: pinColor(amount, metric) },
        geometry: { type: 'Point' as const, coordinates: [item.resort.lon, item.resort.lat] },
      };
    });
    return { type: 'FeatureCollection', features };
  }, [leaderboard, metric]);

  // Initialize MapLibre GL map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    ensureMapProtocols();

    const map = new maplibregl.Map({
      container,
      style: buildInitialMapStyle(theme),
      center: lastView.center,
      zoom: lastView.zoom,
      minZoom: 2,
      maxZoom: 18,
      pitch: 0,
      maxPitch: 75,
    });

    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      'top-left'
    );

    const dropForecastPin = async (clicked: maplibregl.LngLat) => {
      customPinMarkerRef.current?.remove();
      // Zoomed far out, the map repeats and longitudes run past 180°.
      const lngLat = clicked.wrap();

      const lat = Math.round(lngLat.lat * 10000) / 10000;
      const lon = Math.round(lngLat.lng * 10000) / 10000;

      const el = document.createElement('div');
      el.style.cssText =
        'width:18px;height:18px;border-radius:999px;background:#22d3ee;border:3px solid #020617;box-shadow:0 0 0 5px rgba(34,211,238,0.35),0 4px 12px rgba(0,0,0,0.65);cursor:pointer;';

      el.role = 'button';
      el.ariaLabel = 'Forecast pin';

      const popup = keepInView(map, new maplibregl.Popup({ offset: 14, maxWidth: '250px' }));
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([lon, lat])
        // In this order, or MapLibre drops the popup's key listener.
        .addTo(map)
        .setPopup(popup);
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
          <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:var(--color-cyan-400);font-weight:700">Forecast Anywhere Pin</div>
          <div style="font-size:13px;font-weight:800;color:var(--color-white);margin-top:2px;font-family:'JetBrains Mono',monospace">${lat.toFixed(3)}°, ${lon.toFixed(3)}°</div>
          <div style="font-size:11px;color:var(--color-slate-300);margin-top:4px">DEM Elevation: <strong style="color:var(--color-sky-400)">${elevLabel}</strong></div>
        `;

        if (elevFt !== null || failed) {
          const btn = document.createElement('button');
          btn.textContent = 'Forecast This Peak →';
          btn.style.cssText =
            'margin-top:10px;width:100%;padding:9px 12px;border-radius:10px;background:var(--color-cyan-400);color:var(--color-slate-950);font-weight:800;font-size:12.5px;border:none;cursor:pointer;';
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
      };

      renderPopup(null);
      marker.togglePopup();
      try {
        const elevFt = await getPointElevation(lat, lon);
        renderPopup(elevFt);
      } catch {
        // The forecast looks the elevation up again.
        renderPopup(null, true);
      }
    };

    // Not `load`, which waits for every tile, so one slow tile server would hold back pins and avalanche zones.
    // It comes again after the browser took the map's graphics away, as phones do with pages in the background.
    map.on('style.load', () => {
      mapRef.current = map;
      setMapReady(true);
    });
    // Until then the map has no layers, and changing one throws. Effects of the last render may still be due, so the ref goes at once.
    map.on('webglcontextlost', () => {
      mapRef.current = null;
      setMapReady(false);
    });

    // A tap on a pin also counts as a tap on the map under it. The pin opens its own popup.
    const onPin = (e: maplibregl.MapMouseEvent) =>
      (e.originalEvent.target as Element).closest('.maplibregl-marker') !== null;

    // Click avalanche zone popup (unless in pin-drop mode)
    map.on('click', 'layer-avy-fill', (e) => {
      if (pinDropModeRef.current || onPin(e)) return;
      const feat = e.features?.[0];
      if (!feat?.properties) return;
      const p = feat.properties as Record<string, string | number>;
      const content = html`
        <div style="min-width:210px">
          <div style="font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--color-slate-400);font-weight:700">${p.center}</div>
          <div style="font-size:14px;font-weight:700;color:var(--color-white);margin-top:2px">${p.name}</div>
          <div style="display:inline-block;margin-top:6px;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:800;text-transform:uppercase;background:${p.color};color:${p.textColor}">
            ${p.danger}
          </div>
          <div style="font-size:11px;color:var(--color-slate-400);margin-top:4px">${p.dates}</div>
          <p style="font-size:11.5px;color:var(--color-slate-300);margin-top:8px;line-height:1.4">${String(p.travelAdvice || 'Check official avalanche forecast before entering backcountry terrain.').slice(0, 220)}</p>
          <a href="${webLink(p.link)}" target="_blank" rel="noreferrer" style="display:inline-block;margin-top:6px;font-size:12px;color:var(--color-sky-400);font-weight:600">
            Official Bulletin →
          </a>
        </div>
      `;
      keepInView(map, new maplibregl.Popup({ maxWidth: '280px' }))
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
      if (pinDropModeRef.current && !onPin(e)) {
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
      lastView.center = map.getCenter().wrap().toArray();
      lastView.zoom = map.getZoom();
      resizeObserver.disconnect();
      resortMarkersRef.current.forEach((m) => m.remove());
      resortMarkersRef.current = [];
      customPinMarkerRef.current?.remove();
      radarLayerIdsRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync Basemap Style
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setLayoutProperty('layer-base-canvas', 'visibility', basemap === 'canvas' ? 'visible' : 'none');
    map.setLayoutProperty('layer-base-satellite', 'visibility', basemap === 'satellite' ? 'visible' : 'none');
    map.setLayoutProperty('layer-base-topo', 'visibility', basemap === 'topo' ? 'visible' : 'none');
    map.setLayoutProperty('layer-base-labels', 'visibility', basemap !== 'topo' ? 'visible' : 'none');
    map.setLayoutProperty('layer-hillshade', 'visibility', basemap === 'canvas' ? 'visible' : 'none');
    setCanvasTheme(map, 'base-canvas', 'Base', theme);
    // The light labels are dark text, which cannot be read on satellite pictures.
    setCanvasTheme(map, 'base-labels', 'Reference', basemap === 'canvas' ? theme : 'dark');
    map.setPaintProperty('layer-hillshade', 'hillshade-shadow-color', HILLSHADE[theme].shadow);
    map.setPaintProperty('layer-hillshade', 'hillshade-highlight-color', HILLSHADE[theme].highlight);
  }, [basemap, theme, mapReady]);

  // Sync 3D Terrain
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (terrain3d) {
      map.setTerrain({ source: 'aws-terrarium', exaggeration: 1.35 });
      const tilt = () => {
        if (map.getPitch() < 30) map.easeTo({ pitch: 56, duration: 750 });
      };
      // "3D Trails" is already flying to a resort, with a tilt of its own.
      if (!map.isMoving()) return tilt();
      map.once('moveend', tilt);
      return () => {
        map.off('moveend', tilt);
      };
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
    map.setLayoutProperty('layer-resort-snow', 'visibility', showForecastSnow ? 'visible' : 'none');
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

  // Sync the resort spots
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('resort-snow') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(resortSnow);
  }, [resortSnow, mapReady]);

  // NOAA replaces its pictures under the same address, so an open map has to ask for them again.
  const noaaVersion = Math.floor(now / 3_600_000);
  const loadedNoaaVersion = useRef(noaaVersion);
  const { failed, reload, retry } = useFailedSources(mapRef, mapReady);
  useEffect(() => {
    if (!mapReady || loadedNoaaVersion.current === noaaVersion) return;
    loadedNoaaVersion.current = noaaVersion;
    reload(['nohrsc-depth', 'wpc-snow-day1', 'wpc-snow-day2', 'wpc-snow-day3']);
  }, [noaaVersion, mapReady]);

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
    const shownUrl = shownFrame && cache.has(shownFrame.tileUrl) ? shownFrame.tileUrl : null;

    const active = radarFrames[frameIdx];
    if (!showRadar || !active) {
      for (const layerId of cache.values()) map.setLayoutProperty(layerId, 'visibility', 'none');
      setShownFrame(null);
      return;
    }

    const next = playing ? radarFrames[(frameIdx + 1) % radarFrames.length] : active;
    for (const { tileUrl, time } of [active, next]) {
      if (cache.has(tileUrl)) continue;
      const id = radarSourceId(time);
      map.addSource(id, {
        type: 'raster',
        tiles: [`alpine-radar://{z}/{x}/{y}?tpl=${encodeURIComponent(tileUrl)}`],
        tileSize: RADAR_TILE_SIZE,
        maxzoom: 16,
      });
      map.addLayer(
        { id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 } },
        'layer-avy-fill'
      );
      cache.set(tileUrl, id);
    }

    const draw = (visibleUrl: string | null) => {
      for (const [url, layerId] of cache.entries()) {
        // The others are turned off. Otherwise every move of the map would load all of them again.
        const needed = url === visibleUrl || url === active.tileUrl || url === next.tileUrl;
        map.setLayoutProperty(layerId, 'visibility', needed ? 'visible' : 'none');
        map.setPaintProperty(layerId, 'raster-opacity', url === visibleUrl ? 0.8 : 0);
        map.setPaintProperty(layerId, 'raster-brightness-max', radarBrightness);
      }
    };
    draw(shownUrl);
    if (shownUrl === active.tileUrl) return;

    const showWhenLoaded = () => {
      if (!map.isSourceLoaded(radarSourceId(active.time))) return;
      draw(active.tileUrl);
      setShownFrame(active);
    };
    // After every tile a frame is drawn. A tile that fails draws none.
    map.on('render', showWhenLoaded);
    map.on('error', showWhenLoaded);
    map.triggerRepaint();
    return () => {
      map.off('render', showWhenLoaded);
      map.off('error', showWhenLoaded);
    };
  }, [showRadar, frameIdx, radarFrames, playing, shownFrame, radarBrightness, mapReady]);

  // Sync Resort Snow Pill Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    resortMarkersRef.current.forEach((m) => m.remove());
    resortMarkersRef.current = [];

    for (const item of inDrawingOrder(leaderboard, metric)) {
      const val = pinAmount(item, metric) ?? 0;

      const labelText =
        pinAmount(item, metric) === null
          ? '—'
          : formatSnow(val, units, true);

      const bg = pinColor(val, metric);

      const el = document.createElement('div');
      el.title = `${item.resort.name}: ${labelText}`;
      el.role = 'button';
      el.ariaLabel = el.title;
      el.style.cssText = `
        display:inline-flex;align-items:center;gap:4px;
        background:${bg};color:${readableOn(bg)};font-weight:800;font-size:11px;
        padding:3px 7px;border-radius:999px;border:1.5px solid rgba(255,255,255,0.7);
        box-shadow:0 4px 12px rgba(0,0,0,0.55);white-space:nowrap;cursor:pointer;
        font-family:'JetBrains Mono',monospace;
      `;
      el.textContent = labelText;

      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '215px';
      popupEl.innerHTML = `
        <div style="font-size:14px;font-weight:800;color:var(--color-white)">${item.resort.name}, ${item.resort.state}</div>
        <div style="font-size:11px;color:var(--color-slate-400);margin-bottom:8px">${formatElevation(item.resort.midElevationFt, units)} mid · ${item.resort.pass}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;text-align:center;background:var(--color-slate-950);padding:8px;border-radius:8px;font-family:'JetBrains Mono',monospace">
          <div><div style="font-size:10px;color:var(--color-slate-500)">Next 24h</div><div style="font-size:13px;font-weight:700;color:var(--color-sky-300)">${formatSnow(item.snow24hIn, units, true)}</div></div>
          <div><div style="font-size:10px;color:var(--color-slate-500)">5-Day</div><div style="font-size:13px;font-weight:800;color:var(--color-cyan-400)">${formatSnow(item.snow5dIn, units, true)}</div></div>
          <div><div style="font-size:10px;color:var(--color-slate-500)">15-Day</div><div style="font-size:13px;font-weight:700;color:var(--color-amber-400)">${formatSnow(item.snow15dIn, units, true)}</div></div>
        </div>
        ${
          item.powderQuality
            ? `<div style="margin-top:8px;font-size:11px;color:var(--color-slate-300)">Quality: <strong>${item.powderQuality.label}</strong> (${item.powderQuality.avgSlr}:1)</div>`
            : ''
        }
      `;

      if (metric === 'report24h' || metric === 'report7d') {
        const source = document.createElement('p');
        source.style.cssText = 'color:var(--color-sky-300);font-size:12px;margin-top:6px';
        source.textContent = [metric === 'report24h' ? 'Past 24h' : 'Past 7d', labelText,
          item.timeline.report?.source, item.timeline.last24hTimestamp].join(' · ');
        popupEl.appendChild(source);
      }
      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:grid;grid-template-columns:1fr auto;gap:6px;margin-top:10px;';

      const btn = document.createElement('button');
      btn.textContent = 'Full Forecast →';
      btn.style.cssText =
        'padding:9px 10px;border-radius:10px;background:var(--color-sky-500);color:var(--color-slate-950);font-weight:800;font-size:12px;border:none;cursor:pointer;';
      btn.onclick = () => onSelectResortRef.current(item.resort.id);

      const zoomBtn = document.createElement('button');
      zoomBtn.textContent = '3D Trails';
      zoomBtn.style.cssText =
        'padding:9px 10px;border-radius:10px;background:var(--color-slate-800);color:var(--color-sky-400);font-weight:700;font-size:11.5px;border:1px solid var(--color-slate-700);cursor:pointer;';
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

      const popup = keepInView(map, new maplibregl.Popup({ offset: 14, maxWidth: '270px' }).setDOMContent(popupEl));
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([item.resort.lon, item.resort.lat])
        .addTo(map)
        .setPopup(popup);
      resortMarkersRef.current.push(marker);
    }
  }, [leaderboard, metric, units, mapReady]);

  const unmappedZones = avalancheZones.filter((z) => !z.geometry).length;
  const activeFrame = radarFrames[frameIdx];
  const frameOnMap = radarFrames.find((f) => f.tileUrl === shownFrame?.tileUrl);
  const activeRadarId = showRadar && activeFrame ? radarSourceId(activeFrame.time) : null;
  const wpcId = showForecastSnow && isForecast ? `wpc-snow-day${wpcDay}` : null;
  const depthId = showSnowDepth ? 'nohrsc-depth' : null;
  const wpcLoading = useLayerLoading(mapRef, mapReady, wpcId);
  const depthLoading = useLayerLoading(mapRef, mapReady, depthId);
  // Also after a move of the map, when the frame on it still lacks tiles.
  const tilesLoading = useLayerLoading(mapRef, mapReady, activeRadarId);
  const radarLoading = useLasting(activeRadarId !== null && (tilesLoading || !frameIsShown), 300);
  const radarAgeMin = (Date.now() / 1000 - (radarFrames.at(-1)?.time ?? 0)) / 60;

  const jumpToRegion = (bounds: [number, number, number, number]) => {
    mapRef.current?.fitBounds(bounds, {
      // Room for the pins, the zoom buttons on the left and the radar bar below, which ends 113 px above the edge on phones.
      padding: { top: 40, bottom: 127, left: 62, right: 30 },
      pitch: terrain3d ? 52 : 0,
      duration: 950,
    });
  };

  const sourcesOn = [showSlopeAngle ? 'slope-angle' : null, activeRadarId, wpcId, depthId];
  // The notice moves the map down. While frames change, it would do so at each frame that failed.
  const frameFailed = activeRadarId !== null && failed.includes(activeRadarId);
  const [failedWhilePlaying, setFailedWhilePlaying] = useState(false);
  useEffect(() => {
    if (!playing) setFailedWhilePlaying(false);
    else if (frameFailed) setFailedWhilePlaying(true);
  }, [playing, frameFailed]);

  const toggleSlopeWithZoomHint = () => {
    setShowSlopeAngle((prev) => {
      const next = !prev;
      const map = mapRef.current;
      if (next && map && map.getZoom() < SLOPE_MIN_ZOOM) {
        map.easeTo({ zoom: SLOPE_MIN_ZOOM + 0.5, duration: 750 });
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
              onClick={() => {
                lastView.metric = m.id;
                setMetric(m.id);
              }}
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
            {MAP_REGIONS.map((region) => (
              <button
                key={region.label}
                onClick={() => jumpToRegion(region.bounds)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition cursor-pointer whitespace-nowrap"
              >
                {region.label}
              </button>
            ))}
          </div>

          {/* Basemap Switcher */}
          <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-xl p-1">
            {(
              [
                { id: 'canvas', label: theme === 'light' ? 'Light' : 'Dark' },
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
          title={isForecast ? 'The forecast of each resort as a color, and the snow probability of NOAA' : 'The measurement or estimate of each resort as a color'}
        >
          <CloudSnow className="w-3.5 h-3.5" />
          {isForecast ? 'Forecast Snow' : 'Resort colors'}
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
          Avy Zones ({avalancheZones.length - unmappedZones})
        </button>
      </div>

      {avalancheProblem && showAvalanche && (
        <p role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          {avalancheProblem} An area without color is not necessarily safe.
        </p>
      )}
      {unmappedZones > 0 && showAvalanche && (
        <p role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          {unmappedZones} avalanche zones cannot be drawn, because their outlines could not be loaded. Their ratings are
          on the Avalanche page. An area without color is not necessarily safe.
        </p>
      )}

      {(radarFailed || (radarFrames.length > 0 && radarAgeMin > 30)) && showRadar && (
        <p role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          {radarFrames.length > 0
            ? `The radar could not be updated. Its newest picture is ${describeAge(radarAgeMin)} old.`
            : 'The radar could not be loaded. A map without rain or snow does not mean it is dry.'}
        </p>
      )}

      <MapLayerNotice
        sources={[...failed.filter((id) => sourcesOn.includes(id)), ...(playing && failedWhilePlaying && activeRadarId ? [activeRadarId] : [])]}
        onRetry={() => {
          setFailedWhilePlaying(false);
          retry();
        }}
      />
      <OverlayKeys
        wpcDay={wpcId ? wpcDay : null}
        wpcLoading={wpcLoading}
        snowDepth={showSnowDepth}
        snowDepthLoading={depthLoading}
        version={noaaVersion}
        units={units}
      />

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
            Tap the map for a forecast there
          </div>
        )}

        {/* Slope Angle Legend (when active) */}
        {showSlopeAngle && <SlopeLegend mapRef={mapRef} ready={mapReady} failed={failed.includes('slope-angle')} className="top-14 right-3 sm:right-4" />}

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
                {radarLoading && activeFrame ? (
                  <span role="status" className="text-amber-300 font-semibold">
                    Loading {frameIsShown ? 'this area' : frameTime(activeFrame)}…
                  </span>
                ) : (
                  <span className="text-sky-300 font-semibold">Live Precip Radar</span>
                )}
                <span className="text-slate-300">{frameOnMap ? frameTime(frameOnMap) : ''}</span>
              </div>
              <input
                type="range"
                aria-label="Radar time"
                min={0}
                max={Math.max(0, radarFrames.length - 1)}
                value={frameIdx}
                onChange={(e) => {
                  setPlaying(false);
                  const idx = Number(e.target.value);
                  setChosenIdx(idx === radarFrames.length - 1 ? null : idx);
                }}
                className="w-full accent-sky-400"
              />
              <div className="flex items-center gap-1.5 mt-1 text-[9.5px] text-slate-400 font-mono-num">
                <span>Light</span>
                <div
                  className="flex-1 h-1.5 rounded-full bg-gradient-to-r from-[#7dd3fc]/60 via-[#3b82f6] via-65% via-[#6366f1] to-[#e879f9]"
                  style={{ filter: `brightness(${radarBrightness})` }}
                />
                <span>Heavy</span>
              </div>
            </div>
          </div>
        )}

        <PinScale
          base={metric === 'snotelDepth'}
          units={units}
          className="hidden sm:flex absolute top-3 right-4 z-20 bg-slate-950/85 backdrop-blur-md border border-slate-700 rounded-xl px-3 py-2 items-center gap-2.5 text-[11px]"
        />
      </div>

      <PinScale
        base={metric === 'snotelDepth'}
        units={units}
        className="flex sm:hidden items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-2 text-[10.5px] font-mono-num text-slate-300"
      />
    </div>
  );
};
