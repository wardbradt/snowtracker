import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Compass,
  Map as MapIcon,
  Mountain,
  Newspaper,
  Search,
  ShieldAlert,
  Snowflake,
  X,
} from 'lucide-react';
import type { CustomLocationResult, Resort } from '../../shared/types.ts';
import { RESORTS } from '../../shared/resorts.ts';
import { searchCustomLocations } from '../api.ts';

export type ActiveTab = 'spotlight' | 'forecasts' | 'daily-snow' | 'map' | 'avalanche';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onSelectResort: (resortId: string) => void;
  onSelectCustomLocation: (loc: CustomLocationResult) => void;
  alertCount: number;
  onOpenAlerts: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  onSelectResort,
  onSelectCustomLocation,
  alertCount,
  onOpenAlerts,
}) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [customResults, setCustomResults] = useState<CustomLocationResult[]>([]);
  const [searchingGeo, setSearchingGeo] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const matchingResorts: Resort[] = query.trim().length > 0
    ? RESORTS.filter(
        (r) =>
          r.name.toLowerCase().includes(query.toLowerCase()) ||
          r.state.toLowerCase().includes(query.toLowerCase()) ||
          r.regionLabel.toLowerCase().includes(query.toLowerCase())
      ).slice(0, 6)
    : [];

  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setCustomResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchingGeo(true);
      try {
        const res = await searchCustomLocations(q);
        setCustomResults(res.slice(0, 5));
      } catch {
        setCustomResults([]);
      } finally {
        setSearchingGeo(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
    { id: 'spotlight', label: 'Snowbird vs Palisades', icon: <Mountain className="w-4 h-4" /> },
    { id: 'forecasts', label: 'All Resorts', icon: <Snowflake className="w-4 h-4" /> },
    { id: 'daily-snow', label: 'Daily Snow', icon: <Newspaper className="w-4 h-4" /> },
    { id: 'map', label: 'Radar & Map', icon: <MapIcon className="w-4 h-4" /> },
    { id: 'avalanche', label: 'Avalanche', icon: <ShieldAlert className="w-4 h-4" /> },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#070d1b]/90 backdrop-blur-md">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Brand */}
        <button
          onClick={() => onSelectTab('forecasts')}
          className="flex items-center gap-2.5 group shrink-0 cursor-pointer"
        >
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400 to-indigo-600 flex items-center justify-center shadow-lg shadow-sky-500/20 group-hover:scale-105 transition">
            <Mountain className="w-5 h-5 text-white" />
          </div>
          <div className="text-left leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold tracking-tight text-white text-base">
                SnowTracker
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                APEX
              </span>
            </div>
            <p className="text-[11px] text-slate-400 hidden sm:block">
              Open-Data Mountain Forecasts
            </p>
          </div>
        </button>

        {/* Nav tabs */}
        <nav className="hidden md:flex items-center gap-1 bg-slate-900/70 p-1 rounded-xl border border-slate-800">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 text-sky-200 border border-sky-500/30 shadow-sm'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Global Resort + Custom Location Search + Powder Alerts */}
        <div className="flex items-center gap-2.5 flex-1 md:flex-initial justify-end">
          <div ref={boxRef} className="relative w-full max-w-xs sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              placeholder="Search resort or any mountain..."
              className="w-full pl-9 pr-8 py-2 text-sm rounded-xl bg-slate-900/90 border border-slate-700/80 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500/40"
            />
            {query && (
              <button
                onClick={() => {
                  setQuery('');
                  setCustomResults([]);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {open && query.trim().length > 0 && (
              <div className="absolute right-0 mt-2 w-full sm:w-96 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden z-50">
                {matchingResorts.length > 0 && (
                  <div className="p-2">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Ski Resorts
                    </div>
                    {matchingResorts.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => {
                          onSelectResort(r.id);
                          setOpen(false);
                          setQuery('');
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-slate-800 text-left transition cursor-pointer"
                      >
                        <div>
                          <div className="text-sm font-medium text-slate-100">
                            {r.name}, <span className="text-slate-400">{r.state}</span>
                          </div>
                          <div className="text-xs text-slate-500">
                            {r.regionLabel} · {r.summitElevationFt.toLocaleString()} ft summit
                          </div>
                        </div>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                          {r.pass}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="border-t border-slate-800 p-2 bg-slate-950/60">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                    <Compass className="w-3 h-3" />
                    Custom Backcountry / Any Peak (Open-Meteo Geocoding)
                  </div>
                  {searchingGeo ? (
                    <div className="px-2.5 py-2 text-xs text-slate-400">
                      Searching global coordinates...
                    </div>
                  ) : customResults.length > 0 ? (
                    customResults.map((loc) => (
                      <button
                        key={loc.id}
                        onClick={() => {
                          onSelectCustomLocation(loc);
                          setOpen(false);
                          setQuery('');
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-slate-800 text-left transition cursor-pointer"
                      >
                        <div>
                          <div className="text-sm font-medium text-slate-100">
                            {loc.name}
                            {loc.admin1 ? `, ${loc.admin1}` : ''}
                          </div>
                          <div className="text-xs text-slate-500">
                            {loc.country} · {loc.lat.toFixed(2)}°, {loc.lon.toFixed(2)}°
                          </div>
                        </div>
                        <span className="text-xs font-mono-num text-cyan-300">
                          {loc.elevationFt.toLocaleString()} ft
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="px-2.5 py-2 text-xs text-slate-500">
                      Type 3+ characters to forecast any peak, town, or backcountry zone.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            onClick={onOpenAlerts}
            className="relative flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700/80 hover:border-sky-500/60 text-slate-200 text-sm font-medium transition cursor-pointer shrink-0"
            title="Powder Alerts"
          >
            <Bell className="w-4 h-4 text-sky-400" />
            <span className="hidden lg:inline">Alerts</span>
            {alertCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-cyan-500 text-slate-950 font-mono-num">
                {alertCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Mobile Nav */}
      <div className="flex md:hidden border-t border-slate-800/80 px-2 py-1.5 gap-1 overflow-x-auto">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                active
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-500/30'
                  : 'text-slate-400'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          );
        })}
      </div>
    </header>
  );
};
