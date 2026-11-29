import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { SnowTimeline30d, SnowTimelineDay } from '../../shared/types.ts';

interface SnowTimelineChartProps {
  timeline: SnowTimeline30d;
  compact?: boolean;
}

function parseDateParts(isoDate: string): {
  letter: string;
  dayNum: number;
  isWeekend: boolean;
} {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const letters = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  return {
    letter: letters[dow],
    dayNum: d,
    isWeekend: dow === 0 || dow === 6,
  };
}

function sumRounded(days: SnowTimelineDay[], field: 'snowIn' | 'summitSnowIn'): number {
  return Math.round(days.reduce((acc, d) => acc + (d[field] ?? d.snowIn), 0));
}

function bracketTotalColor(totalIn: number, isPast: boolean): string {
  if (totalIn >= 6) return isPast ? '#d97724' : '#eb8327';
  if (totalIn >= 1) return isPast ? '#5588c2' : '#4f96e8';
  return '#64748b';
}

function barFillColor(snowIn: number, isPast: boolean): string {
  const rounded = Math.round(snowIn);
  if (rounded >= 6) return isPast ? '#865327' : '#e07a24';
  if (rounded >= 1) return isPast ? '#355c87' : '#4a8dd8';
  return 'transparent';
}

function summitCapColor(summitIn: number, isPast: boolean): string {
  const rounded = Math.round(summitIn);
  if (rounded >= 6) return isPast ? 'rgba(217, 130, 54, 0.36)' : 'rgba(245, 158, 11, 0.42)';
  return isPast ? 'rgba(102, 153, 204, 0.34)' : 'rgba(125, 211, 252, 0.42)';
}

function summitCapTopBorder(summitIn: number, isPast: boolean): string {
  const rounded = Math.round(summitIn);
  if (rounded >= 6) return isPast ? 'rgba(245, 158, 11, 0.7)' : 'rgba(253, 186, 116, 0.9)';
  return isPast ? 'rgba(147, 197, 253, 0.65)' : 'rgba(186, 230, 253, 0.9)';
}

function barLabelColor(snowIn: number, isPast: boolean): string {
  const rounded = Math.round(snowIn);
  if (rounded >= 6) return isPast ? '#cf7b34' : '#f28c33';
  if (rounded >= 1) return isPast ? '#6699cc' : '#63a4ee';
  return '#cbd5e1';
}

const BracketHeader: React.FC<{
  label: string;
  midTotalIn: number;
  summitTotalIn: number;
  isPast: boolean;
}> = ({ label, midTotalIn, summitTotalIn, isPast }) => {
  const color = bracketTotalColor(midTotalIn, isPast);
  const showSummit = summitTotalIn > midTotalIn;
  return (
    <div className="flex flex-col items-center px-1 select-none">
      <div className="text-[11px] font-semibold text-slate-200 tracking-tight whitespace-nowrap">
        {label}
      </div>
      <div className="w-full flex items-center gap-1.5 mt-0.5">
        <div className="h-[1px] flex-1 bg-slate-600/80 relative">
          <span className="absolute left-0 -top-[3px] w-[1px] h-[7px] bg-slate-500" />
        </div>
        <span className="inline-flex items-baseline gap-0.5 font-mono-num leading-none whitespace-nowrap">
          <span className="text-sm sm:text-base font-extrabold" style={{ color }}>
            {midTotalIn}&quot;
          </span>
          {showSummit && (
            <span
              className="text-[10px] sm:text-[11px] font-semibold text-slate-400"
              title={`Mid-Mtn: ${midTotalIn}" · Summit: ${summitTotalIn}"`}
            >
              /{summitTotalIn}&quot;
            </span>
          )}
        </span>
        <div className="h-[1px] flex-1 bg-slate-600/80 relative">
          <span className="absolute right-0 -top-[3px] w-[1px] h-[7px] bg-slate-500" />
        </div>
      </div>
    </div>
  );
};

