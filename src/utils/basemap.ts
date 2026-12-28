import type * as maplibregl from 'maplibre-gl';
import type { Theme } from '../context/ThemeContext.tsx';

type CanvasLayer = 'Base' | 'Reference';

const canvasTiles = (layer: CanvasLayer, theme: Theme) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${theme === 'light' ? 'Light' : 'Dark'}_Gray_${layer}/MapServer/tile/{z}/{y}/{x}`;

// The gray canvas uses separate geography and transparent place-name tiles.
// Satellite imagery can share the labels without covering the imagery.
export function grayCanvas(layer: CanvasLayer, theme: Theme): maplibregl.RasterSourceSpecification {
  return {
    type: 'raster',
    tiles: [canvasTiles(layer, theme)],
    tileSize: 256,
    maxzoom: 16,
    attribution: 'Esri, HERE, Garmin, &copy; OpenStreetMap contributors, GIS user community',
  };
}

/** Changes a gray canvas source of an open map to the colors of a theme. */
export function setCanvasTheme(map: maplibregl.Map, sourceId: string, layer: CanvasLayer, theme: Theme) {
  const source = map.getSource(sourceId) as maplibregl.RasterTileSource | undefined;
  const tiles = canvasTiles(layer, theme);
  // Not `source.tiles`, which is empty until the source has loaded.
  if (source && source.serialize().tiles?.[0] !== tiles) source.setTiles([tiles]);
}
