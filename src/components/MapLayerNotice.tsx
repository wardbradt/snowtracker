import { useEffect, useRef, useState, type RefObject } from 'react';
import type * as maplibregl from 'maplibre-gl';

/** Map layers where an area without color would be read as "nothing there". Ids are the start of the source id. */
const LAYERS = {
  'slope-angle': ['Slope shading', 'gentle terrain'],
  'radar-frame': ['The radar', 'dry weather'],
  'nohrsc-depth': ['Snow depth', 'bare ground'],
  'wpc-snow': ['Snow probability', 'no snow'],
} as const;
type MapLayerId = keyof typeof LAYERS;
const layerOf = (sourceId?: string) => (Object.keys(LAYERS) as MapLayerId[]).find((layer) => sourceId?.startsWith(layer));

/** The ids of the sources that have a failed tile in view. */
export function useFailedSources(mapRef: RefObject<maplibregl.Map | null>, ready: boolean) {
  const [failed, setFailed] = useState<string[]>([]);
  const failedTiles = useRef(new Map<maplibregl.Tile, string>());

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const update = () => {
      for (const tile of failedTiles.current.keys()) {
        // A tile without a use is out of view, or its layer is off. It is asked for again when it is needed.
        if (tile.state !== 'errored' || tile.uses === 0) failedTiles.current.delete(tile);
      }
      const ids = [...new Set(failedTiles.current.values())];
      setFailed((prev) => (prev.join() === ids.join() ? prev : ids));
    };
    const onError = (e: maplibregl.ErrorEvent & { sourceId?: string; tile?: maplibregl.Tile }) => {
      console.warn('Map error', e.sourceId, e.error?.message);
      if (e.tile && e.sourceId && layerOf(e.sourceId)) failedTiles.current.set(e.tile, e.sourceId);
      update();
    };
    map.on('error', onError);
    map.on('render', update);
    return () => {
      map.off('error', onError);
      map.off('render', update);
      failedTiles.current.clear();
      setFailed([]);
    };
  }, [mapRef, ready]);

  /** Asks for all tiles of these sources again. */
  const reload = (sourceIds: string[]) => {
    for (const [tile, id] of failedTiles.current) if (sourceIds.includes(id)) failedTiles.current.delete(tile);
    setFailed((prev) => prev.filter((id) => !sourceIds.includes(id)));
    for (const id of sourceIds) {
      const source = mapRef.current?.getSource(id) as maplibregl.RasterTileSource | undefined;
      source?.setTiles(source.tiles);
    }
  };

  return { failed, reload, retry: () => reload(failed) };
}

/** Whether a layer still waits for tiles. Until they are there, an area without color says nothing. */
export function useLayerLoading(mapRef: RefObject<maplibregl.Map | null>, ready: boolean, sourceId: string | null) {
  const [loading, setLoading] = useState(sourceId !== null);

  useEffect(() => {
    const map = mapRef.current;
    setLoading(sourceId !== null);
    if (!map || !ready || !sourceId) return;
    const update = () => setLoading(!map.getSource(sourceId) || !map.isSourceLoaded(sourceId));
    // A frame is drawn after the layer is turned on, after every move and after every tile that arrives.
    // A tile that fails draws none.
    map.on('render', update);
    map.on('error', update);
    map.triggerRepaint();
    return () => {
      map.off('render', update);
      map.off('error', update);
    };
  }, [mapRef, ready, sourceId]);

  return loading;
}

export function MapLayerNotice({ sources, onRetry }: { sources: string[]; onRetry: () => void }) {
  const layers = [...new Set(sources.flatMap((id) => layerOf(id) ?? []))];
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
