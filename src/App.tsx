import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AvalancheReport,
  CustomLocationResult,
  DailySnowReport,
  MeteorologistPost,
  RadarFrame,
  ResortLeaderboardItem,
} from '../shared/types.ts';
import { RESORT_BY_ID } from '../shared/resorts.ts';
import {
  getAvalancheReport,
  getDailySnowReports,
  getForecasterBlogs,
  getLeaderboard,
  getRadarFrames,
  watchDataSource,
} from './api.ts';
import { describeFeedProblem } from './utils/avalanche.ts';
import { formatSnow } from './utils/weather.ts';
import { Navbar, type ActiveTab } from './components/Navbar.tsx';
import { DEFAULT_LIST_VIEW, LeaderboardView } from './components/LeaderboardView.tsx';
import { PageBoundary } from './components/PageBoundary.tsx';
import {
  evaluateResortAlert,
  PowderAlertModal,
  type PowderAlertConfig,
} from './components/PowderAlertModal.tsx';
import { useUnits } from './context/UnitsContext.tsx';
import { nextAlert, notify, type SentAlert } from './utils/notify.ts';
import { cleanSavedPins } from './utils/savedPins.ts';
import { useAutoRefresh } from './utils/useAutoRefresh.ts';
import { closeTopDialog } from './utils/useDialog.ts';
import { lazyView } from './utils/lazyView.tsx';

const DEFAULT_FAVORITES = ['snowbird', 'palisades-tahoe', 'alta', 'vail'];

// Loaded when first needed, so that the resort list opens fast on a slow connection.
const detail = lazyView(() => import('./components/ResortDetailView.tsx').then((m) => m.ResortDetailView));
const daily = lazyView(() => import('./components/DailySnowView.tsx').then((m) => m.DailySnowView));
const avalancheView = lazyView(() => import('./components/AvalancheView.tsx').then((m) => m.AvalancheView));
const compare = lazyView(() => import('./components/CompareResortsModal.tsx').then((m) => m.CompareResortsModal));
const map = lazyView(() => import('./components/RadarMapView.tsx').then((m) => m.RadarMapView));
const ResortDetailView = detail.View;
const DailySnowView = daily.View;
const AvalancheView = avalancheView.View;
const CompareResortsModal = compare.View;
const RadarMapView = map.View;

/** The endpoints under /api/ that each tab shows data from. */
const SOURCES_BY_TAB: Record<ActiveTab, string[]> = {
  forecasts: ['leaderboard'],
  'daily-snow': ['daily-snow', 'forecaster-blogs'],
  map: ['leaderboard', 'avalanche', 'radar'],
  avalanche: ['avalanche'],
};

const DEFAULT_ALERTS: PowderAlertConfig = {
  min48hInches: 6,
  min5dInches: 12,
  alertOnNwsWarning: true,
  browserNotificationsEnabled: false,
  perResort: {},
};
const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const BOARD_CACHE_PREFIX = 'wadesnow:cache:leaderboard:';
const BOARD_CACHE_KEY = BOARD_CACHE_PREFIX + 'v15';
const NO_ZONES: AvalancheReport['zones'] = [];
const NOTIF_MAX_DATA_AGE_MS = 3 * 60 * 60 * 1000;

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or turned off.
  }
}

function readTimedCache<T>(key: string): { data: T; generatedAt: string } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { generatedAt: string; data: T };
    if (Date.now() - Date.parse(parsed.generatedAt) > CACHE_MAX_AGE_MS) return null;
    return { data: parsed.data, generatedAt: parsed.generatedAt };
  } catch {
    return null;
  }
}

function writeTimedCache<T>(key: string, data: T, generatedAt: string): void {
  try {
    // Copies from earlier app versions are about 250 kB each and are never read again.
    for (const old of Object.keys(localStorage)) {
      if (old.startsWith(BOARD_CACHE_PREFIX) && old !== key) localStorage.removeItem(old);
    }
    localStorage.setItem(key, JSON.stringify({ generatedAt, data }));
  } catch {
    // Ignore storage quota errors
  }
}

interface ParsedRoute {
  tab: ActiveTab;
  resortId: string | null;
  customLocation: CustomLocationResult | null;
}

