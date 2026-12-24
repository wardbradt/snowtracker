import { useEffect, useState, type RefObject } from 'react';
import type * as maplibregl from 'maplibre-gl';

/** Map layers where an area without color would be read as "nothing there". Ids are the start of the source id. */
const LAYERS = {
  'slope-angle': ['Slope shading', 'gentle terrain'],
  'radar-frame': ['The radar', 'dry weather'],
  'nohrsc-depth': ['Snow depth', 'bare ground'],
  'wpc-snow': ['Snow probability', 'no snow'],
} as const;
export type MapLayerId = keyof typeof LAYERS;

/** Remembers which layers had a tile that failed, until the tiles are asked for again. */
export function useFailedLayers(mapRef: RefObject<maplibregl.Map | null>, ready: boolean) {
  const [failed, setFailed] = useState<MapLayerId[]>([]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const onError = (e: maplibregl.ErrorEvent & { sourceId?: string }) => {
      console.warn('Map error', e.sourceId, e.error?.message);
      const id = (Object.keys(LAYERS) as MapLayerId[]).find((layer) => e.sourceId?.startsWith(layer));
      if (id) setFailed((prev) => (prev.includes(id) ? prev : [...prev, id]));
    };
    map.on('error', onError);
    return () => {
      map.off('error', onError);
      setFailed([]);
    };
  }, [mapRef, ready]);

  const retry = () => {
    const map = mapRef.current;
    if (!map) return;
    for (const id of Object.keys(map.getStyle().sources)) {
      if (!failed.some((layer) => id.startsWith(layer))) continue;
      const source = map.getSource(id) as maplibregl.RasterTileSource;
      source.setTiles(source.tiles);
    }
    setFailed([]);
  };

  return { failed, retry };
}

export function MapLayerNotice({ layers, onRetry }: { layers: MapLayerId[]; onRetry: () => void }) {
  if (layers.length === 0) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
      <div className="space-y-1">
        {layers.map((id) => (
          <p key={id}>
            {LAYERS[id][0]} could not be loaded for part of the map. No color there does not mean {LAYERS[id][1]}.
          </p>
        ))}
      </div>
      <button onClick={onRetry} className="rounded-lg border border-amber-500/40 px-2.5 py-1 font-semibold cursor-pointer">
        Try again
      </button>
    </div>
  );
}
