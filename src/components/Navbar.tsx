import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Compass,
  Map as MapIcon,
  Moon,
  Mountain,
  Newspaper,
  Search,
  ShieldAlert,
  Snowflake,
  Sun,
  X,
} from 'lucide-react';
import type { CustomLocationResult } from '../../shared/types.ts';
import { searchResorts } from '../utils/searchResorts.ts';
import { searchCustomLocations } from '../api.ts';
import { useTheme } from '../context/ThemeContext.tsx';
import { useUnits } from '../context/UnitsContext.tsx';
import { formatElevation } from '../utils/weather.ts';

export type ActiveTab = 'forecasts' | 'daily-snow' | 'map' | 'avalanche';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onSelectResort: (resortId: string) => void;
  onSelectCustomLocation: (loc: CustomLocationResult) => void;
  savedCustomLocations: CustomLocationResult[];
  alertCount: number;
  onOpenAlerts: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  onSelectResort,
  onSelectCustomLocation,
  savedCustomLocations,
  alertCount,
  onOpenAlerts,
}) => {
  const { units, toggleUnits } = useUnits();
  const { theme, toggleTheme } = useTheme();
  const otherTheme = theme === 'dark' ? 'light' : 'dark';
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [customResults, setCustomResults] = useState<CustomLocationResult[]>([]);
  const [geoSearch, setGeoSearch] = useState<'idle' | 'searching' | 'done' | 'failed'>('idle');
  const boxRef = useRef<HTMLDivElement>(null);
  const mobileSearchRef = useRef<HTMLDivElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);

  const term = query.trim().toLowerCase();
  const matchingResorts = searchResorts(query);
  const areaMatches = matchingResorts.filter(
    (r) => [r.state, r.country, r.regionLabel].some((area) => area.toLowerCase() === term)
  );
  const visibleResorts = areaMatches.length ? areaMatches : matchingResorts.slice(0, 8);

  useEffect(() => {
    const q = query.trim();
    setCustomResults([]);
    setGeoSearch(q.length < 3 ? 'idle' : 'searching');
    if (q.length < 3) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await searchCustomLocations(q);
        if (cancelled) return;
        setCustomResults(res.slice(0, 5));
        setGeoSearch('done');
      } catch {
        if (!cancelled) setGeoSearch('failed');
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (boxRef.current && !boxRef.current.contains(target)) {
        setOpen(false);
      }
      if (mobileSearchRef.current && !mobileSearchRef.current.contains(target)) {
        setMobileSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (mobileSearchOpen) {
      setTimeout(() => mobileInputRef.current?.focus(), 30);
    }
  }, [mobileSearchOpen]);

  const navItems: { id: ActiveTab; label: string; mobileLabel: string; icon: React.ReactNode }[] = [
    { id: 'forecasts', label: 'All Resorts', mobileLabel: 'Resorts', icon: <Snowflake className="w-4 h-4" /> },
    { id: 'daily-snow', label: 'Daily Snow', mobileLabel: 'Daily', icon: <Newspaper className="w-4 h-4" /> },
    { id: 'map', label: 'Radar & Map', mobileLabel: 'Map', icon: <MapIcon className="w-4 h-4" /> },
    { id: 'avalanche', label: 'Avalanche', mobileLabel: 'Avy', icon: <ShieldAlert className="w-4 h-4" /> },
  ];

  const closeSearch = () => {
    setOpen(false);
    setMobileSearchOpen(false);
    setQuery('');
    setCustomResults([]);
  };

  const renderSearchResults = () => (
    <div className="rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden max-h-[70dvh] overflow-y-auto">
      {query.trim().length === 0 && savedCustomLocations.length > 0 && (
        <div className="p-2">
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
            <Compass className="w-3 h-3 shrink-0" />
            Saved Backcountry Pins ({savedCustomLocations.length})
          </div>
          {savedCustomLocations.map((loc) => (
            <button
              key={loc.id}
              onClick={() => {
                onSelectCustomLocation(loc);
                closeSearch();
              }}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-slate-800 active:bg-slate-800 text-left transition cursor-pointer"
            >
              <div className="min-w-0 pr-2">
                <div className="text-sm font-medium text-slate-100 truncate">{loc.name}</div>
                <div className="text-xs text-slate-500 truncate">
                  {loc.lat.toFixed(2)}°, {loc.lon.toFixed(2)}°
                </div>
              </div>
              <span className="text-xs font-mono-num text-cyan-300 shrink-0">
                {formatElevation(loc.elevationFt, units)}
              </span>
            </button>
          ))}
        </div>
      )}

      {matchingResorts.length > 0 && (
        <div className="p-2">
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Ski Resorts
          </div>
          {visibleResorts.map((r) => (
            <button
              key={r.id}
              onClick={() => {
                onSelectResort(r.id);
                closeSearch();
              }}
              className="w-full flex items-center justify-between px-2.5 py-2.5 rounded-lg hover:bg-slate-800 active:bg-slate-800 text-left transition cursor-pointer"
            >
              <div className="min-w-0 pr-2">
                <div className="text-sm font-medium text-slate-100 truncate">
                  {r.name}, <span className="text-slate-400">{r.state}</span>
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {r.regionLabel} · {formatElevation(r.summitElevationFt, units)} summit
                </div>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 shrink-0">
                {r.pass}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="border-t border-slate-800 p-2 bg-slate-950/60">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
          <Compass className="w-3 h-3 shrink-0" />
          <span className="truncate">Custom Backcountry / Any Peak</span>
        </div>
        {geoSearch === 'searching' ? (
          <div className="px-2.5 py-2.5 text-xs text-slate-400">
            Searching global coordinates...
          </div>
        ) : customResults.length > 0 ? (
          customResults.map((loc) => (
            <button
              key={loc.id}
              onClick={() => {
                onSelectCustomLocation(loc);
                closeSearch();
              }}
              className="w-full flex items-center justify-between px-2.5 py-2.5 rounded-lg hover:bg-slate-800 active:bg-slate-800 text-left transition cursor-pointer"
            >
              <div className="min-w-0 pr-2">
                <div className="text-sm font-medium text-slate-100 truncate">
                  {loc.name}
                  {loc.admin1 ? `, ${loc.admin1}` : ''}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {loc.country} · {loc.lat.toFixed(2)}°, {loc.lon.toFixed(2)}°
                </div>
              </div>
              <span className="text-xs font-mono-num text-cyan-300 shrink-0">
                {formatElevation(loc.elevationFt, units)}
              </span>
            </button>
          ))
        ) : (
          <div className={`px-2.5 py-2.5 text-xs ${geoSearch === 'failed' ? 'text-amber-300' : 'text-slate-400'}`}>
            {geoSearch === 'failed'
              ? 'Place search is not working right now. Try again in a minute, or drop a pin on the map.'
              : geoSearch === 'done'
              ? 'No place found with that name.'
              : 'Type 3+ characters to forecast any peak, town, or backcountry zone.'}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-bar/92 backdrop-blur-md pt-safe">
        <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-3">
          {/* Mobile Expandable Full-Width Search Mode */}
          {mobileSearchOpen ? (
            <div ref={mobileSearchRef} className="relative flex xl:hidden items-center gap-2 w-full">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-sky-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={mobileInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') closeSearch();
                  }}
                  aria-label="Search resort or any peak"
                  placeholder="Search resort or any peak..."
                  className="w-full pl-9 pr-9 py-2 text-base rounded-xl bg-slate-900 border border-sky-500/60 text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
                {query && (
                  <button
                    onClick={() => {
                      setQuery('');
                      setCustomResults([]);
                      mobileInputRef.current?.focus();
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                onClick={closeSearch}
                className="px-2.5 py-2 text-sm font-medium text-slate-300 hover:text-white shrink-0"
              >
                Cancel
              </button>

              {(query.trim().length > 0 || savedCustomLocations.length > 0) && (
                <div className="absolute left-0 right-0 top-full mt-2 z-50">
                  {renderSearchResults()}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Brand */}
              <button
                onClick={() => onSelectTab('forecasts')}
                aria-label="WardSnow, all resorts"
                className="flex items-center gap-2.5 group shrink-0 cursor-pointer"
              >
                <div className="w-8 h-8 md:w-9 md:h-9 rounded-xl bg-gradient-to-br from-sky-400 to-indigo-600 flex items-center justify-center shadow-lg shadow-sky-500/20 group-hover:scale-105 transition">
                  <Mountain className="w-4 h-4 md:w-5 md:h-5 text-[#fff]" />
                </div>
                <div className="text-left leading-tight max-[359px]:hidden">
                  <div className="flex items-center gap-1.5">
                    <span className="font-extrabold tracking-tight text-white text-base">
                      WardSnow
                    </span>
                    <span className="max-[400px]:hidden text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                      APEX
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 hidden sm:block md:hidden xl:block">
                    Open-Data Mountain Forecasts
                  </p>
                </div>
              </button>

              {/* Tabs. The full labels and the search box only fit from 1280 px. */}
              <nav className="hidden md:flex items-center gap-1 bg-slate-900/70 p-1 rounded-xl border border-slate-800">
                {navItems.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => onSelectTab(item.id)}
                      className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition cursor-pointer ${
                        active
                          ? 'bg-sky-500/20 text-sky-200 border border-sky-500/30 shadow-sm'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent'
                      }`}
                    >
                      <span className="hidden xl:block">{item.icon}</span>
                      <span className="xl:hidden">{item.mobileLabel}</span>
                      <span className="hidden xl:inline">{item.label}</span>
                    </button>
                  );
                })}
              </nav>

              {/* Right Actions: Search + Powder Alerts */}
              <div className="flex items-center gap-2 max-[400px]:gap-1 justify-end min-w-0">
                {/* Mobile Search Icon Button */}
                <button
                  onClick={() => setMobileSearchOpen(true)}
                  className="flex xl:hidden items-center justify-center w-10 h-10 rounded-xl bg-slate-900/90 border border-slate-700/80 text-slate-300 active:bg-slate-800 transition"
                  aria-label="Search resorts or mountains"
                >
                  <Search className="w-4 h-4" />
                </button>

                {/* Desktop Inline Search */}
                <div ref={boxRef} className="relative hidden xl:block min-w-0 w-60 2xl:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={query}
                    onFocus={() => setOpen(true)}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setOpen(true);
                    }}
                    aria-label="Search resort or any mountain"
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
                      aria-label="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {open && (query.trim().length > 0 || savedCustomLocations.length > 0) && (
                    <div className="absolute right-0 mt-2 w-96 z-50">
                      {renderSearchResults()}
                    </div>
                  )}
                </div>

                {/* Imperial / Metric Unit Toggle. Narrow phones only have room for the unit in use. */}
                <button
                  onClick={toggleUnits}
                  className="flex items-center justify-center min-w-10 h-10 md:h-auto px-2.5 md:py-2 rounded-xl bg-slate-900 border border-slate-700/80 hover:border-sky-500/60 active:bg-slate-800 text-xs font-mono-num font-bold transition cursor-pointer shrink-0"
                  title={units === 'imperial' ? 'Switch to Metric (cm, m, °C, km/h)' : 'Switch to Imperial (in, ft, °F, mph)'}
                  aria-label="Toggle measurement units"
                >
                  <span className={units === 'imperial' ? 'text-sky-300' : 'text-slate-500 max-[400px]:hidden'}>
                    in
                  </span>
                  <span className="text-slate-500 mx-1 max-[400px]:hidden">/</span>
                  <span className={units === 'metric' ? 'text-cyan-300' : 'text-slate-500 max-[400px]:hidden'}>
                    cm
                  </span>
                </button>

                <button
                  onClick={toggleTheme}
                  className="flex items-center justify-center w-10 h-10 md:h-9 rounded-xl bg-slate-900 border border-slate-700/80 hover:border-sky-500/60 active:bg-slate-800 text-slate-300 transition cursor-pointer shrink-0"
                  title={`Switch to ${otherTheme} mode`}
                  aria-label={`Switch to ${otherTheme} mode`}
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>

                <button
                  onClick={onOpenAlerts}
                  className="relative flex items-center justify-center gap-1.5 min-w-[40px] h-10 md:h-auto px-2.5 max-[400px]:px-2 md:px-3 md:py-2 rounded-xl bg-slate-900 border border-slate-700/80 hover:border-sky-500/60 active:bg-slate-800 text-slate-200 text-sm font-medium transition cursor-pointer shrink-0"
                  title="Powder Alerts"
                  aria-label="Powder Alerts"
                >
                  <Bell className="w-4 h-4 text-sky-400" />
                  <span className="hidden xl:inline">Alerts</span>
                  {alertCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-cyan-500 text-slate-950 font-mono-num leading-none">
                      {alertCount}
                    </span>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      {/* Mobile Fixed Bottom Tab Bar (Thumb-Reachable, All 4 Tabs Always Visible) */}
      <nav
        aria-label="Primary mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-bar/95 backdrop-blur-xl border-t border-slate-800/90 pb-safe shadow-[0_-8px_24px_var(--bar-shadow)]"
      >
        <div className="grid grid-cols-4 h-15 px-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl transition cursor-pointer ${
                  active ? 'text-sky-300' : 'text-slate-400 active:text-slate-200'
                }`}
              >
                {active && (
                  <span className="absolute top-0 inset-x-4 h-[2px] rounded-full bg-sky-400 shadow-[0_0_8px_var(--color-sky-400)]" />
                )}
                <div
                  className={`p-1 rounded-lg transition ${
                    active ? 'bg-sky-500/15 text-sky-300' : ''
                  }`}
                >
                  {item.icon}
                </div>
                <span className={`text-[10px] leading-none ${active ? 'font-bold text-sky-200' : 'font-medium'}`}>
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
