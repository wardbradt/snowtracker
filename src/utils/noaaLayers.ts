import { useEffect, useState } from 'react';

const WPC = 'https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_prob_winter_precip/MapServer';
const SNOW_DEPTH = 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer';

/** The layers "probability of 4 inches of snow or more" for days 1 to 3. */
const WPC_LAYER = { 1: 1, 2: 6, 3: 11 };
export type WpcDay = keyof typeof WPC_LAYER;

// Large tiles, because NOAA refuses some of the many requests that small ones need.
export const NOAA_TILE_SIZE = 512;
const tiles = (service: string, layer: number) =>
  `${service}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=${NOAA_TILE_SIZE},${NOAA_TILE_SIZE}&format=png32&transparent=true&layers=show:${layer}&f=image`;
export const wpcTiles = (day: WpcDay) => tiles(WPC, WPC_LAYER[day]);
export const snowDepthTiles = tiles(SNOW_DEPTH, 0);

const query = (service: string, layer: number, fields: string) =>
  `${service}/${layer}/query?where=1%3D1&outFields=${fields}&returnGeometry=false&returnDistinctValues=true&f=json`;
export const wpcTimeUrl = (day: WpcDay) => query(WPC, WPC_LAYER[day], 'start_time,end_time');
export const snowDepthTimeUrl = query(SNOW_DEPTH, 2, 'idp_validtime');

interface Answer {
  features?: { attributes: { start_time?: string; end_time?: string; idp_validtime?: number } }[];
}

/**
 * The time a NOAA layer is for, on the visitor's clock: "Fri 7 AM – Sat 7 AM". 'nothing' when the layer has no
 * area at all, and null when NOAA does not say.
 */
export function readLayerTime(answer: Answer, timeZone?: string): string | null {
  if (!answer.features) return null;
  const [first] = answer.features;
  if (!first) return 'nothing';
  const { start_time, end_time, idp_validtime } = first.attributes;
  // "2026-12-25 12:00:00" is in UTC.
  const times = idp_validtime ? [idp_validtime] : [start_time, end_time].map((t) => Date.parse(`${t?.replace(' ', 'T')}Z`));
  if (times.some(Number.isNaN)) return null;
  return times.map((t) => new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', timeZone })).join(' – ');
}

/** Undefined while it loads, null when it is unknown. Asked for again when `version` changes. */
export function useLayerTime(url: string | null, version: number): string | null | undefined {
  const [state, setState] = useState<{ url: string; time: string | null }>();
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    fetch(url)
      .then(async (res) => (res.ok ? readLayerTime(await res.json()) : null))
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
