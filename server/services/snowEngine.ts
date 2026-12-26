import { completeSum } from '../../shared/weatherExplorer.ts';
import type {
  DailyForecastPoint,
  HourlyForecastPoint,
  ModelSummary,
  Confidence,
  PowderQuality,
  Resort,
  WeatherModelId,
} from '../../shared/types.ts';

export type ModelProfile = 'north-america' | 'europe' | 'japan';

export interface WeatherModelConfig {
  id: WeatherModelId;
  name: string;
  shortName: string;
  description: string;
  color: string;
  weight: number;
}

export const WEATHER_MODELS: WeatherModelConfig[] = [
  {
    id: 'ncep_nbm_conus',
    name: 'NOAA NBM (2.5km)',
    shortName: 'NBM 2.5km',
    description: 'NOAA National Blend of Models — 2.5 km mountain-calibrated bias-corrected blend',
    color: '#38bdf8',
    weight: 0.45,
  },
  {
    id: 'ecmwf_ifs025',
    name: 'ECMWF (Euro)',
    shortName: 'Euro',
    description: 'European Centre medium-range global model (0.25°)',
    color: '#a78bfa',
    weight: 0.22,
  },
  {
    id: 'gfs_seamless',
    name: 'NOAA GFS',
    shortName: 'GFS',
    description: 'NOAA Global Forecast System seamless blend',
    color: '#34d399',
    weight: 0.15,
  },
  {
    id: 'gem_seamless',
    name: 'GEM (Canadian)',
    shortName: 'GEM',
    description: 'Environment Canada Global Environmental Multiscale',
    color: '#fbbf24',
    weight: 0.10,
  },
  {
    id: 'icon_seamless',
    name: 'ICON (DWD)',
    shortName: 'ICON',
    description: 'German Weather Service global/regional model (ICON-D2 2.2 km in Alps)',
    color: '#fb7185',
    weight: 0.08,
  },
];

const EUROPE_WEATHER_MODELS: WeatherModelConfig[] = [
  {
    id: 'meteoswiss_icon_seamless',
    name: 'MeteoSwiss ICON-CH (1–2km)',
    shortName: 'ICON-CH',
    description: 'MeteoSwiss high-resolution 1–2 km Alpine mountain model',
    color: '#38bdf8',
    weight: 0.30,
  },
  {
    id: 'meteofrance_seamless',
    name: 'Météo-France (AROME/ARPEGE)',
    shortName: 'Météo-Fr.',
    description: 'AROME at 1.3 km in and around France, the global ARPEGE elsewhere',
    color: '#fbbf24',
    weight: 0.22,
  },
  {
    id: 'ecmwf_ifs025',
    name: 'ECMWF (Euro)',
    shortName: 'Euro',
    description: 'European Centre medium-range global model (0.25°)',
    color: '#a78bfa',
    weight: 0.22,
  },
  {
    id: 'icon_seamless',
    name: 'DWD ICON (D2/EU)',
    shortName: 'ICON',
    description: 'ICON-D2 at 2.2 km in Central Europe and the Alps, ICON-EU elsewhere',
    color: '#fb7185',
    weight: 0.16,
  },
  {
    id: 'gfs_seamless',
    name: 'NOAA GFS',
    shortName: 'GFS',
    description: 'NOAA Global Forecast System seamless blend',
    color: '#34d399',
    weight: 0.10,
  },
];

const JAPAN_WEATHER_MODELS: WeatherModelConfig[] = [
  {
    id: 'jma_seamless',
    name: 'JMA MSM (5km)',
    shortName: 'JMA 5km',
    description: 'Japan Meteorological Agency 5 km mesoscale mountain model + GSM',
    color: '#38bdf8',
    weight: 0.38,
  },
  {
    id: 'ecmwf_ifs025',
    name: 'ECMWF (Euro)',
    shortName: 'Euro',
    description: 'European Centre medium-range global model (0.25°)',
    color: '#a78bfa',
    weight: 0.24,
  },
  {
    id: 'gfs_seamless',
    name: 'NOAA GFS',
    shortName: 'GFS',
    description: 'NOAA Global Forecast System seamless blend',
    color: '#34d399',
    weight: 0.16,
  },
  {
    id: 'gem_seamless',
    name: 'GEM (Canadian)',
    shortName: 'GEM',
    description: 'Environment Canada Global Environmental Multiscale',
    color: '#fbbf24',
    weight: 0.11,
  },
  {
    id: 'icon_seamless',
    name: 'ICON (DWD)',
    shortName: 'ICON',
    description: 'German Weather Service global model',
    color: '#fb7185',
    weight: 0.11,
  },
];

