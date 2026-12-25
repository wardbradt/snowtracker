import type { CustomLocationResult } from '../../shared/types.ts';

/**
 * Earlier versions saved every map pin as a place in the US, and the place search's mark for an unknown
 * height, -9999 m, as a height.
 */
export function cleanSavedPins(pins: CustomLocationResult[]): CustomLocationResult[] {
  return pins.map((pin) => ({
    ...pin,
    countryCode: pin.country === 'Custom' ? '' : pin.countryCode,
    elevationFt: pin.elevationFt !== null && pin.elevationFt < -1500 ? null : pin.elevationFt,
  }));
}
