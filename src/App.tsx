import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AvalancheZone,
  CustomLocationResult,
  DailySnowReport,
  MeteorologistPost,
  RadarFrame,
  ResortLeaderboardItem,
  SpotlightResponse,
} from '../shared/types.ts';
import { RESORT_BY_ID } from '../shared/resorts.ts';
import {
  getAvalancheZones,
  getDailySnowReports,
  getForecasterBlogs,
  getLeaderboard,
  getRadarFrames,
  getSpotlight,
} from './api.ts';
import { Navbar, type ActiveTab } from './components/Navbar.tsx';
import { SpotlightView } from './components/SpotlightView.tsx';
import { LeaderboardView } from './components/LeaderboardView.tsx';
import { ResortDetailView } from './components/ResortDetailView.tsx';
import { DailySnowView } from './components/DailySnowView.tsx';
import { RadarMapView } from './components/RadarMapView.tsx';
import { AvalancheView } from './components/AvalancheView.tsx';
import {
  PowderAlertModal,
  type PowderAlertConfig,
} from './components/PowderAlertModal.tsx';

const DEFAULT_FAVORITES = ['snowbird', 'palisades-tahoe', 'alta', 'vail'];
const DEFAULT_ALERTS: PowderAlertConfig = { min48hInches: 6, min5dInches: 12 };
const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function readTimedCache<T>(key: string): { data: T; generatedAt: string } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: number; generatedAt: string; data: T };
    if (Date.now() - parsed.savedAt > CACHE_MAX_AGE_MS) return null;
    return { data: parsed.data, generatedAt: parsed.generatedAt };
  } catch {
    return null;
  }
}

function writeTimedCache<T>(key: string, data: T, generatedAt: string): void {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), generatedAt, data }));
  } catch {
    // Ignore storage quota errors
  }
}

interface ParsedRoute {
  tab: ActiveTab;
  resortId: string | null;
}

function parseRoute(pathname: string): ParsedRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean.startsWith('/resort/')) {
    const rid = decodeURIComponent(clean.slice('/resort/'.length));
    if (RESORT_BY_ID.has(rid)) {
      return { tab: 'forecasts', resortId: rid };
    }
  }
  if (clean === '/spotlight') return { tab: 'spotlight', resortId: null };
  if (clean === '/daily-snow') return { tab: 'daily-snow', resortId: null };
  if (clean === '/map') return { tab: 'map', resortId: null };
  if (clean === '/avalanche') return { tab: 'avalanche', resortId: null };
  return { tab: 'forecasts', resortId: null };
}

function routePathFor(tab: ActiveTab, resortId: string | null): string {
  if (resortId) return `/resort/${encodeURIComponent(resortId)}`;
  if (tab === 'forecasts') return '/';
  return `/${tab}`;
}

