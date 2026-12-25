// RainViewer's Universal Blue colors for rain, from weak to strong echoes. Its separate colors for snow are not among
// them and would all land in the lower half, so the tiles are asked for without those (`1_0` in the address).
const RV_STOPS: readonly [number, number, number, number][] = [
  [0x70, 0x6a, 0x58, 0.04],
  [0xb8, 0xa8, 0x78, 0.12],
  [0xd8, 0xc8, 0x90, 0.20],
  [0x88, 0xd8, 0xe8, 0.32],
  [0x18, 0xa8, 0xe0, 0.44],
  [0x00, 0x68, 0xa0, 0.56],
  [0x00, 0x3c, 0x68, 0.66],
  [0xf8, 0xe0, 0x00, 0.76],
  [0xf8, 0x80, 0x00, 0.86],
  [0xd8, 0x18, 0x00, 0.94],
  [0xe8, 0x60, 0xe8, 1.00],
];

// Alpine dark-mode radar palette: [t, r, g, b, alphaMultiplier]
const ALPINE_RAMP: readonly [number, number, number, number, number][] = [
  [0.00, 0x38, 0xbd, 0xf8, 0.00],
  [0.14, 0x7d, 0xd3, 0xfc, 0.28],
  [0.30, 0x38, 0xbd, 0xf8, 0.58],
  [0.48, 0x0e, 0xa5, 0xe9, 0.76],
  [0.64, 0x3b, 0x82, 0xf6, 0.85],
  [0.77, 0x63, 0x66, 0xf1, 0.91],
  [0.88, 0xa8, 0x55, 0xf7, 0.96],
  [1.00, 0xf4, 0x72, 0xb6, 0.98],
];

/** How strong the echo of a RainViewer color is, from 0 to 1. */
export function classifyRainViewerPixel(r: number, g: number, b: number): number {
  let bestDist = Infinity;
  let bestT = 0;
  for (let i = 0; i < RV_STOPS.length - 1; i++) {
    const [r0, g0, b0, t0] = RV_STOPS[i];
    const [r1, g1, b1, t1] = RV_STOPS[i + 1];
    const dr = r1 - r0;
    const dg = g1 - g0;
    const db = b1 - b0;
    const lenSq = dr * dr + dg * dg + db * db;
    let u = lenSq > 0 ? ((r - r0) * dr + (g - g0) * dg + (b - b0) * db) / lenSq : 0;
    if (u < 0) u = 0;
    else if (u > 1) u = 1;
    const pr = r0 + dr * u - r;
    const pg = g0 + dg * u - g;
    const pb = b0 + db * u - b;
    const dist = pr * pr + pg * pg + pb * pb;
    if (dist < bestDist) {
      bestDist = dist;
      bestT = t0 + (t1 - t0) * u;
    }
  }
  return bestT;
}

export function sampleAlpineRamp(t: number): [number, number, number, number] {
  if (t <= ALPINE_RAMP[0][0]) {
    return [ALPINE_RAMP[0][1], ALPINE_RAMP[0][2], ALPINE_RAMP[0][3], ALPINE_RAMP[0][4]];
  }
  for (let i = 0; i < ALPINE_RAMP.length - 1; i++) {
    const a = ALPINE_RAMP[i];
    const b = ALPINE_RAMP[i + 1];
    if (t <= b[0]) {
      const f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [
        Math.round(a[1] + (b[1] - a[1]) * f),
        Math.round(a[2] + (b[2] - a[2]) * f),
        Math.round(a[3] + (b[3] - a[3]) * f),
        a[4] + (b[4] - a[4]) * f,
      ];
    }
  }
  const last = ALPINE_RAMP[ALPINE_RAMP.length - 1];
  return [last[1], last[2], last[3], last[4]];
}
