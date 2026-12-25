import { useEffect, useState } from 'react';

const WPC = 'https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_prob_winter_precip/MapServer';
const SNOW_DEPTH = 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer';

/** The layers "probability of 4 inches of snow or more" for days 1 to 3. */
const WPC_LAYER = { 1: 1, 2: 6, 3: 11 };
export type WpcDay = keyof typeof WPC_LAYER;

// Large tiles need fewer requests.
export const NOAA_TILE_SIZE = 512;
const tiles = (service: string, layer: number) =>
  `noaa://${service.slice('https://'.length)}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=${NOAA_TILE_SIZE},${NOAA_TILE_SIZE}&format=png32&transparent=true&layers=show:${layer}&f=image`;
export const wpcTiles = (day: WpcDay) => tiles(WPC, WPC_LAYER[day]);
export const snowDepthTiles = tiles(SNOW_DEPTH, 0);

const query = (service: string, layer: number, fields: string) =>
  `${service}/${layer}/query?where=1%3D1&outFields=${fields}&returnGeometry=false&returnDistinctValues=true&f=json`;
export const wpcTimeUrl = (day: WpcDay) => query(WPC, WPC_LAYER[day], 'start_time,end_time');
export const snowDepthTimeUrl = query(SNOW_DEPTH, 2, 'idp_validtime');

/** NOAA's servers often answer 500 to one request and serve the next one. Throws when it stays that way. */
export async function fetchNoaa(url: string, signal?: AbortSignal): Promise<Response> {
  for (let pause = 200; ; pause *= 2) {
    const res = await fetch(url, { signal });
    if (res.ok) return res;
    if (res.status < 500 || pause > 1600) throw new Error(`NOAA answered ${res.status}`);
    await new Promise((resolve) => setTimeout(resolve, pause));
    signal?.throwIfAborted();
  }
}

/** The time that a NOAA layer is for. `until` is its end. */
export interface LayerTime {
  text: string;
  until: number;
}

interface Answer {
  features?: { attributes: { start_time?: string; end_time?: string; idp_validtime?: number } }[];
}

/**
 * Reads the time of a layer, for the visitor's clock: "Fri, Dec 25, 7 AM – Sat, Dec 26, 7 AM". 'nothing' when the
 * layer has no area at all, and null when NOAA does not say.
 */
export function readLayerTime(answer: Answer, timeZone?: string): LayerTime | 'nothing' | null {
  if (!answer.features) return null;
  const [first] = answer.features;
  if (!first) return 'nothing';
  const { start_time, end_time, idp_validtime } = first.attributes;
  // "2026-12-25 12:00:00" is in UTC.
  const times = idp_validtime ? [idp_validtime] : [start_time, end_time].map((t) => Date.parse(`${t?.replace(' ', 'T')}Z`));
  if (times.some(Number.isNaN)) return null;
  const format = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', timeZone } as const;
  return { text: times.map((t) => new Date(t).toLocaleString('en-US', format)).join(' – '), until: times.at(-1)! };
}

/** Undefined while it loads, null when it is unknown. Asked for again when `version` changes. */
export function useLayerTime(url: string | null, version: number): LayerTime | 'nothing' | null | undefined {
  const [state, setState] = useState<{ url: string; time: LayerTime | 'nothing' | null }>();
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    fetchNoaa(url)
      .then(async (res) => readLayerTime(await res.json()))
      .catch(() => null)
      .then((time) => {
        if (!cancelled) setState({ url, time });
      });
    return () => {
      cancelled = true;
    };
  }, [url, version]);
  return state?.url === url ? state?.time : undefined;
}
