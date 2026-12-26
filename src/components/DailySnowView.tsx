import React, { useState } from 'react';
import {
  Clock,
  ExternalLink,
  FileText,
  Mountain,
  Newspaper,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type { DailySnowReport, MeteorologistPost } from '../../shared/types.ts';
import { DAILY_SNOW_OFFICES, RESORT_BY_ID } from '../../shared/resorts.ts';

interface DailySnowViewProps {
  reports: DailySnowReport[];
  /** Null when they could not be loaded. */
  blogPosts: MeteorologistPost[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectResort: (resortId: string) => void;
}

export const DailySnowView: React.FC<DailySnowViewProps> = ({
  reports,
  blogPosts,
  loading,
  error,
  onRetry,
  onSelectResort,
}) => {
  const [selectedOffice, setSelectedOffice] = useState<string>('SLC');
  const [showRaw, setShowRaw] = useState(false);

  if (loading && reports.length === 0) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 text-center">
        <Newspaper className="w-8 h-8 text-sky-400 animate-pulse mx-auto mb-3" />
        <p className="text-slate-200 font-medium text-sm sm:text-base">
          Fetching live Meteorologist Discussions from {reports.length || DAILY_SNOW_OFFICES.length} NOAA NWS offices & regional ski blogs...
        </p>
      </div>
    );
  }

  if (reports.length === 0 && !blogPosts?.length) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center space-y-4">
        <p role="alert" className="text-rose-300">{error ?? 'No forecast discussions are available right now.'}</p>
        <button onClick={onRetry} className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm cursor-pointer">
          Try again
        </button>
      </div>
    );
  }

  const missing = DAILY_SNOW_OFFICES.filter((o) => !reports.some((r) => r.officeId === o.officeId));
  const active =
    reports.find((r) => r.officeId === selectedOffice) ?? reports[0];

  return (
    <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-cyan-400 mb-1">
            <Sparkles className="w-3.5 h-3.5" /> Human Meteorologist Briefings
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
            Daily Snow — Local Meteorologist Discussions
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Live twice-daily Area Forecast Discussions from {reports.length || DAILY_SNOW_OFFICES.length} NOAA NWS mountain offices plus regional ski meteorologist dispatches.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <span>NWS discussions could not be loaded. {error}</span>
          <button onClick={onRetry} className="rounded-lg border border-amber-500/40 px-2.5 py-1 font-semibold cursor-pointer">
            Try again
          </button>
        </div>
      )}

      {!error && missing.length > 0 && (
        <p role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          No discussion could be loaded for {missing.map((o) => o.regionName).join('; ')}.
        </p>
      )}

      {/* Independent Regional Ski Meteorologist Blogs Strip — Horizontal snap carousel on mobile */}
      {!blogPosts && <p className="text-xs text-slate-400">The local forecaster blogs could not be loaded.</p>}
      {blogPosts && blogPosts.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-bold uppercase tracking-wider text-cyan-300">
            <span>Independent Local Ski Meteorologists (RSS)</span>
            <span className="md:hidden text-[10px] font-medium text-slate-500 normal-case">
              Swipe →
            </span>
          </div>
          <div className="flex md:grid md:grid-cols-2 lg:grid-cols-4 gap-3 overflow-x-auto md:overflow-visible snap-x snap-mandatory -mx-3.5 px-3.5 md:mx-0 md:px-0 no-scrollbar scroll-touch">
            {blogPosts.slice(0, 4).map((post, idx) => (
              <a
                key={idx}
                href={post.link}
                target="_blank"
                rel="noreferrer"
                className="w-[82vw] max-w-[300px] md:w-auto md:max-w-none shrink-0 snap-start p-3.5 sm:p-4 rounded-2xl bg-slate-900/85 border border-slate-800 hover:border-sky-500/50 transition flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-sky-300">
                    <span className="truncate">{post.source}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </div>
                  <div className="text-sm font-bold text-white mt-1 line-clamp-2">
                    {post.title}
                  </div>
                  <p className="text-xs text-slate-400 mt-1.5 line-clamp-2">
                    {post.excerpt.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}
                  </p>
                </div>
                <div className="text-[11px] text-slate-500 mt-3 flex items-center justify-between">
                  <span className="truncate">{post.author}</span>
                  <span className="font-mono-num shrink-0 ml-2">
                    {post.publishedAt && new Date(post.publishedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                  </span>
                </div>
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Mobile Compact Horizontal Region Pill Selector (replaces 760px stacked card list on phones) */}
      <div className="lg:hidden space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Select Mountain Forecast Office ({reports.length})
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-touch -mx-3.5 px-3.5 pb-0.5">
          {reports.map((rep) => {
            const isSelected = active?.officeId === rep.officeId;
            return (
              <button
                key={rep.officeId}
                onClick={() => {
                  setSelectedOffice(rep.officeId);
                  setShowRaw(false);
                }}
                className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-sm'
                    : 'bg-slate-900 text-slate-300 border-slate-800'
                }`}
              >
                {rep.regionName}{' '}
                <span className={`font-mono-num text-[10px] ${isSelected ? 'text-slate-900/80' : 'text-sky-400'}`}>
                  ({rep.officeId})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Desktop Region Sidebar */}
        <div className="hidden lg:block lg:col-span-4 space-y-2.5 max-h-[760px] overflow-y-auto pr-1">
          {reports.map((rep) => {
            const isSelected = active?.officeId === rep.officeId;
            return (
              <button
                key={rep.officeId}
                onClick={() => {
                  setSelectedOffice(rep.officeId);
                  setShowRaw(false);
                }}
                className={`w-full text-left p-4 rounded-2xl border transition cursor-pointer ${
                  isSelected
                    ? 'bg-sky-500/15 border-sky-400/50 shadow-lg shadow-sky-500/5'
                    : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm text-white">
                    {rep.regionName}
                  </span>
                  <span className="text-[11px] font-mono-num px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 border border-slate-700">
                    {rep.issuingOffice}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1 line-clamp-1">
                  {rep.subRegions}
                </p>
                <p className="text-xs text-slate-300 mt-2 line-clamp-2 leading-relaxed">
                  {rep.headline}
                </p>
                <div className="flex items-center gap-1 text-[11px] text-slate-500 mt-2 font-mono-num">
                  <Clock className="w-3 h-3" />
                  Issued {new Date(rep.issuedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Report Reader */}
        <div className="lg:col-span-8">
          {active ? (
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 overflow-hidden">
              <div className="p-4 sm:p-6 border-b border-slate-800 bg-gradient-to-r from-sky-500/10 to-transparent">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-[11px] sm:text-xs font-mono-num uppercase tracking-wider px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30">
                    NWS {active.issuingOffice} · Forecast Discussion
                  </span>
                  <span className="text-[11px] sm:text-xs text-slate-400 font-mono-num">
                    {new Date(active.issuedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <h2 className="text-lg sm:text-xl font-extrabold text-white">
                  {active.regionName}
                </h2>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mt-3">
                  {active.resortIds.map((rid) => {
                    const r = RESORT_BY_ID.get(rid);
                    if (!r) return null;
                    return (
                      <button
                        key={rid}
                        onClick={() => onSelectResort(rid)}
                        className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 sm:py-1 rounded-lg bg-slate-950/80 border border-slate-700 text-slate-200 hover:border-sky-400 hover:text-sky-300 transition cursor-pointer"
                      >
                        <Mountain className="w-3 h-3 text-sky-400" />
                        {r.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 sm:p-6 space-y-5 sm:space-y-6">
                {active.keyTakeaways.length > 0 && (
                  <div className="p-3.5 sm:p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/25">
                    <div className="text-xs font-bold uppercase tracking-wider text-cyan-300 mb-2 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" /> Extracted Storm Highlights
                    </div>
                    <ul className="space-y-2">
                      {active.keyTakeaways.map((bullet, idx) => (
                        <li
                          key={idx}
                          className="text-xs sm:text-sm text-slate-100 leading-relaxed flex items-start gap-2"
                        >
                          <span className="text-cyan-400 mt-0.5">•</span>
                          <span>{bullet.replace(/^[•\-*]\s*/, '')}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" /> Forecast Sections
                  </div>
                  <button
                    onClick={() => setShowRaw((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 sm:py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white border border-slate-700 cursor-pointer"
                  >
                    <Terminal className="w-3 h-3" />
                    {showRaw ? 'Structured View' : 'Raw NWS Text'}
                  </button>
                </div>

                {showRaw ? (
                  <pre className="p-3.5 sm:p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 font-mono-num overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-[540px] overflow-y-auto">
                    {active.rawText}
                  </pre>
                ) : (
                  <div className="space-y-4 sm:space-y-5">
                    {active.sections.map((sec, idx) => (
                      <div key={idx} className="space-y-1.5 sm:space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-sky-300 border-b border-slate-800 pb-1.5">
                          {sec.title}
                        </h3>
                        <div className="text-xs sm:text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                          {sec.body}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="p-8 rounded-2xl bg-slate-900 border border-slate-800 text-center text-slate-400">
              No forecast discussions loaded.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
