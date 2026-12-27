import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  Check,
  SlidersHorizontal,
  Snowflake,
  Star,
  X,
} from 'lucide-react';
import { useDialog } from '../utils/useDialog.ts';
import type { ResortLeaderboardItem, UnitSystem } from '../../shared/types.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import { notify } from '../utils/notify.ts';
import { convertSnowInt, formatSnow, formatSnowInt, snowToInches, snowUnitSuffix } from '../utils/weather.ts';

export interface PerResortAlertRule {
  enabled: boolean;
  min48hInches: number;
  min5dInches: number;
}

export interface PowderAlertConfig {
  min48hInches: number;
  min5dInches: number;
  minReportInches?: number;
  alertOnNwsWarning?: boolean;
  browserNotificationsEnabled?: boolean;
  /** Only what was changed for a resort. The rest follows the limits above, also when those change later. */
  perResort?: Record<string, Partial<PerResortAlertRule>>;
}

export function getEffectiveRule(
  resortId: string,
  config: PowderAlertConfig
): PerResortAlertRule {
  return {
    enabled: true,
    min48hInches: config.min48hInches,
    min5dInches: config.min5dInches,
    ...config.perResort?.[resortId],
  };
}

export function withResortRule(
  config: PowderAlertConfig,
  resortId: string,
  patch: Partial<PerResortAlertRule>
): PowderAlertConfig {
  const rule = { ...config.perResort?.[resortId], ...patch };
  return { ...config, perResort: { ...config.perResort, [resortId]: rule } };
}

const SNOW_WARNING = /(winter storm|blizzard|snow|ice storm|avalanche|squall).*warning/i;

export function evaluateResortAlert(
  item: ResortLeaderboardItem,
  config: PowderAlertConfig,
  units: UnitSystem = 'imperial'
): { triggered: boolean; reasons: string[]; kinds: string[] } {
  const rule = getEffectiveRule(item.resort.id, config);
  if (!rule.enabled) return { triggered: false, reasons: [], kinds: [] };

  const reasons: string[] = [];
  /** The reasons without amounts, to tell a new reason from the same one with another number. */
  const kinds: string[] = [];
  const add = (kind: string, reason: string) => {
    kinds.push(kind);
    reasons.push(reason);
  };
  const report = item.timeline.report;
  const recent = report?.totals[1];
  if (config.minReportInches && recent != null && recent >= config.minReportInches) {
    add('report', `${report.source === 'Reported' ? 'Resort' : report.source} 24h report ${formatSnow(recent, units)}`);
  }
  if (item.snow48hIn !== null && item.snow48hIn >= rule.min48hInches) {
    add('48h', `48h ≥ ${formatSnowInt(rule.min48hInches, units)}`);
  }
  if (item.snow5dIn !== null && item.snow5dIn >= rule.min5dInches) {
    add('5d', `5d ≥ ${formatSnowInt(rule.min5dInches, units)}`);
  }
  if (config.alertOnNwsWarning !== false && item.topAlertEvent && SNOW_WARNING.test(item.topAlertEvent)) {
    add(item.topAlertEvent, `NWS ${item.topAlertEvent}`);
  }
  return { triggered: reasons.length > 0, reasons, kinds };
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

/** The limit that a typed number stands for, or null when it is not a number. */
export function limitFromText(text: string, units: UnitSystem, minIn: number, maxIn: number): number | null {
  const n = Number(text);
  return text.trim() === '' || !Number.isFinite(n) ? null : Math.min(maxIn, Math.max(minIn, snowToInches(n, units)));
}

/** Saves when the field is left, not on each key: the 2 of "20" would already send alerts. */
const LimitInput: React.FC<{
  valueIn: number;
  minIn: number;
  maxIn: number;
  units: UnitSystem;
  disabled: boolean;
  className: string;
  onSave: (inches: number) => void;
}> = ({ valueIn, minIn, maxIn, units, disabled, className, onSave }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    const limit = draft === null ? null : limitFromText(draft, units, minIn, maxIn);
    setDraft(null);
    if (limit !== null) onSave(limit);
  };
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  // Closing the window with Escape removes the field without leaving it first.
  useEffect(() => () => latest.current(), []);
  return (
    <input
      type="number"
      min={convertSnowInt(minIn, units)}
      max={convertSnowInt(maxIn, units)}
      value={draft ?? convertSnowInt(valueIn, units)}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && save()}
      className={`w-12 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-center ${className}`}
    />
  );
};