export function getModelProfileForLocation(
  resort: Pick<Resort, 'lat' | 'lon'> & Partial<Pick<Resort, 'region'>>
): ModelProfile {
  if (
    resort.region === 'europe' ||
    (resort.lon >= -12 && resort.lon <= 35 && resort.lat >= 35 && resort.lat <= 72)
  ) {
    return 'europe';
  }
  if (
    resort.region === 'japan' ||
    (resort.lon >= 125 && resort.lon <= 150 && resort.lat >= 30 && resort.lat <= 47)
  ) {
    return 'japan';
  }
  return 'north-america';
}

export function getModelsForProfile(profile: ModelProfile): WeatherModelConfig[] {
  if (profile === 'europe') return EUROPE_WEATHER_MODELS;
  if (profile === 'japan') return JAPAN_WEATHER_MODELS;
  return WEATHER_MODELS;
}

export function isHighResRegionalModel(id: WeatherModelId): boolean {
  return (
    id === 'meteoswiss_icon_seamless' ||
    id === 'meteofrance_seamless' ||
    id === 'jma_seamless'
  );
}

/**
 * Stull (2011) wet-bulb temperature approximation from air temperature (°F)
 * and relative humidity (%). Critical for Sierra/Wasatch snow lines because
 * dry mountain air (e.g., 36°F at 40% RH) has a wet-bulb ~28.5°F and still
 * falls as snow via evaporative cooling.
 */
export function computeWetBulbF(tempF: number, humidityPct: number): number {
  const rh = Math.max(5, Math.min(100, humidityPct));
  const tC = ((tempF - 32) * 5) / 9;
  const twC =
    tC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
    Math.atan(tC + rh) -
    Math.atan(rh - 1.676331) +
    0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) -
    4.686035;
  return round1((twC * 9) / 5 + 32);
}

/**
 * Standard NWS wind chill formula (°F) for cold mountain conditions.
 */
export function computeFeelsLikeF(tempF: number, windMph: number): number {
  if (tempF <= 50 && windMph >= 3) {
    const vPow = Math.pow(windMph, 0.16);
    return round1(35.74 + 0.6215 * tempF - 35.75 * vPow + 0.4275 * tempF * vPow);
  }
  return round1(tempF);
}

/**
 * Finds the exact index in Open-Meteo's local-time ISO array (`YYYY-MM-DDTHH:00`)
 * matching the resort's current local wall-clock hour, immune to server UTC timezone!
 */
