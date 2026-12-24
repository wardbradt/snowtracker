type Ring = [number, number][];
type Geometry = { type?: string; coordinates?: unknown };

const KM_PER_DEGREE = 111.2;

function polygonsOf(geometry: unknown): Ring[][] {
  const g = geometry as Geometry | null;
  if (g?.type === 'Polygon') return [g.coordinates as Ring[]];
  if (g?.type === 'MultiPolygon') return g.coordinates as Ring[][];
  return [];
}

function ringContains(lat: number, lon: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[j];
    if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

/** 0 inside the area, otherwise the distance to its edge. Null when the geometry has no polygons. */
export function distanceToAreaKm(lat: number, lon: number, geometry: unknown): number | null {
  const polygons = polygonsOf(geometry);
  if (polygons.length === 0) return null;
  if (polygons.some(([outer, ...holes]) => ringContains(lat, lon, outer) && !holes.some((h) => ringContains(lat, lon, h)))) {
    return 0;
  }
  const lonScale = Math.cos((lat * Math.PI) / 180) * KM_PER_DEGREE;
  let nearest = Infinity;
  for (const ring of polygons.flat()) {
    for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - lon) * lonScale;
      const ay = (ring[i - 1][1] - lat) * KM_PER_DEGREE;
      const dx = (ring[i][0] - lon) * lonScale - ax;
      const dy = (ring[i][1] - lat) * KM_PER_DEGREE - ay;
      const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      nearest = Math.min(nearest, Math.hypot(ax + along * dx, ay + along * dy));
    }
  }
  return nearest;
}
