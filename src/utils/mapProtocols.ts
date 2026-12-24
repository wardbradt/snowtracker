import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

let protocolsRegistered = false;

// RainViewer's Universal Blue ramp anchors (dBZ low -> high)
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

function classifyRainViewerPixel(r: number, g: number, b: number): number {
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

function sampleAlpineRamp(t: number): [number, number, number, number] {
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

let blankPngPromise: Promise<ArrayBuffer> | null = null;
function getBlankTilePng(): Promise<ArrayBuffer> {
  if (!blankPngPromise) {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    blankPngPromise = new Promise<ArrayBuffer>((resolve) => {
      c.toBlob((blob) => {
        if (!blob) resolve(new ArrayBuffer(0));
        else blob.arrayBuffer().then(resolve);
      }, 'image/png');
    });
  }
  return blankPngPromise;
}

function canvasToArrayBuffer(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('Failed to encode tile PNG'));
      else blob.arrayBuffer().then(resolve, reject);
    }, 'image/png');
  });
}

async function fetchImageBitmapSafe(
  url: string,
  signal?: AbortSignal
): Promise<ImageBitmap | null> {
  const res = await fetch(url, { mode: 'cors', signal });
  if (!res.ok) return null;
  const blob = await res.blob();
  return createImageBitmap(blob);
}

/**
 * CalTopo / OpenSnow-style avalanche terrain slope-angle color classification:
 * - 27°-29°: Yellow
 * - 30°-31°: Amber-Orange
 * - 32°-34°: Orange
 * - 35°-45°: Crimson Red (prime slab avalanche zone)
 * - 46°-50°: Violet/Purple
 * - >50°: Deep Blue (cliffs/couloirs)
 */
function slopeAngleRgba(deg: number): [number, number, number, number] {
  if (deg < 27) return [0, 0, 0, 0];
  if (deg < 30) return [250, 204, 21, 128];
  if (deg < 32) return [245, 158, 11, 158];
  if (deg < 35) return [249, 115, 22, 182];
  if (deg <= 45) return [239, 68, 68, 204];
  if (deg <= 50) return [168, 85, 247, 212];
  return [59, 130, 246, 216];
}

