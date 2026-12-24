import type { RasterSourceSpecification } from 'maplibre-gl';

// The dark canvas uses separate geography and transparent place-name tiles.
// Satellite imagery can share the labels without covering the imagery.
export function darkCanvas(layer: 'Base' | 'Reference'): RasterSourceSpecification {
  return {
    type: 'raster',
    tiles: [
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_${layer}/MapServer/tile/{z}/{y}/{x}`,
    ],
    tileSize: 256,
    maxzoom: 16,
    attribution: 'Esri, HERE, Garmin, &copy; OpenStreetMap contributors, GIS user community',
  };
}
