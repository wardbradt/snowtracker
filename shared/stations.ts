import type { SnotelStationRef } from './types.ts';

const MAX_STATION_MI = 10;

/** Farther away, a station says little about the snow at the resort, so its numbers must not be shown as the resort's. */
export const isNearResort = (station: SnotelStationRef) => station.distanceMi <= MAX_STATION_MI;