function parseRoute(pathname: string, search = ''): ParsedRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/custom') {
    const sp = new URLSearchParams(search);
    const lat = parseFloat(sp.get('lat') ?? '');
    const lon = parseFloat(sp.get('lon') ?? '');
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      const name = sp.get('name') || `Pin ${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
      const elev = parseFloat(sp.get('elev') ?? '');
      const countryCode = (sp.get('country') ?? '').toUpperCase();
      const admin1 = sp.get('state') || undefined;
      return {
        tab: 'forecasts',
        resortId: null,
        customLocation: {
          id: `pin-${lat.toFixed(3)}-${lon.toFixed(3)}`,
          name,
          admin1,
          country: countryCode,
          countryCode,
          lat,
          lon,
          elevationFt: Number.isFinite(elev) ? elev : null,
        },
      };
    }
  }
  if (clean.startsWith('/resort/')) {
    const rid = decodeURIComponent(clean.slice('/resort/'.length));
    if (RESORT_BY_ID.has(rid)) {
      return { tab: 'forecasts', resortId: rid, customLocation: null };
    }
  }
  if (clean === '/daily-snow') return { tab: 'daily-snow', resortId: null, customLocation: null };
  if (clean === '/map') return { tab: 'map', resortId: null, customLocation: null };
  if (clean === '/avalanche') return { tab: 'avalanche', resortId: null, customLocation: null };
  return { tab: 'forecasts', resortId: null, customLocation: null };
}

function routePathFor(
  tab: ActiveTab,
  resortId: string | null,
  custom?: CustomLocationResult | null
): string {
  if (custom) {
    const q = new URLSearchParams({
      lat: String(Math.round(custom.lat * 10000) / 10000),
      lon: String(Math.round(custom.lon * 10000) / 10000),
      name: custom.name,
      ...(custom.elevationFt === null ? {} : { elev: String(Math.round(custom.elevationFt)) }),
      // A pin dropped on the map has no country.
      ...(custom.countryCode ? { country: custom.countryCode } : {}),
      ...(custom.admin1 ? { state: custom.admin1 } : {}),
    });
    return `/custom?${q.toString()}`;
  }
  if (resortId) return `/resort/${encodeURIComponent(resortId)}`;
  if (tab === 'forecasts') return '/';
  return `/${tab}`;
}

function pushPath(path: string): void {
  const { pathname, search } = window.location;
  if (pathname + search !== path) window.history.pushState({ fromList: pathname === '/' }, '', path);
}

export const App: React.FC = () => {
  const { units } = useUnits();
  const initialRoute = useMemo(
    () => parseRoute(window.location.pathname, window.location.search),
    []
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialRoute.tab);
  const [selectedResortId, setSelectedResortId] = useState<string | null>(
    initialRoute.resortId
  );
  const [customLocation, setCustomLocation] =
    useState<CustomLocationResult | null>(initialRoute.customLocation);

  const [favorites, setFavorites] = useState<string[]>(() =>
    readStorage('snowtracker:favorites', DEFAULT_FAVORITES)
  );
  const [savedCustomLocations, setSavedCustomLocations] = useState<
    CustomLocationResult[]
  >(() => cleanSavedPins(readStorage('snowtracker:custom-pins', [])));
  const [alertConfig, setAlertConfig] = useState<PowderAlertConfig>(() =>
    readStorage('snowtracker:alerts', DEFAULT_ALERTS)
  );
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [listView, setListView] = useState(DEFAULT_LIST_VIEW);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Which endpoints the service worker last answered from its saved copies.
  const [savedSources, setSavedSources] = useState<Record<string, boolean>>({});
  useEffect(
    () =>
      watchDataSource((endpoint, saved) =>
        setSavedSources((prev) => (Boolean(prev[endpoint]) === saved ? prev : { ...prev, [endpoint]: saved }))
      ),
    []
  );

  // Data stores — hydrated immediately from browser cache for 0ms instant paint!
  const cachedBoard = useMemo(
    () => readTimedCache<ResortLeaderboardItem[]>(BOARD_CACHE_KEY),
    []
  );

  const [leaderboard, setLeaderboard] = useState<ResortLeaderboardItem[]>(
    cachedBoard?.data ?? []
  );
  const [leaderboardUpdated, setLeaderboardUpdated] = useState<string | null>(
    cachedBoard?.generatedAt ?? null
  );
  const [loadingBoard, setLoadingBoard] = useState(!cachedBoard);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [dailySnow, setDailySnow] = useState<DailySnowReport[]>([]);
  /** Null when they could not be loaded. */
  const [blogPosts, setBlogPosts] = useState<MeteorologistPost[] | null>([]);
  const [loadingDailySnow, setLoadingDailySnow] = useState(false);
  const [dailySnowUpdated, setDailySnowUpdated] = useState<string | null>(null);
  const [dailySnowError, setDailySnowError] = useState<string | null>(null);
  const dailySnowRequestedRef = useRef(false);

  const [avalanche, setAvalanche] = useState<(AvalancheReport & { generatedAt: string }) | null>(null);
  const [loadingAvy, setLoadingAvy] = useState(false);
  const [avyError, setAvyError] = useState<string | null>(null);
  const avyRequestedRef = useRef(false);

  const [radarFrames, setRadarFrames] = useState<RadarFrame[]>([]);
  const [radarFailed, setRadarFailed] = useState(false);

  // Browser Back / Forward URL sync
  useEffect(() => {
    const followUrl = () => {
      const next = parseRoute(window.location.pathname, window.location.search);
      setActiveTab(next.tab);
      setSelectedResortId(next.resortId);
      setCustomLocation(next.customLocation);
    };
    let returningTo: string | null = null;
    const onPopState = () => {
      // Back at the page that is still shown. Following the address would load a custom pin again.
      if (window.location.href === returningTo) return;
      const openedAt = closeTopDialog();
      if (openedAt === null) return followUrl();
      // On a phone, Back is the usual way to close a dialog. The page under it stays where it was.
      returningTo = openedAt;
      window.history.forward();
      setTimeout(() => {
        returningTo = null;
        // After a step forward instead of back, there may be nothing further ahead.
        if (window.location.href !== openedAt) followUrl();
      }, 300);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((tab: ActiveTab, resortId: string | null) => {
    setActiveTab(tab);
    setSelectedResortId(resortId);
    setCustomLocation(null);
    pushPath(routePathFor(tab, resortId));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    writeStorage('snowtracker:favorites', favorites);
  }, [favorites]);

  useEffect(() => {
    writeStorage('snowtracker:custom-pins', savedCustomLocations);
  }, [savedCustomLocations]);

  useEffect(() => {
    writeStorage('snowtracker:alerts', alertConfig);
  }, [alertConfig]);

  const loadLeaderboard = useCallback(async () => {
    setLoadingBoard(true);
    setBoardError(null);
    try {
      const res = await getLeaderboard();
      setLeaderboard(res.items);
      setLeaderboardUpdated(res.generatedAt);
      writeTimedCache(BOARD_CACHE_KEY, res.items, res.generatedAt);
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : 'Failed to fetch leaderboard');
    } finally {
      setLoadingBoard(false);
    }
  }, []);

  // Runs in a hidden tab too, because powder alerts depend on it.
  useAutoRefresh(leaderboardUpdated, loadLeaderboard, { saved: savedSources.leaderboard, whileHidden: true });

  // Load leaderboard in background for alerts & quick switching
  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  // Fetch the other pages once the board is up, so they open at once and also work offline. The map is
  // left out because it is large and needs a connection anyway.
  const boardReady = leaderboard.length > 0 && !loadingBoard;
  useEffect(() => {
    if (!boardReady) return;
    const id = setTimeout(() => {
      Promise.all([detail.load(), compare.load(), daily.load(), avalancheView.load()]).catch(() => {});
    }, 1500);
    return () => clearTimeout(id);
  }, [boardReady]);

  const loadDailySnow = useCallback(async () => {
    dailySnowRequestedRef.current = true;
    setLoadingDailySnow(true);
    setDailySnowError(null);
    const [reports, blogs] = await Promise.allSettled([getDailySnowReports(), getForecasterBlogs()]);
    if (reports.status === 'fulfilled') {
      setDailySnow(reports.value.reports);
      setDailySnowUpdated(reports.value.generatedAt);
    } else {
      setDailySnowError(reports.reason instanceof Error ? reports.reason.message : 'Failed to load discussions');
      dailySnowRequestedRef.current = false;
    }
    const posts = blogs.status === 'fulfilled' ? blogs.value.posts : null;
    setBlogPosts((shown) => posts ?? (shown?.length ? shown : null));
    setLoadingDailySnow(false);
  }, []);

  const loadAvalanche = useCallback(async () => {
    avyRequestedRef.current = true;
    setLoadingAvy(true);
    setAvyError(null);
    try {
      setAvalanche(await getAvalancheReport());
    } catch (err) {
      setAvyError(err instanceof Error ? err.message : 'Failed to load avalanche forecasts');
      avyRequestedRef.current = false;
    } finally {
      setLoadingAvy(false);
    }
  }, []);

  // Load the other tabs' data the first time they are opened. A failed load is tried again on the
  // next visit or from the page's own button.
  useEffect(() => {
    if (activeTab === 'daily-snow' && !dailySnowRequestedRef.current) loadDailySnow();
    if ((activeTab === 'avalanche' || activeTab === 'map') && !avyRequestedRef.current) loadAvalanche();
  }, [activeTab, loadDailySnow, loadAvalanche]);

  // A page that stays open, or is opened again hours later, must not keep yesterday's ratings.
  const showsAvalanche = activeTab === 'avalanche' || activeTab === 'map';
  useAutoRefresh(showsAvalanche ? avalanche?.generatedAt ?? null : null, loadAvalanche, { saved: savedSources.avalanche });
  useAutoRefresh(activeTab === 'daily-snow' ? dailySnowUpdated : null, loadDailySnow, { saved: savedSources['daily-snow'] });

  // Radar goes out of date within minutes, so it reloads while the map is open and when a phone wakes up.
  useEffect(() => {
    if (activeTab !== 'map') return;
    const load = () =>
      getRadarFrames().then(
        (r) => {
          setRadarFrames(r.frames);
          setRadarFailed(false);
        },
        () => setRadarFailed(true)
      );
    const wake = () => {
      if (!document.hidden) load();
    };
    load();
    const id = setInterval(load, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [activeTab]);

  const toggleFavorite = useCallback((resortId: string) => {
    setFavorites((prev) =>
      prev.includes(resortId)
        ? prev.filter((id) => id !== resortId)
        : [...prev, resortId]
    );
  }, []);

  const alertResortIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of leaderboard) {
      if (favorites.includes(item.resort.id) && evaluateResortAlert(item, alertConfig).triggered) {
        ids.add(item.resort.id);
      }
    }
    return ids;
  }, [leaderboard, favorites, alertConfig]);

  // Tell the user when a favorite crosses a threshold: once every six hours, or when a new reason appears.
  useEffect(() => {
    if (
      // Moving a slider passes through limits that nobody chose.
      alertsModalOpen ||
      !alertConfig.browserNotificationsEnabled ||
      !('Notification' in window) ||
      Notification.permission !== 'granted' ||
      // The board saved from the last visit can be days old.
      !leaderboardUpdated ||
      Date.now() - Date.parse(leaderboardUpdated) > NOTIF_MAX_DATA_AGE_MS
    ) {
      return;
    }

    const now = Date.now();
    const sent = readStorage<Record<string, SentAlert | number>>('snowtracker:notified-map', {});
    for (const item of leaderboard.filter((i) => favorites.includes(i.resort.id))) {
      const { triggered, reasons, kinds } = evaluateResortAlert(item, alertConfig, units);
      const before = sent[item.resort.id];
      const next = triggered ? nextAlert(before, kinds, now) : null;
      if (!next) continue;
      const saveSent = (alert: SentAlert | number) => {
        sent[item.resort.id] = alert;
        writeStorage('snowtracker:notified-map', sent);
      };
      // Marked at once, so that a rerun of this effect does not send it twice.
      saveSent(next);
      notify(
        `❄️ Powder Alert: ${item.resort.name}`,
        `${formatSnow(item.snow48hIn, units)} / 48h · ${formatSnow(item.snow5dIn, units)} / 5d (${reasons.join(', ')})`,
        `/resort/${item.resort.id}`
      ).then((shown) => {
        if (!shown) saveSent(before ?? 0);
      });
    }
  }, [leaderboard, leaderboardUpdated, favorites, alertConfig, alertsModalOpen, units]);

  const handleSelectTab = useCallback((tab: ActiveTab) => navigate(tab, null), [navigate]);
  const handleSelectResort = useCallback(
    (resortId: string) => navigate('forecasts', resortId),
    [navigate]
  );

  const handleSelectCustom = useCallback((loc: CustomLocationResult) => {
    setCustomLocation(loc);
    setSelectedResortId(null);
    setActiveTab('forecasts');
    pushPath(routePathFor('forecasts', null, loc));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const toggleSaveCustomLocation = useCallback((loc: CustomLocationResult) => {
    setSavedCustomLocations((prev) => {
      const exists = prev.some(
        (p) =>
          Math.abs(p.lat - loc.lat) < 0.002 && Math.abs(p.lon - loc.lon) < 0.002
      );
      if (exists) {
        return prev.filter(
          (p) =>
            !(
              Math.abs(p.lat - loc.lat) < 0.002 &&
              Math.abs(p.lon - loc.lon) < 0.002
            )
        );
      }
      return [loc, ...prev];
    });
  }, []);

  const removeCustomLocation = useCallback((id: string) => {
    setSavedCustomLocations((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const isCurrentCustomSaved = useMemo(() => {
    if (!customLocation) return false;
    return savedCustomLocations.some(
      (p) =>
        Math.abs(p.lat - customLocation.lat) < 0.002 &&
        Math.abs(p.lon - customLocation.lon) < 0.002
    );
  }, [customLocation, savedCustomLocations]);

  const toggleCompare = useCallback((resortId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(resortId)) return prev.filter((id) => id !== resortId);
      if (prev.length >= 4) return [...prev.slice(1), resortId];
      return [...prev, resortId];
    });
  }, []);

  const compareItems = useMemo(
    () =>
      compareIds
        .map((id) => leaderboard.find((i) => i.resort.id === id))
        .filter((i): i is ResortLeaderboardItem => Boolean(i)),
    [compareIds, leaderboard]
  );

  const handleCompareFavorites = useCallback(() => {
    const validFavs = favorites
      .filter((id) => leaderboard.some((i) => i.resort.id === id))
      .slice(0, 4);
    if (validFavs.length >= 2) {
      setCompareIds(validFavs);
      setCompareModalOpen(true);
    }
  }, [favorites, leaderboard]);

  const sourcesOnScreen = customLocation
    ? ['custom-forecast']
    : selectedResortId
    ? ['resort']
    : SOURCES_BY_TAB[activeTab];

  return (
    <div className="min-h-screen flex flex-col bg-[#060b16] text-slate-100">
      <Navbar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onSelectResort={handleSelectResort}
        onSelectCustomLocation={handleSelectCustom}
        savedCustomLocations={savedCustomLocations}
        alertCount={alertResortIds.size}
        onOpenAlerts={() => setAlertsModalOpen(true)}
      />

      {(isOffline || sourcesOnScreen.some((endpoint) => savedSources[endpoint])) && (
        <div role="status" className="bg-amber-500/15 border-b border-amber-500/35 px-4 py-2 text-center text-xs font-semibold text-amber-200">
          {isOffline ? 'You are offline.' : 'New data could not be loaded.'} Showing saved data, which may be out of
          date. Check the update times. Do not rely on saved road or avalanche information.
        </div>
      )}

      <main className="flex-1">
        <PageBoundary key={`${activeTab}/${selectedResortId ?? customLocation?.id ?? ''}`}>
          {selectedResortId || customLocation ? (
            <ResortDetailView
              key={selectedResortId ?? customLocation?.id}
              isSavedCopy={savedSources[customLocation ? 'custom-forecast' : 'resort']}
              boardItem={leaderboard.find(item => item.resort.id === selectedResortId)}
              resortId={selectedResortId ?? undefined}
              customLocation={customLocation ?? undefined}
              isFavorite={selectedResortId ? favorites.includes(selectedResortId) : false}
              onToggleFavorite={
                selectedResortId ? () => toggleFavorite(selectedResortId) : undefined
              }
              isCustomSaved={isCurrentCustomSaved}
              onToggleCustomSaved={
                customLocation
                  ? () => toggleSaveCustomLocation(customLocation)
                  : undefined
              }
              // The browser's own way back returns to the same place in the list.
              onBack={() => (window.history.state?.fromList ? window.history.back() : navigate('forecasts', null))}
            />
          ) : activeTab === 'forecasts' ? (
            <LeaderboardView
              view={listView}
              onChangeView={(patch) => setListView((v) => ({ ...v, ...patch }))}
              items={leaderboard}
              loading={loadingBoard}
              error={boardError}
              generatedAt={leaderboardUpdated}
              favorites={favorites}
              onToggleFavorite={toggleFavorite}
              onSelectResort={handleSelectResort}
              onRefresh={loadLeaderboard}
              alertResortIds={alertResortIds}
              savedCustomLocations={savedCustomLocations}
              onSelectCustomLocation={handleSelectCustom}
              onRemoveCustomLocation={removeCustomLocation}
              compareIds={compareIds}
              onToggleCompare={toggleCompare}
              onOpenCompare={() => setCompareModalOpen(true)}
              onCompareFavorites={handleCompareFavorites}
              onClearCompare={() => setCompareIds([])}
            />
          ) : activeTab === 'daily-snow' ? (
            <DailySnowView
              reports={dailySnow}
              blogPosts={blogPosts}
              loading={loadingDailySnow}
              error={dailySnowError}
              onRetry={loadDailySnow}
              onSelectResort={handleSelectResort}
            />
          ) : activeTab === 'map' ? (
            <RadarMapView
              leaderboard={leaderboard}
              avalancheZones={avalanche?.zones ?? NO_ZONES}
              avalancheProblem={
                avyError
                  ? `Avalanche zones could not be ${avalanche ? 'refreshed' : 'loaded'}.`
                  : avalanche?.feeds.map(describeFeedProblem).filter(Boolean).join(' ') || null
              }
              radarFrames={radarFrames}
              radarFailed={radarFailed}
              onSelectResort={handleSelectResort}
              onSelectCustomLocation={handleSelectCustom}
            />
          ) : (
            <AvalancheView
              zones={avalanche?.zones ?? NO_ZONES}
              feeds={avalanche?.feeds ?? []}
              updatedAt={avalanche?.generatedAt ?? null}
              loading={loadingAvy || !(avalanche || avyError)}
              error={avyError}
              onRetry={loadAvalanche}
            />
          )}
        </PageBoundary>
      </main>

      <footer className="border-t border-slate-800/80 bg-[#050912] pt-5 pb-24 md:pb-5 px-4 text-center text-xs text-slate-500">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>
            <strong className="text-slate-300">WardSnow APEX</strong> — Global Multi-Model Snow Forecasts · 82-Member Ensembles · Backcountry Pins
          </div>
          <div className="text-[11px] sm:text-xs">
            Open Data: Open-Meteo (NBM · Euro 9km · AIFS · ICON-CH · AROME · JMA) · NOAA/NWS · USDA SNOTEL · Avalanche.org &amp; EAWS · RainViewer
            <div>
              Resort locations from <a className="underline" href="https://openskistats.org/ski-areas/">OpenSkiStats</a>
              {' '}via <a className="underline" href="https://openskimap.org/">OpenSkiMap</a> and{' '}
              <a className="underline" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
            </div>
          </div>
        </div>
      </footer>

      <PowderAlertModal
        open={alertsModalOpen}
        onClose={() => setAlertsModalOpen(false)}
        config={alertConfig}
        onChangeConfig={setAlertConfig}
        favorites={favorites}
        leaderboard={leaderboard}
        onSelectResort={handleSelectResort}
      />

      {compareModalOpen && (
        <PageBoundary onClose={() => setCompareModalOpen(false)}>
          <CompareResortsModal
            open
            items={compareItems}
            onClose={() => setCompareModalOpen(false)}
            onRemove={(id) => {
              setCompareIds((prev) => {
                const next = prev.filter((x) => x !== id);
                if (next.length < 2) setCompareModalOpen(false);
                return next;
              });
            }}
            onSelectResort={handleSelectResort}
          />
        </PageBoundary>
      )}
    </div>
  );
};

export default App;
