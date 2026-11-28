import React from 'react';
import { Bell, Snowflake, Star, X } from 'lucide-react';
import type { ResortLeaderboardItem } from '../../shared/types.ts';
import { formatInches } from '../utils/weather.ts';

export interface PowderAlertConfig {
  min48hInches: number;
  min5dInches: number;
}

interface PowderAlertModalProps {
  open: boolean;
  onClose: () => void;
  config: PowderAlertConfig;
  onChangeConfig: (cfg: PowderAlertConfig) => void;
  favorites: string[];
  leaderboard: ResortLeaderboardItem[];
  onSelectResort: (resortId: string) => void;
}

export const PowderAlertModal: React.FC<PowderAlertModalProps> = ({
  open,
  onClose,
  config,
  onChangeConfig,
  favorites,
  leaderboard,
  onSelectResort,
}) => {
  if (!open) return null;

  const favItems = leaderboard.filter((i) => favorites.includes(i.resort.id));
  const triggered = favItems.filter(
    (i) => i.snow48hIn >= config.min48hInches || i.snow5dIn >= config.min5dInches
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
              <Bell className="w-4 h-4 text-cyan-300" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Powder Alerts</h2>
              <p className="text-xs text-slate-400">
                Triggered automatically for your starred favorite resorts
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Threshold controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-300">
                  48-Hour Storm Alert
                </span>
                <span className="font-mono-num text-sm font-bold text-cyan-300">
                  ≥ {config.min48hInches}&quot;
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={24}
                step={1}
                value={config.min48hInches}
                onChange={(e) =>
                  onChangeConfig({ ...config, min48hInches: Number(e.target.value) })
                }
                className="w-full accent-cyan-400"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-300">
                  5-Day Cycle Alert
                </span>
                <span className="font-mono-num text-sm font-bold text-sky-300">
                  ≥ {config.min5dInches}&quot;
                </span>
              </div>
              <input
                type="range"
                min={4}
                max={48}
                step={2}
                value={config.min5dInches}
                onChange={(e) =>
                  onChangeConfig({ ...config, min5dInches: Number(e.target.value) })
                }
                className="w-full accent-sky-400"
              />
            </div>
          </div>

          {/* Active alerts list */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Active Triggers ({triggered.length} of {favItems.length} favorites)
              </h3>
            </div>

            {favItems.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-center text-sm text-slate-400">
                <Star className="w-5 h-5 text-amber-400 mx-auto mb-1.5" />
                Star any resorts on the dashboard to monitor them for powder alerts.
              </div>
            ) : triggered.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-center text-sm text-slate-400">
                No favorites meet your current thresholds yet. Lower the sliders or check the leaderboard for storm leaders.
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {triggered.map((item) => (
                  <button
                    key={item.resort.id}
                    onClick={() => {
                      onSelectResort(item.resort.id);
                      onClose();
                    }}
                    className="w-full flex items-center justify-between p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/15 transition text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <Snowflake className="w-4 h-4 text-cyan-300 shrink-0" />
                      <div>
                        <div className="text-sm font-semibold text-white">
                          {item.resort.name}, {item.resort.state}
                        </div>
                        <div className="text-xs text-cyan-200/80">
                          {item.powderQuality.label} · {item.powderQuality.avgSlr}:1 SLR
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono-num">
                      <div className="text-sm font-bold text-cyan-300">
                        {formatInches(item.snow48hIn)} / 48h
                      </div>
                      <div className="text-xs text-slate-300">
                        {formatInches(item.snow5dIn)} / 5d
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
