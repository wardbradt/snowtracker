import { grayCanvas, setCanvasTheme } from '../utils/basemap.ts';
import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { Box, Map as MapIcon, Triangle } from 'lucide-react';
import type { Resort } from '../../shared/types.ts';
import { useTheme } from '../context/ThemeContext.tsx';
import { ensureMapProtocols } from '../utils/mapProtocols.ts';
import { MapLayerNotice, useFailedSources } from './MapLayerNotice.tsx';
import { SlopeLegend } from './SlopeLegend.tsx';

type TrailBasemap = 'satellite' | 'topo' | 'canvas';

interface ResortTrailMapCardProps {
  resort: Resort;
}

export const ResortTrailMapCard: React.FC<ResortTrailMapCardProps> = ({ resort }) => {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [basemap, setBasemap] = useState<TrailBasemap>('satellite');
  const [terrain3d, setTerrain3d] = useState(true);
  const [showPistes, setShowPistes] = useState(true);
  const [showSlope, setShowSlope] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    ensureMapProtocols();

    const map = new maplibregl.Map({
      container,
      style: {
        version: 8,
        sources: {
          satellite: {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            maxzoom: 18,
            attribution: '&copy; Esri World Imagery',
          },
          topo: {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            maxzoom: 18,
            attribution: '&copy; Esri Topo',
          },
          canvas: grayCanvas('Base', theme),
          labels: grayCanvas('Reference', 'dark'),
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
          pistes: {
            type: 'raster',
            tiles: ['https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png'],
            tileSize: 256,
            minzoom: 9,
            maxzoom: 18,
            attribution: '&copy; OpenSnowMap',
          },
        },
        layers: [
          { id: 'layer-satellite', type: 'raster', source: 'satellite', layout: { visibility: 'visible' } },
          { id: 'layer-topo', type: 'raster', source: 'topo', layout: { visibility: 'none' } },
          { id: 'layer-canvas', type: 'raster', source: 'canvas', layout: { visibility: 'none' } },
          {
            id: 'layer-slope',
            type: 'raster',
            source: 'slope-angle',
            layout: { visibility: 'none' },
            paint: { 'raster-opacity': 0.72 },
          },
          {
            id: 'layer-pistes',
            type: 'raster',
            source: 'pistes',
            layout: { visibility: 'visible' },
            paint: { 'raster-opacity': 0.94 },
          },
          { id: 'layer-labels', type: 'raster', source: 'labels', layout: { visibility: 'visible' } },
        ],
      },
      center: [resort.lon, resort.lat],
      zoom: 13.1,
      pitch: 56,
      bearing: -15,
      maxPitch: 75,
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-left');

    // Pin resort marker
    const pin = document.createElement('div');
    pin.style.cssText =
      'padding:4px 9px;border-radius:999px;background:#0ea5e9;color:#020617;font-weight:800;font-size:11px;border:2px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,0.65);white-space:nowrap;';
    pin.textContent = resort.name;
    new maplibregl.Marker({ element: pin }).setLngLat([resort.lon, resort.lat]).addTo(map);

    // Not `load`, which waits for every tile, so one slow tile server would hold back all layers.
    // It comes again after the browser took the map's graphics away, as phones do with pages in the background.
    // Effects of the last render may still be due then, so the ref goes at once.
    map.on('webglcontextlost', () => {
      mapRef.current = null;
      setReady(false);
    });
    map.on('style.load', () => {
      mapRef.current = map;
      map.setTerrain({ source: 'aws-terrarium', exaggeration: 1.35 });
      setReady(true);
    });

    mapRef.current = map;

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(container);

    return () => {
      ro.disconnect();
      setReady(false);
      map.remove();
      mapRef.current = null;
    };
  }, [resort.id, resort.lat, resort.lon, resort.name]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setLayoutProperty('layer-satellite', 'visibility', basemap === 'satellite' ? 'visible' : 'none');
    map.setLayoutProperty('layer-topo', 'visibility', basemap === 'topo' ? 'visible' : 'none');
    map.setLayoutProperty('layer-canvas', 'visibility', basemap === 'canvas' ? 'visible' : 'none');
    map.setLayoutProperty('layer-labels', 'visibility', basemap !== 'topo' ? 'visible' : 'none');
    setCanvasTheme(map, 'canvas', 'Base', theme);
    // The light labels are dark text, which cannot be read on satellite pictures.
    setCanvasTheme(map, 'labels', 'Reference', basemap === 'canvas' ? theme : 'dark');
  }, [basemap, theme, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (terrain3d) {
      map.setTerrain({ source: 'aws-terrarium', exaggeration: 1.35 });
      if (map.getPitch() < 25) map.easeTo({ pitch: 56, duration: 650 });
    } else {
      map.setTerrain(null);
      if (map.getPitch() > 0) map.easeTo({ pitch: 0, bearing: 0, duration: 500 });
    }
  }, [terrain3d, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setLayoutProperty('layer-pistes', 'visibility', showPistes ? 'visible' : 'none');
    map.setLayoutProperty('layer-slope', 'visibility', showSlope ? 'visible' : 'none');
  }, [showPistes, showSlope, ready]);

  const { failed, retry } = useFailedSources(mapRef, ready);

  return (
    <div className="rounded-2xl bg-slate-900/85 border border-slate-800 overflow-hidden">
      <div className="p-3.5 sm:p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-1.5">
            <MapIcon className="w-4 h-4 text-sky-400" />
            3D Mountain Terrain, Ski Trails &amp; Slope Angle Map
          </h3>
          <p className="text-xs text-slate-400">
            OpenSnowMap pistes + AWS 3D terrain + real-time 27°–50°+ avalanche slope shading · Right-drag or Ctrl+drag to tilt &amp; rotate
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-xl p-0.5">
            {(['satellite', 'topo', 'canvas'] as const).map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBasemap(b)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition cursor-pointer ${
                  basemap === b ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {b === 'canvas' ? theme : b}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setTerrain3d((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
              terrain3d
                ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/50'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            <Box className="w-3.5 h-3.5" /> 3D
          </button>

          <button
            type="button"
            onClick={() => setShowPistes((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
              showPistes
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" /> Trails
          </button>

          <button
            type="button"
            onClick={() => setShowSlope((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
              showSlope
                ? 'bg-rose-500/20 text-rose-300 border-rose-500/45'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            <Triangle className="w-3.5 h-3.5" /> Slope Angle
          </button>
        </div>
      </div>

      {showSlope && (
        <div className="px-4 pb-3 empty:hidden">
          <MapLayerNotice sources={failed} onRetry={retry} />
        </div>
      )}

      <div className="relative isolate">
        <div ref={containerRef} className="w-full h-[460px] sm:h-[560px]" />

        {showSlope && <SlopeLegend mapRef={mapRef} ready={ready} failed={failed.includes('slope-angle')} className="top-3 right-3" />}
      </div>
    </div>
  );
};
