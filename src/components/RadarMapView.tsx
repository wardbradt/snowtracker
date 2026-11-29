import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Layers,
  Pause,
  Play,
  Radio,
  ShieldAlert,
  Snowflake,
} from 'lucide-react';
import type {
  AvalancheZone,
  RadarFrame,
  ResortLeaderboardItem,
} from '../../shared/types.ts';
import { formatInches, snowHeatColor } from '../utils/weather.ts';

type MapMetric = 'snow5d' | 'snow24h' | 'snow10d' | 'snotelDepth';

interface RadarMapViewProps {
  leaderboard: ResortLeaderboardItem[];
  avalancheZones: AvalancheZone[];
  radarFrames: RadarFrame[];
  onSelectResort: (resortId: string) => void;
}

export const RadarMapView: React.FC<RadarMapViewProps> = ({
  leaderboard,
  avalancheZones,
  radarFrames,
  onSelectResort,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const resortLayerRef = useRef<L.LayerGroup | null>(null);
  const avyLayerRef = useRef<L.LayerGroup | null>(null);
  const radarLayerRef = useRef<L.TileLayer | null>(null);

  const [metric, setMetric] = useState<MapMetric>('snow5d');
  const [showRadar, setShowRadar] = useState(true);
  const [showAvalanche, setShowAvalanche] = useState(true);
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
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [42.2, -110.5],
      zoom: 5,
      zoomControl: true,
    });

    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Esri | RainViewer | Avalanche.org',
        maxZoom: 14,
      }
    ).addTo(map);

    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 14,
        opacity: 0.7,
        pane: 'overlayPane',
      }
    ).addTo(map);

    avyLayerRef.current = L.layerGroup().addTo(map);
    resortLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update Radar Tile Overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (radarLayerRef.current) {
      map.removeLayer(radarLayerRef.current);
      radarLayerRef.current = null;
    }

    if (showRadar && radarFrames[frameIdx]) {
      const layer = L.tileLayer(radarFrames[frameIdx].tileUrl, {
        opacity: 0.62,
        zIndex: 250,
      });
      layer.addTo(map);
      radarLayerRef.current = layer;
    }
  }, [showRadar, frameIdx, radarFrames]);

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
          : formatInches(val);

      const bg =
        metric === 'snotelDepth'
          ? val >= 40
            ? '#6366f1'
            : val >= 20
            ? '#0ea5e9'
            : '#334155'
          : snowHeatColor(metric === 'snow24h' ? val * 2.5 : val);

      const icon = L.divIcon({
        className: 'snow-pill-marker',
        html: `<div style="
          display:inline-flex;align-items:center;gap:4px;
          background:${bg};color:#fff;font-weight:800;font-size:11px;
          padding:3px 7px;border-radius:999px;border:1.5px solid rgba(255,255,255,0.65);
          box-shadow:0 4px 12px rgba(0,0,0,0.55);white-space:nowrap;
          font-family:'JetBrains Mono',monospace;transform:translate(-50%,-50%);
        ">${labelText}</div>`,
        iconSize: [0, 0],
      });

      const marker = L.marker([item.resort.lat, item.resort.lon], { icon });

      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '210px';
      popupEl.innerHTML = `
        <div style="font-size:14px;font-weight:800;color:#fff">${item.resort.name}, ${item.resort.state}</div>
        <div style="font-size:11px;color:#94a3b8;margin-bottom:8px">${item.resort.midElevationFt.toLocaleString()} ft mid · ${item.resort.pass}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;text-align:center;background:#020617;padding:8px;border-radius:8px;font-family:'JetBrains Mono',monospace">
          <div><div style="font-size:10px;color:#64748b">24h</div><div style="font-size:13px;font-weight:700;color:#7dd3fc">${formatInches(item.snow24hIn)}</div></div>
          <div><div style="font-size:10px;color:#64748b">5-Day</div><div style="font-size:13px;font-weight:800;color:#22d3ee">${formatInches(item.snow5dIn)}</div></div>
          <div><div style="font-size:10px;color:#64748b">10-Day</div><div style="font-size:13px;font-weight:700;color:#cbd5e1">${formatInches(item.snow10dIn)}</div></div>
        </div>
        <div style="margin-top:8px;font-size:11px;color:#cbd5e1">
          Quality: <strong>${item.powderQuality.label}</strong> (${item.powderQuality.avgSlr}:1)
        </div>
      `;

      const btn = document.createElement('button');
      btn.textContent = 'Open Full Forecast →';
      btn.style.cssText =
        'margin-top:10px;width:100%;padding:10px 12px;border-radius:10px;background:#0ea5e9;color:#020617;font-weight:700;font-size:13px;border:none;cursor:pointer;';
      btn.onclick = () => onSelectResort(item.resort.id);
      popupEl.appendChild(btn);

      marker.bindPopup(popupEl, { maxWidth: 260 });
      marker.addTo(group);
    }
  }, [leaderboard, metric, onSelectResort]);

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
          <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-xl p-1">
            {(
              [
                { label: 'US West', center: [42.2, -110.5] as [number, number], zoom: 5 },
                { label: 'Northeast', center: [44.0, -72.1] as [number, number], zoom: 7 },
                { label: 'Europe', center: [46.2, 8.8] as [number, number], zoom: 6 },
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

          <div className="grid grid-cols-2 sm:flex items-center gap-2">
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
              Avy Zones ({avalancheZones.length})
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Map Canvas — viewport-aware height on phones so map + playback stay on screen */}
      <div className="relative rounded-2xl overflow-hidden border border-slate-800 shadow-2xl">
        <div ref={mapContainerRef} className="w-full h-[calc(100dvh-310px)] min-h-[360px] sm:h-[620px]" />

        {/* Radar Playback Bar */}
        {showRadar && radarFrames.length > 0 && (
          <div className="absolute bottom-7 left-3 right-3 sm:bottom-6 sm:left-4 sm:right-auto sm:w-96 z-[400] bg-slate-950/92 backdrop-blur-md border border-slate-700 rounded-xl p-2.5 sm:p-3 flex items-center gap-2.5 sm:gap-3 shadow-xl">
            <button
              onClick={() => setPlaying((p) => !p)}
              className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg bg-sky-500 text-slate-950 flex items-center justify-center shrink-0 hover:bg-sky-400 cursor-pointer"
              title={playing ? 'Pause radar' : 'Play radar loop'}
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-[11px] font-mono-num mb-1">
                <span className="text-cyan-300 font-semibold">RainViewer Radar</span>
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
            </div>
          </div>
        )}

        {/* Desktop Snow Legend */}
        <div className="hidden sm:flex absolute top-4 right-4 z-[400] bg-slate-950/85 backdrop-blur-md border border-slate-700 rounded-xl px-3 py-2 items-center gap-2.5 text-[11px]">
          <Snowflake className="w-3.5 h-3.5 text-sky-400" />
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#334155]" /> &lt;2&quot;</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#0284c7]" /> 2–6&quot;</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#0ea5e9]" /> 6–12&quot;</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#38bdf8]" /> 12–24&quot;</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#c084fc]" /> 24&quot;+</span>
        </div>
      </div>

      {/* Compact Mobile Snow Legend */}
      <div className="flex sm:hidden items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-2 text-[10.5px] font-mono-num text-slate-300">
        <Snowflake className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#334155]" />&lt;2&quot;</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#0284c7]" />2–6&quot;</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#0ea5e9]" />6–12&quot;</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#38bdf8]" />12–24&quot;</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#c084fc]" />24&quot;+</span>
      </div>
    </div>
  );
};
