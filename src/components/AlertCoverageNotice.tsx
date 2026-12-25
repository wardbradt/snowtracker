import type { Resort } from '../../shared/types.ts';

function officialSource(resort: Resort): { name: string; url: string } {
  if (resort.country === 'CA') return { name: 'Environment Canada', url: 'https://weather.gc.ca/?layers=alert' };
  if (resort.region === 'japan') return { name: 'JMA', url: 'https://www.jma.go.jp/bosai/warning/#lang=en' };
  if (resort.region === 'europe') return { name: 'MeteoAlarm', url: 'https://meteoalarm.org/' };
  return { name: 'the national weather service there', url: 'https://severeweather.wmo.int/' };
}

/** Says why no weather alerts are listed, so that an empty space does not read as "no warnings". */
export function AlertCoverageNotice({ status, resort }: { status: 'failed' | 'not-covered'; resort: Resort }) {
  const failed = status === 'failed';
  const { lat, lon } = resort.mountainPoint ?? resort;
  const source = failed
    ? { name: 'weather.gov', url: `https://forecast.weather.gov/MapClick.php?lat=${lat}&lon=${lon}` }
    : officialSource(resort);
  return (
    <p
      role={failed ? 'alert' : undefined}
      className={`rounded-xl border px-4 py-2.5 text-xs ${
        failed ? 'border-amber-500/35 bg-amber-500/10 text-amber-200' : 'border-slate-800 bg-slate-900/60 text-slate-400'
      }`}
    >
      {failed
        ? 'NWS weather alerts could not be checked, so a warning may be missing here. '
        : 'Weather warnings are only shown for the US. '}
      <a href={source.url} target="_blank" rel="noreferrer" className="font-semibold text-sky-300 underline">
        Check {source.name}
      </a>
    </p>
  );
}