export const PowderAlertModal: React.FC<PowderAlertModalProps> = ({
  open,
  onClose,
  config,
  onChangeConfig,
  favorites,
  leaderboard,
  onSelectResort,
}) => {
  const { units } = useUnits();
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [testResult, setTestResult] = useState<'sent' | 'failed' | null>(null);
  const [showPerResort, setShowPerResort] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPerm(Notification.permission);
    }
  }, [open]);
  const panel = useDialog(open, onClose);

  if (!open) return null;

  const favItems = leaderboard.filter((i) => favorites.includes(i.resort.id));
  const triggeredEntries = favItems
    .map((item) => ({ item, evalRes: evaluateResortAlert(item, config, units) }))
    .filter((x) => x.evalRes.triggered);

  const handleEnableBrowserNotifs = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      onChangeConfig({
        ...config,
        browserNotificationsEnabled: !config.browserNotificationsEnabled,
      });
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifPerm(perm);
    if (perm === 'granted') {
      onChangeConfig({ ...config, browserNotificationsEnabled: true });
    }
  };

  const handleSendTest = async () => {
    const shown = await notify('❄️ WardSnow Powder Alert Test', 'Powder alerts work on this device.', '/');
    setTestResult(shown ? 'sent' : 'failed');
    setTimeout(() => setTestResult(null), 4000);
  };

  const updatePerResortRule = (resortId: string, patch: Partial<PerResortAlertRule>) =>
    onChangeConfig(withResortRule(config, resortId, patch));

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="alerts-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="outline-none w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border-t sm:border border-slate-700 shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col pb-safe"
      >
        {/* Mobile Sheet Drag Handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5">
          <div className="w-10 h-1 rounded-full bg-slate-700" />
        </div>

        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
              <Bell className="w-4 h-4 text-cyan-300" />
            </div>
            <div>
              <h2 id="alerts-title" className="text-base font-bold text-white">Powder Alerts &amp; Notifications</h2>
              <p className="text-xs text-slate-400">
                Global &amp; per-resort snow triggers + NWS storm alerts
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close alerts modal"
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 active:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5 sm:w-4 sm:h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto scroll-touch">
          {/* Notification banner */}
          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {config.browserNotificationsEnabled && notifPerm === 'granted' ? (
                <BellRing className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              ) : (
                <BellOff className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
              )}
              <div>
                <div className="text-xs font-bold text-white">
                  Notifications while WardSnow is open
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {notifPerm === 'unsupported'
                    ? 'Not supported in this browser.'
                    : notifPerm === 'denied'
                    ? 'Notifications blocked in browser settings.'
                    : config.browserNotificationsEnabled && notifPerm === 'granted'
                    ? 'On. WardSnow checks about every 30 minutes and only while it is open, even in a background tab. It cannot alert you once it is closed.'
                    : 'Get a notification when a favorite reaches your snow thresholds. This only works while WardSnow is open.'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {notifPerm === 'granted' && config.browserNotificationsEnabled && (
                <button
                  type="button"
                  onClick={handleSendTest}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700 hover:border-sky-400 cursor-pointer"
                >
                  {testResult === 'sent' ? (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <Check className="w-3 h-3" /> Sent
                    </span>
                  ) : testResult === 'failed' ? (
                    <span className="text-amber-300">Not shown</span>
                  ) : (
                    'Test'
                  )}
                </button>
              )}
              {notifPerm !== 'unsupported' && notifPerm !== 'denied' && (
                <button
                  type="button"
                  onClick={handleEnableBrowserNotifs}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    config.browserNotificationsEnabled && notifPerm === 'granted'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                  }`}
                >
                  {config.browserNotificationsEnabled && notifPerm === 'granted'
                    ? 'Enabled'
                    : 'Enable Alerts'}
                </button>
              )}
            </div>
          </div>

          {/* Global Default Threshold controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-300">
                  Default 48h Alert
                </span>
                <span className="font-mono-num text-sm font-bold text-cyan-300">
                  ≥ {formatSnowInt(config.min48hInches, units)}
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={24}
                step={1}
                value={config.min48hInches}
                aria-label="Default 48h Alert"
                aria-valuetext={formatSnowInt(config.min48hInches, units)}
                onChange={(e) =>
                  onChangeConfig({ ...config, min48hInches: Number(e.target.value) })
                }
                className="w-full accent-cyan-400 h-2"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-300">
                  Default 5-Day Alert
                </span>
                <span className="font-mono-num text-sm font-bold text-sky-300">
                  ≥ {formatSnowInt(config.min5dInches, units)}
                </span>
              </div>
              <input
                type="range"
                min={4}
                max={48}
                step={2}
                value={config.min5dInches}
                aria-label="Default 5-Day Alert"
                aria-valuetext={formatSnowInt(config.min5dInches, units)}
                onChange={(e) =>
                  onChangeConfig({ ...config, min5dInches: Number(e.target.value) })
                }
                className="w-full accent-sky-400 h-2"
              />
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
            <span>24-hour snow report
              <small className="block text-slate-400">Includes estimated snowfall for watched resorts.</small>
            </span>
            <select className="bg-slate-800 rounded-lg p-2" value={config.minReportInches ?? 0}
              onChange={e => onChangeConfig({...config,minReportInches:Number(e.target.value)})}>
              <option value={0}>Off</option>
              {[1,2,3,4,6,8,10,12,18,24].map(v=><option key={v} value={v}>{formatSnowInt(v,units)}+</option>)}
            </select>
          </label>

          {/* NWS Winter Warning Toggle + Per-Resort Rules Expander */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={config.alertOnNwsWarning !== false}
                onChange={(e) =>
                  onChangeConfig({ ...config, alertOnNwsWarning: e.target.checked })
                }
                className="accent-amber-400 rounded"
              />
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              Trigger on NWS snow warnings (Winter Storm, Blizzard)
            </label>

            {favItems.length > 0 && (
              <button
                type="button"
                onClick={() => setShowPerResort((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 hover:text-sky-200 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {showPerResort ? 'Hide Per-Resort Rules' : `Customize Per Resort (${favItems.length})`}
              </button>
            )}
          </div>

          {/* Per-Resort Custom Rules Panel */}
          {showPerResort && favItems.length > 0 && (
            <div className="space-y-2 p-3 rounded-xl bg-slate-950/75 border border-slate-800 max-h-56 overflow-y-auto">
              {favItems.map((item) => {
                const rule = getEffectiveRule(item.resort.id, config);
                return (
                  <div
                    key={item.resort.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800"
                  >
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) =>
                          updatePerResortRule(item.resort.id, { enabled: e.target.checked })
                        }
                        className="accent-cyan-400"
                      />
                      <span>
                        {item.resort.name}, <span className="text-slate-400">{item.resort.state}</span>
                      </span>
                    </label>
                    <div className="flex items-center gap-3 text-[11px] font-mono-num text-slate-300">
                      <label className="flex items-center gap-1">
                        <span className="text-slate-400">48h≥</span>
                        <LimitInput
                          valueIn={rule.min48hInches}
                          minIn={1}
                          maxIn={36}
                          units={units}
                          disabled={!rule.enabled}
                          onSave={(min48hInches) => updatePerResortRule(item.resort.id, { min48hInches })}
                          className="text-cyan-300"
                        />
                        <span>{snowUnitSuffix(units)}</span>
                      </label>
                      <label className="flex items-center gap-1">
                        <span className="text-slate-400">5d≥</span>
                        <LimitInput
                          valueIn={rule.min5dInches}
                          minIn={2}
                          maxIn={60}
                          units={units}
                          disabled={!rule.enabled}
                          onSave={(min5dInches) => updatePerResortRule(item.resort.id, { min5dInches })}
                          className="text-sky-300"
                        />
                        <span>{snowUnitSuffix(units)}</span>
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Active alerts list */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Active Triggers ({triggeredEntries.length} of {favItems.length} favorites)
              </h3>
            </div>

            {favItems.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-center text-sm text-slate-400">
                <Star className="w-5 h-5 text-amber-400 mx-auto mb-1.5" />
                Star any resorts on the dashboard to monitor them for powder alerts.
              </div>
            ) : triggeredEntries.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-center text-sm text-slate-400">
                No favorites meet your current thresholds yet. Lower the sliders or check the leaderboard for storm leaders.
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {triggeredEntries.map(({ item, evalRes }) => (
                  <button
                    key={item.resort.id}
                    onClick={() => {
                      onSelectResort(item.resort.id);
                      onClose();
                    }}
                    className="w-full flex items-center justify-between p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/15 active:bg-cyan-500/20 transition text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 pr-2">
                      <Snowflake className="w-4 h-4 text-cyan-300 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">
                          {item.resort.name}, {item.resort.state}
                        </div>
                        <div className="text-xs text-cyan-200/80 truncate">
                          {evalRes.reasons.join(' · ')}
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <div className="text-sm font-bold text-cyan-300">
                        {formatSnow(item.snow48hIn, units, true)} / 48h
                      </div>
                      <div className="text-xs text-slate-300">
                        {formatSnow(item.snow5dIn, units, true)} / 5d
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
