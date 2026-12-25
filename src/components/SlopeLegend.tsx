import { useEffect, useState, type RefObject } from 'react';
import type * as maplibregl from 'maplibre-gl';

const COLORS = [
  ['#facc15', '27–29°'],
  ['#f97316', '30–34°'],
  ['#ef4444', '35–45°'],
  ['#a855f7', '46–50°'],
  ['#3b82f6', '50°+'],
];

/** Below this map zoom the elevation pixels are so wide that steep faces average out and get no color. */
export const SLOPE_MIN_ZOOM = 11;

interface SlopeLegendProps {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  /** Some elevation tiles could not be loaded. The map counts those as loaded. */
  failed: boolean;
  className: string;
}

export function SlopeLegend({ mapRef, ready, failed, className }: SlopeLegendProps) {
  const [zoomedOut, setZoomedOut] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const updateZoom = () => setZoomedOut(map.getZoom() < SLOPE_MIN_ZOOM);
    const updateLoading = () => setLoading(!map.isSourceLoaded('slope-angle'));
    updateZoom();
    map.on('zoom', updateZoom);
    // A frame is drawn after the layer is turned on, after every move and after every tile that arrives.
    map.on('render', updateLoading);
    return () => {
      map.off('zoom', updateZoom);
      map.off('render', updateLoading);
    };
  }, [mapRef, ready]);

  return (
    <div className={`absolute z-20 bg-slate-950/90 backdrop-blur-md border border-slate-700 rounded-xl px-3 py-2 text-[10.5px] font-mono-num text-slate-200 shadow-xl space-y-1 ${className}`}>
      <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-rose-300">Slope Angle (Avy Terrain)</div>
      <div className="flex flex-wrap items-center gap-2">
        {COLORS.map(([color, label]) => (
          <span key={label} className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: color }} />
            {label}
          </span>
        ))}
      </div>
      {zoomedOut ? (
        <div className="font-sans font-semibold text-amber-300">Zoom in. Steep slopes are missing at this scale.</div>
      ) : loading ? (
        <div role="status" className="font-sans font-semibold text-amber-300">Loading. Areas without color can be steep.</div>
      ) : failed ? (
        <div role="status" className="font-sans font-semibold text-amber-300">Not fully loaded. Areas without color can be steep.</div>
      ) : (
        <div className="font-sans text-slate-400">No color: under 27°</div>
      )}
    </div>
  );
}
