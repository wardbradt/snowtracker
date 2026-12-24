import { darkCanvas } from '../utils/basemap.ts';
import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { Box, Map as MapIcon, Triangle } from 'lucide-react';
import type { Resort } from '../../shared/types.ts';
import { ensureMapProtocols } from '../utils/mapProtocols.ts';
import { MapLayerNotice, useFailedLayers } from './MapLayerNotice.tsx';

type TrailBasemap = 'satellite' | 'topo' | 'dark';

interface ResortTrailMapCardProps {
  resort: Resort;
}

export const ResortTrailMapCard: React.FC<ResortTrailMapCardProps> = ({ resort }) => {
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
          dark: darkCanvas('Base'),
          labels: darkCanvas('Reference'),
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
          { id: 'layer-dark', type: 'raster', source: 'dark', layout: { visibility: 'none' } },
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

    map.on('load', () => {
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
    map.setLayoutProperty('layer-dark', 'visibility', basemap === 'dark' ? 'visible' : 'none');
    map.setLayoutProperty('layer-labels', 'visibility', basemap !== 'topo' ? 'visible' : 'none');
  }, [basemap, ready]);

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

  const { failed, retry } = useFailedLayers(mapRef, ready);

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
            {(['satellite', 'topo', 'dark'] as const).map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBasemap(b)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition cursor-pointer ${
                  basemap === b ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {b}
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
          <MapLayerNotice layers={failed.filter((id) => id === 'slope-angle')} onRetry={retry} />
        </div>
      )}

      <div className="relative isolate">
        <div ref={containerRef} className="w-full h-[460px] sm:h-[560px]" />

        {showSlope && (
          <div className="absolute top-3 right-3 z-20 bg-slate-950/90 backdrop-blur-md border border-slate-700 rounded-xl px-3 py-2 text-[10.5px] font-mono-num text-slate-200 shadow-xl space-y-1">
            <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-rose-300">
              Slope Angle Shading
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
      </div>
    </div>
  );
};
