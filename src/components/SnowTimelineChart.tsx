import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight } from 'lucide-react';
import type { SnowTimeline30d, SnowTimelineDay, UnitSystem } from '../../shared/types.ts';
import { completeSum, sumAhead } from '../../shared/weatherExplorer.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import {
  convertSnowInt,
  formatElevation,
  formatElevationShort,
  formatSnow,
  formatSnowInt,
  snowUnitSuffix,
} from '../utils/weather.ts';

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

function formatReadableDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Null when any of the days is missing, so a partial total is never shown as the whole. */
function bracketSum(days: SnowTimelineDay[], field: 'snowIn' | 'summitSnowIn'): number | null {
  return completeSum(days.map((d) => d[field]));
}

/** The colors are in index.css, because they differ between light and dark mode. */
function snowColor(part: 'total' | 'label' | 'bar' | 'cap' | 'edge', inches: number, isPast: boolean): string {
  return `var(--snow-${part}-${Math.round(inches) >= 6 ? 'deep' : 'some'}-${isPast ? 'past' : 'next'})`;
}

const BracketHeader: React.FC<{
  label: string;
  midTotalIn: number | null;
  summitTotalIn: number | null;
  isPast: boolean;
  units: UnitSystem;
}> = ({ label, midTotalIn, summitTotalIn, isPast, units }) => {
  const total = Math.round(midTotalIn ?? 0);
  const color = total >= 1 ? snowColor('total', total, isPast) : 'var(--color-slate-500)';
  const midDisp = midTotalIn === null ? null : convertSnowInt(midTotalIn, units);
  const sumDisp = summitTotalIn === null ? null : convertSnowInt(summitTotalIn, units);
  const showSummit = midDisp !== null && sumDisp !== null && sumDisp > midDisp;
  const suffix = snowUnitSuffix(units);
  return (
    <div className="flex flex-col items-center px-1 select-none">
      <div className="text-[10px] sm:text-[11px] font-semibold text-slate-200 tracking-tight whitespace-nowrap">
        {label}
      </div>
      <div className="w-full flex items-center gap-1 sm:gap-1.5 mt-0.5">
        <div className="h-[1px] flex-1 bg-slate-600/80 relative">
          <span className="absolute left-0 -top-[3px] w-[1px] h-[7px] bg-slate-500" />
        </div>
        <span className="inline-flex items-baseline gap-0.5 font-mono-num leading-none whitespace-nowrap">
          <span className="text-sm sm:text-base font-extrabold" style={{ color }}>
            {midDisp === null ? '—' : `${midDisp}${suffix}`}
          </span>
          {showSummit && (
            <span
              className="text-[10px] sm:text-[11px] font-semibold text-slate-400"
              title={`Mid-Mtn: ${midDisp}${suffix} · Summit: ${sumDisp}${suffix}`}
            >
              /{sumDisp}{suffix}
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
  selectedDate: string | null;
  onSelectDay?: (day: SnowTimelineDay) => void;
  units: UnitSystem;
}> = ({
  days,
  maxVal,
  isPast,
  barAreaHeightPx,
  midElevationFt,
  summitElevationFt,
  selectedDate,
  onSelectDay,
  units,
}) => {
  return (
    <div className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-[3px] sm:gap-1 items-end relative z-10">
      {days.map((d, idx) => {
        const mid = d.snowIn ?? 0;
        const summit = d.summitSnowIn ?? mid;
        const midVal = Math.round(mid);
        const sumVal = Math.max(midVal, Math.round(summit));
        const midDisp = convertSnowInt(mid, units);
        const sumDisp = Math.max(midDisp, convertSnowInt(summit, units));
        const hasSummitExtra = sumVal > midVal || (units === 'metric' && sumDisp > midDisp);
        const { letter, dayNum, isWeekend } = parseDateParts(d.date);
        const isSelected = selectedDate === d.date;

        const totalPx =
          sumVal >= 1 || sumDisp >= 1
            ? Math.max(6, Math.round((Math.min(sumVal, maxVal) / maxVal) * barAreaHeightPx))
            : 1;
        const midPx =
          midVal >= 1 || midDisp >= 1
            ? Math.max(4, Math.round((Math.min(midVal, maxVal) / maxVal) * barAreaHeightPx))
            : 0;
        const capPx = hasSummitExtra ? Math.max(3, totalPx - midPx) : 0;

        return (
          <div
            key={`${d.date}-${idx}`}
            {...(onSelectDay && {
              role: 'button',
              tabIndex: 0,
              'aria-pressed': isSelected,
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                onSelectDay(d);
              },
            })}
            onClick={
              onSelectDay
                ? (e) => {
                    e.stopPropagation();
                    onSelectDay(d);
                  }
                : undefined
            }
            className={`flex flex-col items-center rounded-md transition ${
              onSelectDay ? 'cursor-pointer' : ''
            } ${isSelected ? 'bg-sky-500/15 ring-1 ring-sky-400/50' : ''}`}
            title={`${d.date} · Mid (${formatElevation(midElevationFt, units)}): ${formatSnow(d.snowIn, units)} · Summit (${formatElevation(summitElevationFt, units)}): ${formatSnow(d.summitSnowIn, units)}`}
          >
            {/* Labels + Stacked Mid/Summit Bar */}
            <div
              className="w-full flex flex-col items-center justify-end"
              style={{ height: `${barAreaHeightPx + 26}px` }}
            >
              {hasSummitExtra && sumDisp >= midDisp + 1 && (
                <span className="text-[9px] font-mono-num font-medium text-slate-400/90 leading-none mb-[1px]">
                  {sumDisp}
                </span>
              )}
              <span
                className="text-[10px] sm:text-[11px] font-mono-num font-semibold leading-none mb-1"
                style={{ color: midVal >= 1 ? snowColor('label', mid, isPast) : 'var(--color-slate-300)' }}
              >
                {d.snowIn === null ? '—' : midDisp}
              </span>

              {sumVal >= 1 || sumDisp >= 1 ? (
                <div className="w-full flex flex-col justify-end overflow-hidden rounded-t-[3px]">
                  {capPx > 0 && (
                    <div
                      className="w-full transition-all"
                      style={{
                        height: `${capPx}px`,
                        backgroundColor: snowColor('cap', sumVal, isPast),
                        borderTop: `1.5px solid ${snowColor('edge', sumVal, isPast)}`,
                      }}
                    />
                  )}
                  {midPx > 0 && (
                    <div
                      className="w-full transition-all"
                      style={{
                        height: `${midPx}px`,
                        backgroundColor: midVal >= 1 ? snowColor('bar', mid, isPast) : 'transparent',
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
  const { units } = useUnits();
  const scrollRef = useRef<HTMLDivElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef({ startX: 0, dragged: false });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [scrollSegment, setScrollSegment] = useState<'past' | 'now' | 'future'>('now');

  const {
    past15,
    next15,
    last24hIn,
    last24hSource,
    last24hTimestamp,
    midElevationFt,
    summitElevationFt,
  } = timeline;
  // Looked up each time, so a refresh or another elevation also updates the tapped day.
  const selectedDay = [...past15, ...next15].find((d) => d.date === selectedDate);

  // On narrow screens, auto-frame "24h Report + Next 1-10 Days" immediately on mount
  // so mobile users never land 2 weeks in the past!
  const scrollToSegment = useCallback((seg: 'past' | 'now' | 'future', smooth = true) => {
    const el = scrollRef.current;
    const center = centerRef.current;
    if (!el || !center) return;
    if (el.scrollWidth <= el.clientWidth + 4) return;

    let left = 0;
    if (seg === 'past') {
      left = 0;
    } else if (seg === 'now') {
      // Frame the "24h Report" card right at the left edge so Next 1-10 Days fill the viewport
      left = Math.max(0, center.offsetLeft - 4);
    } else {
      left = el.scrollWidth - el.clientWidth;
    }

    el.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
    setScrollSegment(seg);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    const center = centerRef.current;
    if (!el || !center) return;
    if (el.scrollWidth > el.clientWidth + 4) {
      el.scrollLeft = Math.max(0, center.offsetLeft - 4);
      setScrollSegment('now');
    }
    // Only for another day or place. Changing units or favorites must not scroll back.
  }, [timeline.next15[0]?.date, midElevationFt]);

  const handleScroll = () => {
    const el = scrollRef.current;
    const center = centerRef.current;
    if (!el || !center) return;
    const nowPos = center.offsetLeft;
    if (el.scrollLeft < nowPos * 0.45) {
      setScrollSegment('past');
    } else if (el.scrollLeft > nowPos + 140) {
      setScrollSegment('future');
    } else {
      setScrollSegment('now');
    }
  };

  const past11_15 = past15.slice(0, 5);
  const past6_10 = past15.slice(5, 10);
  const past1_5 = past15.slice(10, 15);

  const next1_5 = next15.slice(0, 5);
  const next6_10 = next15.slice(5, 10);
  // Today's bar is the whole day, and the total has only the snow still to come.
  const ahead = (field: 'snowIn' | 'summitSnowIn') =>
    sumAhead(next1_5.map((d) => d[field]), timeline.todayLeftShare);
  const next11_15 = next15.slice(10, 15);

  const allVals = [
    ...past15.map((d) => Math.round(d.summitSnowIn ?? d.snowIn ?? 0)),
    ...next15.map((d) => Math.round(d.summitSnowIn ?? d.snowIn ?? 0)),
  ];
  const maxVal = Math.max(10, ...allVals);
  const barHeight = compact ? 42 : 56;

  const last24Rounded = Math.round(last24hIn ?? 0);
  const last24Color = last24Rounded >= 1 ? snowColor('total', last24Rounded, false) : 'var(--color-slate-300)';

  return (
    <div className="space-y-1.5">
      {/* Mobile-only quick jump pills (full detail view) */}
      {!compact && (
        <div className="flex md:hidden items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-400 font-medium">30-Day Timeline</span>
          <div className="inline-flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => scrollToSegment('past')}
              className={`px-2 py-1 rounded-md font-semibold transition ${
                scrollSegment === 'past'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400'
              }`}
            >
              Past 15d
            </button>
            <button
              type="button"
              onClick={() => scrollToSegment('now')}
              className={`px-2 py-1 rounded-md font-semibold transition ${
                scrollSegment === 'now'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400'
              }`}
            >
              24h + Next 10d
            </button>
            <button
              type="button"
              onClick={() => scrollToSegment('future')}
              className={`px-2 py-1 rounded-md font-semibold transition ${
                scrollSegment === 'future'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400'
              }`}
            >
              Days 6–15
            </button>
          </div>
        </div>
      )}

      {/* The chosen day. Shown at every width, because tablets and keyboards get no tooltip. */}
      {!compact && selectedDay && (
        <div className="flex items-center justify-between md:justify-start gap-2 md:gap-4 px-3 py-1.5 rounded-lg bg-slate-900 border border-sky-500/35 text-xs">
          <span className="font-semibold text-white">
            {formatReadableDate(selectedDay.date)}
          </span>
          <span className="font-mono-num text-slate-300">
            Mid <strong className="text-sky-300">{formatSnow(selectedDay.snowIn, units, true)}</strong>
            {summitElevationFt > midElevationFt && (
              <>
                {' · '}
                Summit{' '}
                <strong className="text-cyan-300">
                  {formatSnow(selectedDay.summitSnowIn, units, true)}
                </strong>
              </>
            )}
            {selectedDay.reported && <span className="font-sans text-slate-400"> · resort report</span>}
          </span>
        </div>
      )}

      <div className="relative">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          onPointerDown={(e) => {
            dragStateRef.current = { startX: e.clientX, dragged: false };
          }}
          onPointerMove={(e) => {
            if (Math.abs(e.clientX - dragStateRef.current.startX) > 8) {
              dragStateRef.current.dragged = true;
            }
          }}
          onClickCapture={(e) => {
            if (dragStateRef.current.dragged) {
              e.stopPropagation();
              dragStateRef.current.dragged = false;
            }
          }}
          className="w-full overflow-x-auto no-scrollbar scroll-touch rounded-xl"
        >
          <div className="min-w-[820px] sm:min-w-[900px] rounded-xl bg-timeline border border-slate-800/90 overflow-hidden grid grid-cols-[1fr_114px_1fr] sm:grid-cols-[1fr_154px_1fr] items-stretch">
            {/* LEFT HALF: PAST 15 DAYS */}
            <div className="relative px-2 sm:px-3.5 py-2 sm:py-2.5 flex flex-col justify-between overflow-hidden">
              <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center">
                <span className="text-3xl sm:text-5xl font-black tracking-[0.18em] text-white/[0.035]">
                  WARDSNOW
                </span>
              </div>

              {past15.every((d) => d.snowIn === null) ? (
                <p className="m-auto text-sm text-slate-400">Snow history unavailable</p>
              ) : <>
              <div className="grid grid-cols-3 gap-1 mb-1 relative z-10">
                <BracketHeader
                  label="Prev 11-15 Days"
                  midTotalIn={bracketSum(past11_15, 'snowIn')}
                  summitTotalIn={bracketSum(past11_15, 'summitSnowIn')}
                  isPast={true}
                  units={units}
                />
                <BracketHeader
                  label="Prev 6-10 Days"
                  midTotalIn={bracketSum(past6_10, 'snowIn')}
                  summitTotalIn={bracketSum(past6_10, 'summitSnowIn')}
                  isPast={true}
                  units={units}
                />
                <BracketHeader
                  label="Prev 1-5 Days"
                  midTotalIn={bracketSum(past1_5, 'snowIn')}
                  summitTotalIn={bracketSum(past1_5, 'summitSnowIn')}
                  isPast={true}
                  units={units}
                />
              </div>

              <DayBarStrip
                days={past15}
                maxVal={maxVal}
                isPast={true}
                barAreaHeightPx={barHeight}
                midElevationFt={midElevationFt}
                summitElevationFt={summitElevationFt}
                selectedDate={selectedDate}
                onSelectDay={!compact ? (d) => setSelectedDate(d.date) : undefined}
                units={units}
              />
              </>}
            </div>

            {/* CENTER ANCHOR: LAST 24 HOURS + MID/SUMMIT KEY */}
            <div
              ref={centerRef}
              className="bg-timeline-report border-x border-slate-800/90 px-2 sm:px-2.5 py-2 sm:py-2.5 flex flex-col items-center justify-between text-center"
            >
              <div className="text-[10px] sm:text-xs font-bold text-slate-100 tracking-tight whitespace-nowrap">
                24h Report
              </div>

              <div className="w-full my-1 py-1.5 sm:py-2 rounded-lg bg-timeline-total border border-slate-800/80 flex items-center justify-center">
                <span
                  className="text-2xl sm:text-[32px] font-extrabold font-mono-num leading-none"
                  style={{ color: last24Color }}
                >
                  {formatSnowInt(last24hIn, units)}
                </span>
              </div>

              <div className="space-y-1 leading-tight w-full">
                <div className="text-[9px] sm:text-[10px] text-slate-300 font-mono-num truncate">
                  {last24hTimestamp}
                </div>
                <div className="inline-flex items-center justify-center gap-1 text-[9px] sm:text-[10px] font-medium text-slate-300">
                  <span className="underline decoration-slate-500 underline-offset-2">
                    {last24hIn == null ? 'Unavailable' : last24hSource === 'Modeled' ? 'Estimated' : last24hSource}
                  </span>
                  <CheckCircle2 className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-slate-300" />
                </div>
                {/* Compact Mid vs Summit bar legend */}
                <div className="pt-1 mt-1 border-t border-slate-800/90 flex items-center justify-center gap-1.5 sm:gap-2 text-[8.5px] sm:text-[9px] font-mono-num text-slate-400">
                  <span
                    className="inline-flex items-center gap-0.5 sm:gap-1"
                    title={`Solid bar: Mid-Mtn (${formatElevation(midElevationFt, units)})`}
                  >
                    <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-[2px] bg-(--snow-bar-some-next)" />
                    {formatElevationShort(midElevationFt, units)}
                  </span>
                  <span
                    className="inline-flex items-center gap-0.5 sm:gap-1"
                    title={`Translucent cap: Summit (${formatElevation(summitElevationFt, units)})`}
                  >
                    <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-[2px] bg-(--snow-cap-some-next) border-t border-(--snow-edge-some-next)" />
                    {formatElevationShort(summitElevationFt, units)}
                  </span>
                </div>
              </div>
            </div>

            {/* RIGHT HALF: NEXT 15 DAYS */}
            <div className="relative px-2 sm:px-3.5 py-2 sm:py-2.5 flex flex-col justify-between overflow-hidden">
              <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center">
                <span className="text-3xl sm:text-5xl font-black tracking-[0.18em] text-white/[0.035]">
                  WARDSNOW
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1 mb-1 relative z-10">
                <BracketHeader
                  label="Next 1-5 Days"
                  midTotalIn={ahead('snowIn')}
                  summitTotalIn={ahead('summitSnowIn')}
                  isPast={false}
                  units={units}
                />
                <BracketHeader
                  label="Next 6-10 Days"
                  midTotalIn={bracketSum(next6_10, 'snowIn')}
                  summitTotalIn={bracketSum(next6_10, 'summitSnowIn')}
                  isPast={false}
                  units={units}
                />
                <BracketHeader
                  label="Next 11-15 Days"
                  midTotalIn={bracketSum(next11_15, 'snowIn')}
                  summitTotalIn={bracketSum(next11_15, 'summitSnowIn')}
                  isPast={false}
                  units={units}
                />
              </div>

              <DayBarStrip
                days={next15}
                maxVal={maxVal}
                isPast={false}
                barAreaHeightPx={barHeight}
                midElevationFt={midElevationFt}
                summitElevationFt={summitElevationFt}
                selectedDate={selectedDate}
                onSelectDay={!compact ? (d) => setSelectedDate(d.date) : undefined}
                units={units}
              />
            </div>
          </div>
        </div>

        {/* Mobile subtle swipe indicator footer for compact cards */}
        {compact && (
          <div className="flex md:hidden items-center justify-between px-1 pt-1 text-[10px] text-slate-500 select-none">
            <span className="inline-flex items-center gap-0.5">
              <ChevronLeft className="w-3 h-3" /> Swipe for Past 15d
            </span>
            <span className="inline-flex items-center gap-0.5">
              Days 11–15 <ChevronRight className="w-3 h-3" />
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