export function findLocalNowIndex(
  times: string[],
  utcOffsetSeconds: number
): { index: number; localTimeIso: string } {
  const shifted = new Date(Date.now() + utcOffsetSeconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const targetHourIso = `${shifted.getUTCFullYear()}-${pad(
    shifted.getUTCMonth() + 1
  )}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:00`;

  const exactIdx = times.indexOf(targetHourIso);
  if (exactIdx >= 0) {
    return { index: exactIdx, localTimeIso: targetHourIso };
  }

  // Fallback: first timestamp >= targetHourIso
  const nextIdx = times.findIndex((t) => t >= targetHourIso);
  if (nextIdx >= 0) {
    return { index: nextIdx, localTimeIso: times[nextIdx] };
  }

  return { index: 0, localTimeIso: times[0] ?? targetHourIso };
}

/**
 * Kuchera-inspired dynamic Snow-to-Liquid Ratio (SLR) driven by wet-bulb
 * temperature (°F) and wind speed (mph) at the queried mountain elevation.
 */
export function computeDynamicSLR(wetBulbF: number, windMph: number): number {
  if (wetBulbF >= 34.5) return 0; // Pure rain

  let baseSlr: number;
  if (wetBulbF >= 32) {
    baseSlr = 4.5 + ((34.5 - wetBulbF) / 2.5) * 2.8; // ~4.5 to 7.3
  } else if (wetBulbF >= 27) {
    baseSlr = 7.3 + ((32 - wetBulbF) / 5) * 3.5; // 7.3 to 10.8
  } else if (wetBulbF >= 19) {
    baseSlr = 10.8 + ((27 - wetBulbF) / 8) * 4.2; // 10.8 to 15.0
  } else if (wetBulbF >= 9) {
    // Dendritic growth zone — blower powder!
    baseSlr = 15.0 + ((19 - wetBulbF) / 10) * 4.2; // 15.0 to 19.2
  } else if (wetBulbF >= 0) {
    baseSlr = 16.8 + (wetBulbF / 9) * 2.0; // 16.8 to 18.8
  } else {
    baseSlr = 15.2;
  }

  // Wind fracturing / packing penalty above 18 mph
  const windPenalty =
    windMph > 18 ? Math.min(0.32, ((windMph - 18) / 45) * 0.32) : 0;

  return Math.round(baseSlr * (1 - windPenalty) * 10) / 10;
}

const FREEZING_RAIN = [56, 57, 66, 67];

/**
 * The weather code comes from one model. It decides about sky, fog, ice and thunder, but whether snow or rain
 * falls has to match the blended amounts beside it. Otherwise a dry, freezing day can get a rain cloud.
 */
export function matchWeatherCode(
  code: number | null,
  h: { precipIn: number; snowIn: number; rainIn: number; cloudCoverPct: number | null }
): number | null {
  if (code === null || code >= 95 || FREEZING_RAIN.includes(code)) return code;
  const saysFalling = code > 48;
  if (saysFalling && h.precipIn < 0.002 && h.snowIn < 0.02) {
    if (h.cloudCoverPct === null) return 3;
    return h.cloudCoverPct < 10 ? 0 : h.cloudCoverPct < 85 ? 2 : 3;
  }
  if (!saysFalling && h.precipIn < 0.01) return code;

  const showers = code >= 80;
  const saysSnow = (code >= 71 && code <= 77) || code >= 85;
  if (h.rainIn < h.precipIn * 0.1) return saysSnow ? code : showers ? 85 : 71;
  if (h.rainIn > h.precipIn * 0.9) return saysFalling && !saysSnow ? code : showers ? 80 : 61;
  return saysFalling ? code : 61;
}

/**
 * Fraction of total precipitation falling as snow vs rain using wet-bulb temp (°F).
 */
export function computeSnowFraction(wetBulbF: number): number {
  if (wetBulbF <= 30.0) return 1.0;
  if (wetBulbF >= 35.0) return 0.0;
  return (35.0 - wetBulbF) / 5.0;
}

export function computePowderQuality(params: {
  snowIn: number;
  rainIn: number;
  avgSlr: number;
  maxWindMph: number;
  avgTempF: number;
}): PowderQuality {
  const { snowIn, rainIn, avgSlr, maxWindMph, avgTempF } = params;

  if (snowIn < 0.25 && rainIn >= 0.1) {
    return {
      score: 0,
      label: 'Rain / No Snow',
      color: '#f97316',
      avgSlr: Math.round(avgSlr * 10) / 10,
      summary: 'Rain is forecast at this elevation, with little or no snow.',
    };
  }

  if (snowIn < 0.25) {
    return {
      score: 0,
      label: 'Dry / No Snow',
      color: '#64748b',
      avgSlr: Math.round(avgSlr * 10) / 10,
      summary: 'Minimal or no fresh accumulation expected.',
    };
  }

  const rainRatio = rainIn / Math.max(0.01, rainIn + snowIn / Math.max(8, avgSlr));

  if (rainRatio > 0.22 || avgTempF > 33.5) {
    return {
      score: Math.max(15, Math.round(35 - rainRatio * 30)),
      label: 'Wet / Mixed',
      color: '#f97316',
      avgSlr: Math.round(avgSlr * 10) / 10,
      summary: 'Marginal wet-bulb temperatures — expect wet snow or rain mix near this elevation.',
    };
  }

  let score = 45;
  if (avgSlr >= 15) score += 38;
  else if (avgSlr >= 12.5) score += 30;
  else if (avgSlr >= 10) score += 20;
  else score += 8;

  score += Math.min(17, snowIn * 1.4);

  if (maxWindMph > 35) score -= 22;
  else if (maxWindMph > 25) score -= 12;
  else if (maxWindMph > 18) score -= 5;

  // Cold air makes light snow of any amount, but an inch or two is no powder day.
  const isLittle = snowIn < 3;
  if (isLittle) score = Math.min(score, snowIn * 10);
  score = Math.max(isLittle ? 1 : 10, Math.min(100, Math.round(score)));

  // Wind builds slabs from any amount of snow, so a big storm must not outscore the warning.
  if (maxWindMph > 35 || (maxWindMph >= 34 && score < 72)) {
    return {
      score,
      label: 'Wind-Affected',
      color: '#eab308',
      avgSlr: Math.round(avgSlr * 10) / 10,
      summary: `Strong ridge winds (~${Math.round(maxWindMph)} mph) will transport and slab fresh snow.`,
    };
  }

  if (isLittle) {
    return {
      score,
      label: 'Little New Snow',
      color: '#94a3b8',
      avgSlr: Math.round(avgSlr * 10) / 10,
      summary: `Only ${snowIn.toFixed(1)}" in total, too little to ski as powder.`,
    };
  }

  if (avgSlr >= 14.5 && score >= 78) {
    return {
      score,
      label: 'Blower Pow',
      color: '#38bdf8',
      avgSlr: Math.round(avgSlr * 10) / 10,
      summary: `Ultra-light ${avgSlr.toFixed(1)}:1 crystal density with cold wet-bulb temps${snowIn >= 12 ? ' — snorkel conditions' : ''}.`,
    };
  }

  if (avgSlr >= 12 && score >= 65) {
    return {
      score,
      label: 'Cold Dry Powder',
      color: '#60a5fa',
      avgSlr: Math.round(avgSlr * 10) / 10,
      summary: `Light ${avgSlr.toFixed(1)}:1 dry powder with great float and soft turns.`,
    };
  }

  if (avgSlr >= 9.5) {
    return {
      score,
      label: 'Creamy Powder',
      color: '#818cf8',
      avgSlr: Math.round(avgSlr * 10) / 10,
      summary: `Supportive ${avgSlr.toFixed(1)}:1 creamy snow that skis fast and covers base well.`,
    };
  }

  return {
    score,
    label: 'Dense / Sierra Cement',
    color: '#a78bfa',
    avgSlr: Math.round(avgSlr * 10) / 10,
    summary: `Higher-moisture ${avgSlr.toFixed(1)}:1 snowpack builder — heavier turns, great base.`,
  };
}

export function computeConfidence(values: number[]): Confidence | null {
  const valid = values.filter((v) => Number.isFinite(v));
  if (valid.length < 2) return null;
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  if (mean < 0.8) return 'High';
  const variance =
    valid.reduce((acc, v) => acc + (v - mean) ** 2, 0) / valid.length;
  const std = Math.sqrt(variance);
  const cv = std / Math.max(0.5, mean);
  if (cv <= 0.25 || std <= 1.2) return 'High';
  if (cv <= 0.50 || std <= 3.0) return 'Medium';
  return 'Low';
}

/**
 * The lowest and highest forecast. One model alone has no spread to show. The blend counts too: it also
 * uses models that end within the period, so it can lie outside the models that cover all of it.
 */
export function modelRange(totals: number[], blend: number | null): { min: number | null; max: number | null } {
  if (totals.length < 2) return { min: null, max: null };
  const all = blend === null ? totals : [...totals, blend];
  return { min: round1(Math.min(...all)), max: round1(Math.max(...all)) };
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function getDayName(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

interface OpenMeteoHourlyPayload {
  time: string[];
  [key: string]: (number | null)[] | string[];
}

function getSeries(
  hourly: OpenMeteoHourlyPayload,
  field: string,
  model: WeatherModelId
): (number | null)[] {
  const key = `${field}_${model}`;
  const raw = hourly[key] ?? hourly[field];
  return Array.isArray(raw) ? (raw as (number | null)[]) : [];
}

/**
 * Core APEX Blend Engine (v2 with Wet-Bulb Snow Level & Kuchera SLR).
 *
 * Hours and days that no model covers are left out instead of being filled in. The hours returned
 * run without gaps around `nowIndex`, and the days run without gaps from today. Throws when there
 * is no data for right now or for today.
 */
export function buildApexForecast(params: {
  hourly: OpenMeteoHourlyPayload;
  queriedElevationFt: number;
  nowIndex?: number;
  profile?: ModelProfile;
}): {
  hourlyPoints: HourlyForecastPoint[];
  /** Position of the current hour in `hourlyPoints`. */
  nowIndex: number;
  dailyPoints: DailyForecastPoint[];
  /** Only the hours of today that are still to come. Null in the last hour of the day. */
  todayLeft: DailyForecastPoint | null;
  modelSummaries: ModelSummary[];
} {
  const { hourly, queriedElevationFt, nowIndex = 0, profile = 'north-america' } = params;
  const times = hourly.time ?? [];
  const profileModels = getModelsForProfile(profile);

  const modelHourlySnow: Record<WeatherModelId, number[]> = {
    ncep_nbm_conus: [],
    ecmwf_ifs025: [],
    gfs_seamless: [],
    gem_seamless: [],
    icon_seamless: [],
    meteoswiss_icon_seamless: [],
    meteofrance_seamless: [],
    jma_seamless: [],
  };

  /** Rain of each model by hour, in inches. */
  const modelHourlyRain: Partial<Record<WeatherModelId, number[]>> = {};
  const points: (HourlyForecastPoint | null)[] = [];
  /** The blended wind misses three of four windy days at mountain stations, the strongest model fewer than half. */
  const strongestWind: number[] = [];
  let cumulativeSnow = 0;

  for (let i = 0; i < times.length; i++) {
    let weightedSnow = 0;
    let weightSum = 0;
    let weightedTemp = 0;
    let tempWeightSum = 0;
    let weightedRh = 0;
    let rhWeightSum = 0;
    let weightedPrecip = 0;
    let precipWeightSum = 0;
    let weightedWind = 0;
    let windWeightSum = 0;
    strongestWind[i] = 0;
    let weightedPop = 0;
    let popWeightSum = 0;
    let precipModelCount = 0;
    let wetModelCount = 0;
    let maxGust = 0;
    let weightedGust = 0;
    let gustWeightSum = 0;
    let weightedRawSnow = 0;

    for (const m of profileModels) {
      const tempArr = getSeries(hourly, 'temperature_2m', m.id);
      const rhArr = getSeries(hourly, 'relative_humidity_2m', m.id);
      const precipArr = getSeries(hourly, 'precipitation', m.id);
      const popArr = getSeries(hourly, 'precipitation_probability', m.id);
      const rawSnowArr = getSeries(hourly, 'snowfall', m.id);
      const windArr = getSeries(hourly, 'wind_speed_10m', m.id);
      const gustArr = getSeries(hourly, 'wind_gusts_10m', m.id);

      const t = tempArr[i];
      const rh = rhArr[i];
      const p = precipArr[i];
      const pop = popArr[i];
      const rs = rawSnowArr[i];
      const w = windArr[i];
      const g = gustArr[i];

      if (t !== null && t !== undefined) {
        weightedTemp += t * m.weight;
        tempWeightSum += m.weight;
      }
      if (rh !== null && rh !== undefined) {
        weightedRh += rh * m.weight;
        rhWeightSum += m.weight;
      }
      if (w !== null && w !== undefined) {
        weightedWind += w * m.weight;
        windWeightSum += m.weight;
        strongestWind[i] = Math.max(strongestWind[i], w);
      }
      if (pop !== null && pop !== undefined) {
        weightedPop += pop * m.weight;
        popWeightSum += m.weight;
      }
      if (p !== null && p !== undefined) {
        precipModelCount++;
        if (p >= 0.004) wetModelCount++;
      }
      if (g !== null && g !== undefined) {
        maxGust = Math.max(maxGust, g);
        weightedGust += g * m.weight;
        gustWeightSum += m.weight;
      }

      if (p != null && t != null && rh != null && w != null) {
        const tw = computeWetBulbF(t, rh);
        const slr = computeDynamicSLR(tw, w);
        const snowFrac = computeSnowFraction(tw);
        const slrSnow = p * snowFrac * slr;
        const nativeSnow = rs !== null && rs !== undefined ? rs : slrSnow;
        (modelHourlyRain[m.id] ??= [])[i] = p * (1 - snowFrac);
        // Trust NOAA NBM 2.5km native snowfall heavily (85%), high-res Alpine/Japan regional
        // models at 65% native + 35% wet-bulb SLR, and coarse global models at 45% native + 55% SLR.
        const modelSnow =
          m.id === 'ncep_nbm_conus'
            ? Math.max(0, nativeSnow * 0.85 + slrSnow * 0.15)
            : isHighResRegionalModel(m.id)
            ? p > 0.001
              ? Math.max(0, nativeSnow * 0.65 + slrSnow * 0.35)
              : 0
            : p > 0.001
            ? Math.max(0, slrSnow * 0.55 + nativeSnow * 0.45)
            : 0;

        modelHourlySnow[m.id].push(modelSnow);
        weightedSnow += modelSnow * m.weight;
        weightedRawSnow += nativeSnow * m.weight;
        weightSum += m.weight;
        weightedPrecip += p * m.weight;
        precipWeightSum += m.weight;
      } else if (m.id === 'ncep_nbm_conus' && rs !== null && rs !== undefined) {
        const modelSnow = Math.max(0, rs);
        modelHourlySnow[m.id].push(modelSnow);
        weightedSnow += modelSnow * m.weight;
        weightedRawSnow += modelSnow * m.weight;
        weightSum += m.weight;
      } else {
        modelHourlySnow[m.id].push(NaN);
      }
    }

    if (!(tempWeightSum > 0 && rhWeightSum > 0 && windWeightSum > 0 && precipWeightSum > 0)) {
      points.push(null);
      continue;
    }
    const tempF = weightedTemp / tempWeightSum;
    const humidityPct = weightedRh / rhWeightSum;
    const wetBulbF = computeWetBulbF(tempF, humidityPct);
    const windMph = weightedWind / windWeightSum;
    const feelsLikeF = computeFeelsLikeF(tempF, windMph);
    const precipIn = weightedPrecip / precipWeightSum;
    const precipProbPct =
      popWeightSum > 0
        ? Math.round(weightedPop / popWeightSum)
        : precipModelCount > 0
        ? Math.round((wetModelCount / precipModelCount) * 100)
        : null;
    const snowIn = weightedSnow / weightSum;
    const rawModelSnowIn = weightedRawSnow / weightSum;
    const slr = computeDynamicSLR(wetBulbF, windMph);
    const snowFrac = computeSnowFraction(wetBulbF);
    const rainIn = precipIn * (1 - snowFrac);

    const pickFirstValid = (field: string): number | null => {
      for (const m of profileModels) {
        const v = getSeries(hourly, field, m.id)[i];
        if (v !== null && v !== undefined) return v;
      }
      return null;
    };

    // Wet-bulb adjusted snow level (3.3°F/1000ft moist lapse rate from wet-bulb 32.5°F)
    const lapseEstimatedFL = queriedElevationFt + ((tempF - 32) / 3.5) * 1000;
    const freezingLevelFt = Math.max(
      0,
      Math.round(pickFirstValid('freezing_level_height') ?? lapseEstimatedFL)
    );
    const wetBulbSnowLevelFt = Math.max(
      0,
      Math.round(queriedElevationFt + ((wetBulbF - 32.5) / 3.3) * 1000)
    );
    const snowLevelFt = Math.max(
      0,
      Math.round((Math.max(0, freezingLevelFt - 900) * 0.45 + wetBulbSnowLevelFt * 0.55) / 100) * 100
    );

    const windDirDeg = pickFirstValid('wind_direction_10m');
    const cloudCoverPct = pickFirstValid('cloud_cover');
    const weatherCode = matchWeatherCode(pickFirstValid('weather_code'), { precipIn, snowIn, rainIn, cloudCoverPct });

    // Snowfall is stamped at the end of its hour, so the current stamp is already past.
    if (i > nowIndex) {
      cumulativeSnow += snowIn;
    }

    points.push({
      time: times[i],
      tempF: round1(tempF),
      feelsLikeF,
      wetBulbF,
      precipIn: Math.round(precipIn * 1000) / 1000,
      precipProbPct,
      snowIn: Math.round(snowIn * 100) / 100,
      rawModelSnowIn: Math.round(rawModelSnowIn * 100) / 100,
      rainIn: Math.round(rainIn * 1000) / 1000,
      slr: round1(slr),
      windMph: round1(windMph),
      windGustMph: round1(Math.max(windMph, maxGust)),
      windGustLikelyMph: round1(Math.max(windMph, gustWeightSum > 0 ? (maxGust + weightedGust / gustWeightSum) / 2 : 0)),
      windDirDeg: windDirDeg === null ? null : Math.round(windDirDeg),
      freezingLevelFt,
      snowLevelFt,
      cloudCoverPct: cloudCoverPct === null ? null : Math.round(cloudCoverPct),
      humidityPct: Math.round(humidityPct),
      weatherCode,
      cumulativeSnowIn: i > nowIndex ? round1(cumulativeSnow) : 0,
    });
  }

  if (!points[nowIndex]) throw new Error('No weather model has data for the current hour');
  let first = nowIndex;
  let end = nowIndex + 1;
  while (first > 0 && points[first - 1]) first--;
  while (end < points.length && points[end]) end++;
  const hourlyPoints = points.slice(first, end).filter((p) => p !== null);

  // Group hourly points into days (YYYY-MM-DD)
  const dayIndicesMap = new Map<string, number[]>();
  for (let i = 0; i < times.length; i++) {
    const dateKey = times[i].slice(0, 10);
    const list = dayIndicesMap.get(dateKey);
    if (list) list.push(i);
    else dayIndicesMap.set(dateKey, [i]);
  }

  const dailyPoints: DailyForecastPoint[] = [];
  const today = times[nowIndex].slice(0, 10);

  const summarizeHours = (date: string, indices: number[]): DailyForecastPoint | null => {
    const dayHours = indices.map((i) => points[i]).filter((p) => p !== null);
    if (dayHours.length !== indices.length || dayHours.length === 0) return null;
    const windMaxMph = Math.max(...indices.map((i) => strongestWind[i]));

    let snowIn = 0;
    let earlySnowIn = 0;
    let amSnowIn = 0;
    let pmSnowIn = 0;
    let eveningSnowIn = 0;
    let rainIn = 0;
    let precipIn = 0;
    let tempHighF = -999;
    let tempLowF = 999;
    let windGustMaxMph = 0;
    let snowLevelSum = 0;
    let wetLevelSum = 0;
    let rainLevelSum = 0;
    let slrWeightedSum = 0;
    let slrWeightTotal = 0;
    let tempSnowWeighted = 0;
    let worstCode: number | null = null;

    for (const h of dayHours) {
      const hourNum = Number(h.time.slice(11, 13));
      snowIn += h.snowIn;
      // Snowfall is stamped at the end of its hour, so 06:00 is the last hour before 6 AM.
      if (hourNum <= 6) earlySnowIn += h.snowIn;
      else if (hourNum <= 12) amSnowIn += h.snowIn;
      else if (hourNum <= 18) pmSnowIn += h.snowIn;
      else eveningSnowIn += h.snowIn;

      rainIn += h.rainIn;
      precipIn += h.precipIn;
      if (h.tempF > tempHighF) tempHighF = h.tempF;
      if (h.tempF < tempLowF) tempLowF = h.tempF;
      if (h.windGustMph > windGustMaxMph) windGustMaxMph = h.windGustMph;
      snowLevelSum += h.snowLevelFt;
      wetLevelSum += h.snowLevelFt * h.precipIn;
      rainLevelSum += h.snowLevelFt * h.rainIn;
      if (h.snowIn > 0.01) {
        slrWeightedSum += h.slr * h.snowIn;
        tempSnowWeighted += h.wetBulbF * h.snowIn;
        slrWeightTotal += h.snowIn;
      }
      if (h.weatherCode !== null && h.weatherCode > (worstCode ?? -1)) worstCode = h.weatherCode;
    }

    const modelSnow: DailyForecastPoint['modelSnow'] = {};
    const validModelTotals: number[] = [];
    let rainyModels = 0;

    for (const m of profileModels) {
      let sum = 0;
      let count = 0;
      for (const idx of indices) {
        const v = modelHourlySnow[m.id][idx];
        if (Number.isFinite(v)) {
          sum += v;
          count++;
        }
      }
      if (count === indices.length) {
        const rounded = round1(sum);
        modelSnow[m.id] = rounded;
        validModelTotals.push(rounded);
        if (indices.reduce((rain, idx) => rain + (modelHourlyRain[m.id]?.[idx] ?? 0), 0) >= 0.1) rainyModels++;
      }
    }

    const avgSlr =
      slrWeightTotal > 0
        ? slrWeightedSum / slrWeightTotal
        : computeDynamicSLR((tempHighF + tempLowF) / 2, windMaxMph);
    const avgStormTemp =
      slrWeightTotal > 0
        ? tempSnowWeighted / slrWeightTotal
        : (tempHighF + tempLowF) / 2;

    const range = modelRange(validModelTotals, snowIn);

    return {
      date,
      dayName: getDayName(date),
      snowIn: round1(snowIn),
      snowMinIn: range.min,
      snowMaxIn: range.max,
      earlySnowIn: round1(earlySnowIn),
      amSnowIn: round1(amSnowIn),
      pmSnowIn: round1(pmSnowIn),
      eveningSnowIn: round1(eveningSnowIn),
      rainIn: Math.round(rainIn * 100) / 100,
      rainyModels,
      precipIn: Math.round(precipIn * 100) / 100,
      tempHighF: Math.round(tempHighF),
      tempLowF: Math.round(tempLowF),
      windMaxMph: Math.round(windMaxMph),
      windGustMaxMph: Math.round(windGustMaxMph),
      snowLevelAvgFt: Math.round(precipIn >= 0.01 ? wetLevelSum / precipIn : snowLevelSum / indices.length),
      rainLevelFt: rainIn >= 0.01 ? Math.round(rainLevelSum / rainIn) : null,
      avgSlr: round1(avgSlr),
      powderQuality: computePowderQuality({
        snowIn,
        rainIn,
        avgSlr,
        maxWindMph: windMaxMph,
        avgTempF: avgStormTemp,
      }),
      confidence: computeConfidence(validModelTotals),
      weatherCode: worstCode,
      modelSnow,
    };
  };

  for (const [date, indices] of dayIndicesMap.entries()) {
    if (date < today) continue;
    // Stop at the first day with missing hours, so totals never skip over a day.
    const day = indices.length < 23 ? null : summarizeHours(date, indices);
    if (!day) break;
    dailyPoints.push(day);
  }

  if (dailyPoints.length === 0) throw new Error('No weather model has complete data for today');

  // Totals ahead must not include snow that has already fallen today. Null in the last hour of the day.
  const todayLeft = summarizeHours(today, dayIndicesMap.get(today)!.filter((i) => i > nowIndex));

  const sumRange = (arr: (number | null)[], days: number) => {
    const sum = completeSum(arr.slice(0, days), days);
    return sum == null ? null : round1(sum);
  };

  const activeModels = profileModels.filter((m) =>
    modelHourlySnow[m.id].some((v) => Number.isFinite(v))
  );
  const hasNbm = activeModels.some((m) => m.id === 'ncep_nbm_conus');

  const apexMeta =
    profile === 'europe' && !activeModels.some((m) => m.id === 'meteoswiss_icon_seamless')
      ? // ICON-CH ends a little beyond the Alps. The French and German series are global models further out.
        { name: 'APEX Blend (Europe)', description: 'Météo-France + DWD ICON + Euro + GFS multi-model wet-bulb blend' }
      : profile === 'europe'
      ? {
          name: 'APEX Blend (Alpine High-Res)',
          description: 'MeteoSwiss ICON-CH (1–2km) + Météo-France AROME + DWD ICON-D2 + Euro + GFS',
        }
      : profile === 'japan'
      ? {
          name: 'APEX Blend (JMA + Global)',
          description: 'JMA MSM (5km) + Euro, GFS, GEM & ICON multi-model wet-bulb blend',
        }
      : hasNbm
      ? {
          name: 'APEX Blend (NBM + Global)',
          description: 'NOAA NBM 2.5km mountain-calibrated blend + Euro, GFS, GEM, ICON',
        }
      : {
          name: 'APEX Blend (Euro + Global)',
          description: 'ECMWF (Euro) + GFS, GEM & ICON multi-model wet-bulb blend',
        };

  // From the current hour on, so the first value is what is left of today.
  const apexDaily = dailyPoints.map((d, i) => (i > 0 ? d.snowIn : todayLeft?.snowIn ?? 0));
  const modelSummaries: ModelSummary[] = [
    {
      id: 'apex',
      name: apexMeta.name,
      shortName: 'APEX',
      description: apexMeta.description,
      color: '#22d3ee',
      total24hIn: sumRange(apexDaily, 1),
      total72hIn: sumRange(apexDaily, 3),
      total5dIn: sumRange(apexDaily, 5),
      total10dIn: sumRange(apexDaily, 10),
      dailySnow: apexDaily,
    },
    ...(activeModels.length > 0 ? activeModels : profileModels).map((m) => {
      const dailySnow = dailyPoints.map((d, i) =>
        i > 0 || d.modelSnow[m.id] === undefined ? d.modelSnow[m.id] ?? null : todayLeft?.modelSnow[m.id] ?? 0
      );
      return {
        id: m.id,
        name: m.name,
        shortName: m.shortName,
        description: m.description,
        color: m.color,
        total24hIn: sumRange(dailySnow, 1),
        total72hIn: sumRange(dailySnow, 3),
        total5dIn: sumRange(dailySnow, 5),
        total10dIn: sumRange(dailySnow, 10),
        dailySnow,
      };
    }),
  ];

  return { hourlyPoints, nowIndex: nowIndex - first, dailyPoints, todayLeft, modelSummaries };
}