const DayBarStrip: React.FC<{
  days: SnowTimelineDay[];
  maxVal: number;
  isPast: boolean;
  barAreaHeightPx: number;
  midElevationFt: number;
  summitElevationFt: number;
}> = ({ days, maxVal, isPast, barAreaHeightPx, midElevationFt, summitElevationFt }) => {
  return (
    <div className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-[3px] sm:gap-1 items-end relative z-10">
      {days.map((d, idx) => {
        const midVal = Math.round(d.snowIn);
        const sumVal = Math.max(midVal, Math.round(d.summitSnowIn ?? d.snowIn));
        const hasSummitExtra = sumVal > midVal;
        const { letter, dayNum, isWeekend } = parseDateParts(d.date);

        const totalPx =
          sumVal >= 1
            ? Math.max(6, Math.round((Math.min(sumVal, maxVal) / maxVal) * barAreaHeightPx))
            : 1;
        const midPx =
          midVal >= 1
            ? Math.max(4, Math.round((Math.min(midVal, maxVal) / maxVal) * barAreaHeightPx))
            : 0;
        const capPx = hasSummitExtra ? Math.max(3, totalPx - midPx) : 0;

        return (
          <div
            key={`${d.date}-${idx}`}
            className="flex flex-col items-center"
            title={`${d.date} · Mid (${midElevationFt.toLocaleString()} ft): ${d.snowIn.toFixed(1)}" · Summit (${summitElevationFt.toLocaleString()} ft): ${(d.summitSnowIn ?? d.snowIn).toFixed(1)}"`}
          >
            {/* Labels + Stacked Mid/Summit Bar */}
            <div
              className="w-full flex flex-col items-center justify-end"
              style={{ height: `${barAreaHeightPx + 26}px` }}
            >
              {hasSummitExtra && sumVal >= midVal + 1 && (
                <span className="text-[9px] font-mono-num font-medium text-slate-400/90 leading-none mb-[1px]">
                  {sumVal}
                </span>
              )}
              <span
                className="text-[10px] sm:text-[11px] font-mono-num font-semibold leading-none mb-1"
                style={{ color: barLabelColor(d.snowIn, isPast) }}
              >
                {midVal}
              </span>

              {sumVal >= 1 ? (
                <div className="w-full flex flex-col justify-end overflow-hidden rounded-t-[3px]">
                  {capPx > 0 && (
                    <div
                      className="w-full transition-all"
                      style={{
                        height: `${capPx}px`,
                        backgroundColor: summitCapColor(sumVal, isPast),
                        borderTop: `1.5px solid ${summitCapTopBorder(sumVal, isPast)}`,
                      }}
                    />
                  )}
                  {midPx > 0 && (
                    <div
                      className="w-full transition-all"
                      style={{
                        height: `${midPx}px`,
                        backgroundColor: barFillColor(d.snowIn, isPast),
                      }}
                    />
                  )}
                </div>
              ) : (
                <div className="w-full h-[1px] bg-slate-600/80" />
              )}
            </div>

            {/* Day Letter + Date Number */}
            <div
              className={`mt-1.5 flex flex-col items-center leading-[1.15] text-[10px] sm:text-[11px] ${
                isWeekend ? 'font-extrabold text-white' : 'font-normal text-slate-400'
              }`}
            >
              <span>{letter}</span>
              <span className="font-mono-num">{dayNum}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const SnowTimelineChart: React.FC<SnowTimelineChartProps> = ({
  timeline,
  compact = false,
}) => {
  const {
    past15,
    next15,
    last24hIn,
    last24hSource,
    last24hTimestamp,
    midElevationFt,
    summitElevationFt,
  } = timeline;

  const past11_15 = past15.slice(0, 5);
  const past6_10 = past15.slice(5, 10);
  const past1_5 = past15.slice(10, 15);

  const next1_5 = next15.slice(0, 5);
  const next6_10 = next15.slice(5, 10);
  const next11_15 = next15.slice(10, 15);

  const allVals = [
    ...past15.map((d) => Math.round(d.summitSnowIn ?? d.snowIn)),
    ...next15.map((d) => Math.round(d.summitSnowIn ?? d.snowIn)),
  ];
  const maxVal = Math.max(10, ...allVals);
  const barHeight = compact ? 44 : 56;

  const last24Rounded = Math.round(last24hIn);
  const last24Color =
    last24Rounded >= 6
      ? '#eb8327'
      : last24Rounded >= 1
      ? '#4f96e8'
      : '#cbd5e1';

  return (
    <div className="w-full overflow-x-auto">
      <div className="min-w-[900px] rounded-xl bg-[#111318] border border-slate-800/90 overflow-hidden grid grid-cols-[1fr_136px_1fr] sm:grid-cols-[1fr_154px_1fr] items-stretch">
        {/* LEFT HALF: PAST 15 DAYS */}
        <div className="relative px-2.5 sm:px-3.5 py-2.5 flex flex-col justify-between overflow-hidden">
          <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center">
            <span className="text-4xl sm:text-5xl font-black tracking-[0.18em] text-white/[0.035]">
              WADESNOW
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1 mb-1 relative z-10">
            <BracketHeader
              label="Prev 11-15 Days"
              midTotalIn={sumRounded(past11_15, 'snowIn')}
              summitTotalIn={sumRounded(past11_15, 'summitSnowIn')}
              isPast={true}
            />
            <BracketHeader
              label="Prev 6-10 Days"
              midTotalIn={sumRounded(past6_10, 'snowIn')}
              summitTotalIn={sumRounded(past6_10, 'summitSnowIn')}
              isPast={true}
            />
            <BracketHeader
              label="Prev 1-5 Days"
              midTotalIn={sumRounded(past1_5, 'snowIn')}
              summitTotalIn={sumRounded(past1_5, 'summitSnowIn')}
              isPast={true}
            />
          </div>

          <DayBarStrip
            days={past15}
            maxVal={maxVal}
            isPast={true}
            barAreaHeightPx={barHeight}
            midElevationFt={midElevationFt}
            summitElevationFt={summitElevationFt}
          />
        </div>

        {/* CENTER ANCHOR: LAST 24 HOURS + MID/SUMMIT KEY */}
        <div className="bg-[#050608] border-x border-slate-800/90 px-2.5 py-2.5 flex flex-col items-center justify-between text-center">
          <div className="text-[11px] sm:text-xs font-bold text-slate-100 tracking-tight">
            Last 24 Hours
          </div>

          <div className="w-full my-1 py-2 rounded-lg bg-[#161920] border border-slate-800/80 flex items-center justify-center">
            <span
              className="text-3xl sm:text-[34px] font-extrabold font-mono-num leading-none"
              style={{ color: last24Color }}
            >
              {last24Rounded}&quot;
            </span>
          </div>

          <div className="space-y-1 leading-tight w-full">
            <div className="text-[10px] text-slate-300 font-mono-num">
              {last24hTimestamp}
            </div>
            <div className="inline-flex items-center justify-center gap-1 text-[10px] font-medium text-slate-300">
              <span className="underline decoration-slate-500 underline-offset-2">
                {last24hSource === 'SNOTEL' ? 'SNOTEL' : 'Estimated'}
              </span>
              <CheckCircle2 className="w-3 h-3 text-slate-300" />
            </div>
            {/* Compact Mid vs Summit bar legend */}
            <div className="pt-1 mt-1 border-t border-slate-800/90 flex items-center justify-center gap-2 text-[9px] font-mono-num text-slate-400">
              <span className="inline-flex items-center gap-1" title={`Solid bar: Mid-Mtn (${midElevationFt.toLocaleString()} ft)`}>
                <span className="w-2 h-2 rounded-[2px] bg-[#4a8dd8]" />
                Mid {(midElevationFt / 1000).toFixed(1)}k
              </span>
              <span className="inline-flex items-center gap-1" title={`Translucent cap: Summit (${summitElevationFt.toLocaleString()} ft)`}>
                <span className="w-2 h-2 rounded-[2px] bg-sky-300/40 border-t border-sky-200" />
                Sum {(summitElevationFt / 1000).toFixed(1)}k
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT HALF: NEXT 15 DAYS */}
        <div className="relative px-2.5 sm:px-3.5 py-2.5 flex flex-col justify-between overflow-hidden">
          <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center">
            <span className="text-4xl sm:text-5xl font-black tracking-[0.18em] text-white/[0.035]">
              WADESNOW
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1 mb-1 relative z-10">
            <BracketHeader
              label="Next 1-5 Days"
              midTotalIn={sumRounded(next1_5, 'snowIn')}
              summitTotalIn={sumRounded(next1_5, 'summitSnowIn')}
              isPast={false}
            />
            <BracketHeader
              label="Next 6-10 Days"
              midTotalIn={sumRounded(next6_10, 'snowIn')}
              summitTotalIn={sumRounded(next6_10, 'summitSnowIn')}
              isPast={false}
            />
            <BracketHeader
              label="Next 11-15 Days"
              midTotalIn={sumRounded(next11_15, 'snowIn')}
              summitTotalIn={sumRounded(next11_15, 'summitSnowIn')}
              isPast={false}
            />
          </div>

          <DayBarStrip
            days={next15}
            maxVal={maxVal}
            isPast={false}
            barAreaHeightPx={barHeight}
            midElevationFt={midElevationFt}
            summitElevationFt={summitElevationFt}
          />
        </div>
      </div>
    </div>
  );
};
