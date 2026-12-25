import { Snowflake } from 'lucide-react';
import type { UnitSystem } from '../../shared/types.ts';
import { snowDepthTimeUrl, useLayerTime, wpcTimeUrl, type LayerTime, type WpcDay } from '../utils/noaaLayers.ts';
import { snowHeatColor } from '../utils/weather.ts';

type Step = { from: number; color: string; imperial: string; metric: string };

const SNOW_STEPS: Step[] = [0.5, 2, 6, 12, 24].map((from, i) => ({
  from,
  color: snowHeatColor(from),
  imperial: ['<2"', '2–6"', '6–12"', '12–24"', '24"+'][i],
  metric: ['<5', '5–15', '15–30', '30–60', '60+'][i],
}));
const BASE_STEPS: Step[] = [
  { from: 0, color: '#334155', imperial: '<20"', metric: '<50' },
  { from: 20, color: '#0ea5e9', imperial: '20–40"', metric: '50–100' },
  { from: 40, color: '#4f46e5', imperial: '40"+', metric: '100+' },
];

/** The color of a base depth pin. Pins with snowfall use snowHeatColor. */
export const baseDepthColor = (inches: number): string => BASE_STEPS[inches >= 40 ? 2 : inches >= 20 ? 1 : 0].color;

export function PinScale({ base, units, className }: { base: boolean; units: UnitSystem; className: string }) {
  return (
    <div className={className}>
      <Snowflake className="w-3.5 h-3.5 text-sky-400 shrink-0" />
      <span className="text-slate-400">{base ? 'Base' : 'Snow'}{units === 'metric' && ', cm'}</span>
      {(base ? BASE_STEPS : SNOW_STEPS).map((s) => (
        <span key={s.from} className="flex items-center gap-1 whitespace-nowrap">
          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
          {s[units]}
        </span>
      ))}
    </div>
  );
}

// Colors and limits from NOAA's own legends of the two layers.
const CHANCES = [['#0000ff', '10%+'], ['#008b00', '40%+'], ['#ff0000', '70%+']];
const DEPTHS = [
  ['#abc1bf', '<2"', '1–5'], ['#66c1c4', '2–4"', '5–10'], ['#63a9cb', '4–10"', '10–25'], ['#5079c8', '10–20"', '25–50'],
  ['#3c3fc2', '20–39"', '50–100'], ['#5720c3', '39–59"', '100–150'], ['#7d01bb', '59–98"', '150–250'], ['#b404b1', '98"+', '250+'],
];

export function LayerDate({ label = '', time, old }: { label?: string; time: LayerTime; old: boolean }) {
  return (
    <span className={`font-mono-num ${old ? 'text-amber-300' : 'text-slate-100'}`}>
      {label}
      {time.text}
      {old && '. NOAA has nothing newer.'}
    </span>
  );
}

interface OverlayKeysProps {
  wpcDay: WpcDay | null;
  wpcLoading: boolean;
  snowDepth: boolean;
  snowDepthLoading: boolean;
  /** Changes when the layers are loaded again. */
  version: number;
  units: UnitSystem;
}

/** Explains the NOAA layers that are on. Both cover only the US, where an area without color means something. */
export function OverlayKeys({ wpcDay, wpcLoading, snowDepth, snowDepthLoading, version, units }: OverlayKeysProps) {
  const metric = units === 'metric';
  const wpcTime = useLayerTime(wpcDay && wpcTimeUrl(wpcDay), version);
  const depthTime = useLayerTime(snowDepth ? snowDepthTimeUrl : null, version);
  const loading = (nothing: string) => (
    <span role="status" className="font-semibold text-amber-300">Loading. No color yet does not mean {nothing}.</span>
  );
  const row = 'flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-[11px] text-slate-300';
  return (
    <>
      {wpcDay !== null && (
        <div className={row}>
          <strong className="text-fuchsia-300">NOAA lines, day {wpcDay} · US only</strong>
          {wpcTime && wpcTime !== 'nothing' && <LayerDate time={wpcTime} old={wpcTime.until < Date.now()} />}
          {wpcTime === null && <span className="text-amber-300">NOAA’s period is unknown right now.</span>}
          <span>Chance of {metric ? '10 cm' : '4"'} of snow or more:</span>
          {CHANCES.map(([color, label]) => (
            <span key={label} className="flex items-center gap-1 font-mono-num">
              <span className="w-4 h-1 rounded-full ring-1 ring-slate-500" style={{ backgroundColor: color }} />
              {label}
            </span>
          ))}
          {wpcTime === 'nothing' && <span>No area reaches 10%.</span>}
          {wpcLoading && loading('no snow')}
        </div>
      )}
      {snowDepth && (
        <div className={row}>
          <strong className="text-sky-300">NOAA snow depth{metric && ', cm'} · US only</strong>
          {depthTime && depthTime !== 'nothing' && (
            // NOAA makes a new one every day.
            <LayerDate label="As of " time={depthTime} old={depthTime.until < Date.now() - 36 * 3_600_000} />
          )}
          {(depthTime === null || depthTime === 'nothing') && <span className="text-amber-300">NOAA’s date is unknown right now.</span>}
          {DEPTHS.map(([color, inches, cm]) => (
            <span key={color} className="flex items-center gap-1 whitespace-nowrap font-mono-num">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: color }} />
              {metric ? cm : inches}
            </span>
          ))}
          {snowDepthLoading && loading('bare ground')}
        </div>
      )}
    </>
  );
}