export const App: React.FC = () => {
  const initialRoute = useMemo(() => parseRoute(window.location.pathname), []);
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialRoute.tab);
  const [selectedResortId, setSelectedResortId] = useState<string | null>(
    initialRoute.resortId
  );
  const [customLocation, setCustomLocation] =
    useState<CustomLocationResult | null>(null);

  const [favorites, setFavorites] = useState<string[]>(() =>
    readStorage('snowtracker:favorites', DEFAULT_FAVORITES)
  );
  const [alertConfig, setAlertConfig] = useState<PowderAlertConfig>(() =>
    readStorage('snowtracker:alerts', DEFAULT_ALERTS)
  );
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);

  // Data stores — hydrated immediately from browser cache for 0ms instant paint!
  const cachedBoard = useMemo(
    () => readTimedCache<ResortLeaderboardItem[]>('wadesnow:cache:leaderboard:v7'),
    []
  );
  const cachedSpotlight = useMemo(
    () => readTimedCache<SpotlightResponse>('wadesnow:cache:spotlight:v5'),
    []
  );

  const [spotlight, setSpotlight] = useState<SpotlightResponse | null>(
    cachedSpotlight?.data ?? null
  );
  const [loadingSpotlight, setLoadingSpotlight] = useState(false);

  const [leaderboard, setLeaderboard] = useState<ResortLeaderboardItem[]>(
    cachedBoard?.data ?? []
  );
  const [leaderboardUpdated, setLeaderboardUpdated] = useState<string | null>(
    cachedBoard?.generatedAt ?? null
  );
  const [loadingBoard, setLoadingBoard] = useState(!cachedBoard);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [dailySnow, setDailySnow] = useState<DailySnowReport[]>([]);
  const [blogPosts, setBlogPosts] = useState<MeteorologistPost[]>([]);
  const [loadingDailySnow, setLoadingDailySnow] = useState(false);

  const [avyZones, setAvyZones] = useState<AvalancheZone[]>([]);
  const [loadingAvy, setLoadingAvy] = useState(false);

  const [radarFrames, setRadarFrames] = useState<RadarFrame[]>([]);

  // Browser Back / Forward URL sync
  useEffect(() => {
    const onPopState = () => {
      const next = parseRoute(window.location.pathname);
      setActiveTab(next.tab);
      setSelectedResortId(next.resortId);
      setCustomLocation(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((tab: ActiveTab, resortId: string | null) => {
    setActiveTab(tab);
    setSelectedResortId(resortId);
    setCustomLocation(null);
    const targetPath = routePathFor(tab, resortId);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    localStorage.setItem('snowtracker:favorites', JSON.stringify(favorites));
  }, [favorites]);

  useEffect(() => {
    localStorage.setItem('snowtracker:alerts', JSON.stringify(alertConfig));
  }, [alertConfig]);

  const loadLeaderboard = useCallback(async () => {
    setLoadingBoard(true);
    setBoardError(null);
    try {
      const res = await getLeaderboard();
      setLeaderboard(res.items);
      setLeaderboardUpdated(res.generatedAt);
      writeTimedCache('wadesnow:cache:leaderboard:v7', res.items, res.generatedAt);
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : 'Failed to fetch leaderboard');
    } finally {
      setLoadingBoard(false);
    }
  }, []);

  // Load leaderboard in background for alerts & quick switching
  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  // Load Snowbird vs Palisades Spotlight when active
  useEffect(() => {
    if (activeTab === 'spotlight' && !loadingSpotlight) {
      setLoadingSpotlight(true);
      getSpotlight()
        .then((res) => {
          setSpotlight(res);
          writeTimedCache('wadesnow:cache:spotlight:v5', res, res.generatedAt);
        })
        .catch(() => {})
        .finally(() => setLoadingSpotlight(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Lazily load Daily Snow + Local Meteorologist Blogs
  useEffect(() => {
    if (activeTab === 'daily-snow' && dailySnow.length === 0 && !loadingDailySnow) {
      setLoadingDailySnow(true);
      Promise.all([
        getDailySnowReports().catch(() => ({ reports: [] as DailySnowReport[] })),
        getForecasterBlogs().catch(() => ({ posts: [] as MeteorologistPost[] })),
      ])
        .then(([ds, blogs]) => {
          setDailySnow(ds.reports);
          setBlogPosts(blogs.posts);
        })
        .finally(() => setLoadingDailySnow(false));
    }
  }, [activeTab, dailySnow.length, loadingDailySnow]);

  // Lazily load Avalanche + Radar when map or avalanche tab opened
  useEffect(() => {
    if ((activeTab === 'avalanche' || activeTab === 'map') && avyZones.length === 0 && !loadingAvy) {
      setLoadingAvy(true);
      getAvalancheZones()
        .then((r) => setAvyZones(r.zones))
        .catch(() => {})
        .finally(() => setLoadingAvy(false));
    }
    if (activeTab === 'map' && radarFrames.length === 0) {
      getRadarFrames()
        .then((r) => setRadarFrames(r.frames))
        .catch(() => {});
    }
  }, [activeTab, avyZones.length, loadingAvy, radarFrames.length]);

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
      if (
        favorites.includes(item.resort.id) &&
        (item.snow48hIn >= alertConfig.min48hInches ||
          item.snow5dIn >= alertConfig.min5dInches)
      ) {
        ids.add(item.resort.id);
      }
    }
    return ids;
  }, [leaderboard, favorites, alertConfig]);

  const handleSelectTab = (tab: ActiveTab) => navigate(tab, null);
  const handleSelectResort = (resortId: string) => navigate('forecasts', resortId);

  const handleSelectCustom = (loc: CustomLocationResult) => {
    setCustomLocation(loc);
    setSelectedResortId(null);
    setActiveTab('forecasts');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#060b16] text-slate-100">
      <Navbar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onSelectResort={handleSelectResort}
        onSelectCustomLocation={handleSelectCustom}
        alertCount={alertResortIds.size}
        onOpenAlerts={() => setAlertsModalOpen(true)}
      />

      <main className="flex-1">
        {selectedResortId || customLocation ? (
          <ResortDetailView
            resortId={selectedResortId ?? undefined}
            customLocation={customLocation ?? undefined}
            isFavorite={selectedResortId ? favorites.includes(selectedResortId) : false}
            onToggleFavorite={
              selectedResortId ? () => toggleFavorite(selectedResortId) : undefined
            }
            onBack={() => navigate('forecasts', null)}
          />
        ) : activeTab === 'spotlight' ? (
          <SpotlightView
            data={spotlight}
            loading={loadingSpotlight}
            onSelectResort={handleSelectResort}
          />
        ) : activeTab === 'forecasts' ? (
          <LeaderboardView
            items={leaderboard}
            loading={loadingBoard}
            error={boardError}
            generatedAt={leaderboardUpdated}
            favorites={favorites}
            onToggleFavorite={toggleFavorite}
            onSelectResort={handleSelectResort}
            onRefresh={loadLeaderboard}
            alertResortIds={alertResortIds}
          />
        ) : activeTab === 'daily-snow' ? (
          <DailySnowView
            reports={dailySnow}
            blogPosts={blogPosts}
            loading={loadingDailySnow}
            onSelectResort={handleSelectResort}
          />
        ) : activeTab === 'map' ? (
          <RadarMapView
            leaderboard={leaderboard}
            avalancheZones={avyZones}
            radarFrames={radarFrames}
            onSelectResort={handleSelectResort}
          />
        ) : (
          <AvalancheView zones={avyZones} loading={loadingAvy} />
        )}
      </main>

      <footer className="border-t border-slate-800/80 bg-[#050912] pt-5 pb-24 md:pb-5 px-4 text-center text-xs text-slate-500">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>
            <strong className="text-slate-300">WardSnow APEX</strong> — Wet-Bulb Multi-Model Snow Forecasts · Snowbird & Palisades Ops Hub
          </div>
          <div className="text-[11px] sm:text-xs">
            Free Public Data: Open-Meteo · NOAA/NWS · USDA SNOTEL · Avalanche.org · Caltrans D3 · RainViewer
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
    </div>
  );
};

export default App;
