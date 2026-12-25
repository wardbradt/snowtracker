import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { fetchNoaa } from './noaaLayers.ts';
import { classifyRainViewerPixel, sampleAlpineRamp } from './radarColors.ts';

let protocolsRegistered = false;

/** RainViewer's pictures have this size. Smaller tiles would ask for each picture several times and reach its limit of requests. */
export const RADAR_TILE_SIZE = 512;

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

/** Throws when a tile cannot be loaded. A blank tile instead would read as gentle terrain or dry weather. */
async function fetchTileImage(url: string, signal?: AbortSignal): Promise<ImageBitmap> {
  const res = await fetch(url, { mode: 'cors', signal });
  if (!res.ok) throw new Error(`Map tile answered ${res.status}`);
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

    const demUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
    const bmp = await fetchTileImage(demUrl, abortController.signal);

    const size = 256;
    const scratch = document.createElement('canvas');
    scratch.width = size;
    scratch.height = size;
    const sctx = scratch.getContext('2d', { willReadFrequently: true });
    if (!sctx) throw new Error('No canvas for map tiles');

    // Drawn at its own size, because smoothing the encoded colors would invent heights.
    sctx.drawImage(bmp, 0, 0);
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
  });

  // MapLibre says nothing about a tile that answers 404. An error from here is always reported.
  maplibregl.addProtocol('noaa', async (params, abortController) => {
    const res = await fetchNoaa(params.url.replace('noaa://', 'https://'), abortController.signal);
    return { data: await res.arrayBuffer() };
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

    const bmp = await fetchTileImage(url, abortController.signal);

    const size = RADAR_TILE_SIZE;
    const scratch = document.createElement('canvas');
    scratch.width = size;
    scratch.height = size;
    const sctx = scratch.getContext('2d', { willReadFrequently: true });
    if (!sctx) throw new Error('No canvas for map tiles');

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
  });
}