export function ensureMapProtocols(): void {
  if (protocolsRegistered) return;
  // Vite fingerprints assets, so MapLibre cannot infer the worker path from the main bundle.
  maplibregl.setWorkerUrl(workerUrl);
  protocolsRegistered = true;

  // 1. Real-time global Slope Angle Shading from AWS Mapzen Terrarium DEM
  maplibregl.addProtocol('slope-angle', async (params, abortController) => {
    const match = params.url.match(/slope-angle:\/\/(\d+)\/(\d+)\/(\d+)/);
    if (!match) return { data: await getBlankTilePng() };

    const z = Number(match[1]);
    const x = Number(match[2]);
    const y = Number(match[3]);

    // Slope angle shading is most meaningful at mountain zoom >= 8
    if (z < 8) {
      return { data: await getBlankTilePng() };
    }

    const srcZ = Math.min(z, 14);
    const scale = Math.pow(2, z - srcZ);
    const srcX = Math.floor(x / scale);
    const srcY = Math.floor(y / scale);
    const maxTile = Math.pow(2, srcZ);
    const wrappedX = ((srcX % maxTile) + maxTile) % maxTile;
    if (srcY < 0 || srcY >= maxTile) {
      return { data: await getBlankTilePng() };
    }

    const demUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${srcZ}/${wrappedX}/${srcY}.png`;
    try {
      const bmp = await fetchImageBitmapSafe(demUrl, abortController.signal);
      if (!bmp) return { data: await getBlankTilePng() };

      const size = 256;
      const scratch = document.createElement('canvas');
      scratch.width = size;
      scratch.height = size;
      const sctx = scratch.getContext('2d', { willReadFrequently: true });
      if (!sctx) {
        bmp.close();
        return { data: await getBlankTilePng() };
      }

      const subW = bmp.width / scale;
      const subH = bmp.height / scale;
      const subX = (x - srcX * scale) * subW;
      const subY = (y - srcY * scale) * subH;
      sctx.drawImage(bmp, subX, subY, subW, subH, 0, 0, size, size);
      bmp.close();

      const srcData = sctx.getImageData(0, 0, size, size).data;
      const elev = new Float32Array(size * size);
      for (let i = 0, p = 0; i < srcData.length; i += 4, p++) {
        elev[p] = srcData[i] * 256 + srcData[i + 1] + srcData[i + 2] / 256 - 32768;
      }

      // Compute meters per pixel at tile center latitude
      const n = Math.PI - (2 * Math.PI * (y + 0.5)) / Math.pow(2, z);
      const latRad = Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
      const metersPerPixel = (156543.03392 * Math.cos(latRad)) / Math.pow(2, z);
      const inv8Res = 1 / Math.max(0.5, 8 * metersPerPixel);
      const radToDeg = 180 / Math.PI;

      const out = sctx.createImageData(size, size);
      const od = out.data;

      for (let py = 0; py < size; py++) {
        const y0 = py > 0 ? py - 1 : 0;
        const y2 = py < size - 1 ? py + 1 : size - 1;
        const row0 = y0 * size;
        const row1 = py * size;
        const row2 = y2 * size;

        for (let px = 0; px < size; px++) {
          const x0 = px > 0 ? px - 1 : 0;
          const x2 = px < size - 1 ? px + 1 : size - 1;

          const a = elev[row0 + x0];
          const b = elev[row0 + px];
          const c = elev[row0 + x2];
          const d = elev[row1 + x0];
          const f = elev[row1 + x2];
          const g = elev[row2 + x0];
          const h = elev[row2 + px];
          const k = elev[row2 + x2];

          const dzdx = (c + 2 * f + k - (a + 2 * d + g)) * inv8Res;
          const dzdy = (g + 2 * h + k - (a + 2 * b + c)) * inv8Res;
          const deg = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy)) * radToDeg;

          const [r, gr, bl, al] = slopeAngleRgba(deg);
          const oIdx = (row1 + px) * 4;
          od[oIdx] = r;
          od[oIdx + 1] = gr;
          od[oIdx + 2] = bl;
          od[oIdx + 3] = al;
        }
      }

      sctx.putImageData(out, 0, 0);
      return { data: await canvasToArrayBuffer(scratch) };
    } catch {
      return { data: await getBlankTilePng() };
    }
  });

  // 2. Alpine Dark-Mode Recolored RainViewer Radar Protocol (upscales past z7)
  maplibregl.addProtocol('alpine-radar', async (params, abortController) => {
    const qIdx = params.url.indexOf('?tpl=');
    if (qIdx < 0) return { data: await getBlankTilePng() };
    const coordMatch = params.url.slice(0, qIdx).match(/alpine-radar:\/\/(\d+)\/(\d+)\/(\d+)/);
    if (!coordMatch) return { data: await getBlankTilePng() };

    const z = Number(coordMatch[1]);
    const x = Number(coordMatch[2]);
    const y = Number(coordMatch[3]);
    const tpl = decodeURIComponent(params.url.slice(qIdx + 5));

    const srcZ = Math.min(z, 7);
    const scale = Math.pow(2, z - srcZ);
    const srcX = Math.floor(x / scale);
    const srcY = Math.floor(y / scale);
    const maxTile = Math.pow(2, srcZ);
    const wrappedX = ((srcX % maxTile) + maxTile) % maxTile;
    if (srcY < 0 || srcY >= maxTile) {
      return { data: await getBlankTilePng() };
    }

    const url = tpl
      .replace('{z}', String(srcZ))
      .replace('{x}', String(wrappedX))
      .replace('{y}', String(srcY));

    try {
      const bmp = await fetchImageBitmapSafe(url, abortController.signal);
      if (!bmp) return { data: await getBlankTilePng() };

      const size = 256;
      const scratch = document.createElement('canvas');
      scratch.width = size;
      scratch.height = size;
      const sctx = scratch.getContext('2d', { willReadFrequently: true });
      if (!sctx) {
        bmp.close();
        return { data: await getBlankTilePng() };
      }

      const subW = bmp.width / scale;
      const subH = bmp.height / scale;
      const subX = (x - srcX * scale) * subW;
      const subY = (y - srcY * scale) * subH;
      sctx.drawImage(bmp, subX, subY, subW, subH, 0, 0, size, size);
      bmp.close();

      const imgData = sctx.getImageData(0, 0, size, size);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3];
        if (a < 12) {
          d[i + 3] = 0;
          continue;
        }
        const t = classifyRainViewerPixel(d[i], d[i + 1], d[i + 2]);
        const [nr, ng, nb, na] = sampleAlpineRamp(t);
        d[i] = nr;
        d[i + 1] = ng;
        d[i + 2] = nb;
        d[i + 3] = Math.round(a * na);
      }
      sctx.putImageData(imgData, 0, 0);

      const finalCanvas = document.createElement('canvas');
      finalCanvas.width = size;
      finalCanvas.height = size;
      const fctx = finalCanvas.getContext('2d');
      if (fctx) {
        fctx.filter = 'blur(0.75px)';
        fctx.drawImage(scratch, 0, 0);
        fctx.filter = 'none';
        return { data: await canvasToArrayBuffer(finalCanvas) };
      }
      return { data: await canvasToArrayBuffer(scratch) };
    } catch {
      return { data: await getBlankTilePng() };
    }
  });
}
