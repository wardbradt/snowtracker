import React, { useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  Info,
  RefreshCw,
  Snowflake,
  X,
} from 'lucide-react';
import type { LiveResortReport, MountainWebcam } from '../../shared/types.ts';
import { useUnits } from '../context/UnitsContext.tsx';
import { describeReportTime } from '../utils/reportTime.ts';
import { useDialog } from '../utils/useDialog.ts';
import { describeAge, formatClock, formatSnow, formatSnowInt, textInUnits } from '../utils/weather.ts';

const OLD_IMAGE_MINUTES = 120;

/**
 * Adds the picture times the server could not read. Caltrans refuses many cloud servers, but lets browsers
 * read when a picture was taken.
 */
function useImageTimes(webcams: MountainWebcam[]): MountainWebcam[] {
  const [times, setTimes] = useState<Record<string, string>>({});
  useEffect(() => {
    for (const { imageUrl, updatedAt } of webcams) {
      if (updatedAt || !imageUrl.startsWith('https://cwwp2.dot.ca.gov/')) continue;
      fetch(imageUrl, { method: 'HEAD', cache: 'no-store' })
        .then((res) => {
          const at = Date.parse((res.ok && res.headers.get('last-modified')) || '');
          if (at) setTimes((known) => ({ ...known, [imageUrl]: new Date(at).toISOString() }));
        })
        .catch(() => undefined);
    }
  }, [webcams]);
  return webcams.map((cam) => (cam.updatedAt ? cam : { ...cam, updatedAt: times[cam.imageUrl] }));
}

function ImageTime({ at }: { at?: string }) {
  if (!at) return <span>Image time unknown</span>;
  const minutes = (Date.now() - Date.parse(at)) / 60_000;
  return minutes > OLD_IMAGE_MINUTES ? (
    <span className="font-semibold text-amber-300">Image is {describeAge(minutes)} old</span>
  ) : (
    <span>Image from {formatClock(at)}</span>
  );
}

interface LiveOpsAndWebcamsCardProps {
  liveReport: LiveResortReport | null;
  localTimeIso: string;
  webcams: MountainWebcam[];
  resortName: string;
  webcamFallbackUrl?: string;
}

export const LiveOpsAndWebcamsCard: React.FC<LiveOpsAndWebcamsCardProps> = ({
  liveReport,
  localTimeIso,
  webcams: servedCams,
  resortName,
  webcamFallbackUrl,
}) => {
  const webcams = useImageTimes(servedCams);
  const { units } = useUnits();
  const reportTime = liveReport && describeReportTime(liveReport.updatedAt, localTimeIso);
  const [refreshSeed, setRefreshSeed] = useState(0);
  const [brokenUrls, setBrokenUrls] = useState<Set<string>>(new Set());
  const [lightboxCam, setLightboxCam] = useState<MountainWebcam | null>(null);

  const lightbox = useDialog(lightboxCam !== null, () => setLightboxCam(null));

  // The address holds the time of the picture. Without it the browser keeps an old picture under a new time.
  // Ski Utah answers 404 to any parameter but `_ts`. Caltrans takes every name.
  const pictureUrl = ({ imageUrl, updatedAt }: MountainWebcam) => {
    const version = (updatedAt ? Date.parse(updatedAt) : 0) + refreshSeed;
    if (version === 0) return imageUrl;
    const url = new URL(imageUrl);
    url.searchParams.set('_ts', String(version));
    return url.href;
  };
  // A picture that failed is tried again under its next address.
  const visibleCams = webcams.filter((c) => !brokenUrls.has(pictureUrl(c)));

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Live Official vs Estimated Snow Report & Lifts/Trails Open */}
      {liveReport && (
        <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {liveReport.isOfficial ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Official Resort Report ({liveReport.source})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-slate-800 text-sky-300 border border-slate-700">
                  <Info className="w-3.5 h-3.5" /> Estimated ({liveReport.source})
                </span>
              )}

              {liveReport.operatingStatus !== 'Unknown' && (
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                    liveReport.operatingStatus === 'Open'
                      ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                      : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                  }`}
                >
                  {liveReport.operatingStatus}
                </span>
              )}

              {liveReport.surfaceCondition && (
                <span className="text-xs text-slate-300 font-medium">
                  Surface: <strong className="text-white">{liveReport.surfaceCondition}</strong>
                </span>
              )}
            </div>

            {reportTime && (
              <span className={`text-[11px] font-mono-num ${reportTime.isOld ? 'text-amber-300' : 'text-slate-400'}`}>
                Updated {reportTime.label}
                {reportTime.isOld && ' · more than a day old'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono-num">
            <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
              <div className="text-[10px] font-sans uppercase text-slate-500 font-semibold">
                {liveReport.isOfficial ? 'Reported 24h' : 'Est. 24h'}
              </div>
              <div className="text-lg font-extrabold text-cyan-300 mt-0.5">
                {formatSnow(liveReport.snow24hIn, units, true)}
              </div>
              {liveReport.overnightIn !== null && (
                <div className="text-[10px] text-slate-500">
                  Overnight: {formatSnow(liveReport.overnightIn, units, true)}
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
              <div className="text-[10px] font-sans uppercase text-slate-500 font-semibold">
                {liveReport.isOfficial ? 'Base Depth' : 'Station depth'}
              </div>
              <div className="text-lg font-extrabold text-white mt-0.5">
                {formatSnowInt(liveReport.baseDepthIn, units)}
                {liveReport.baseDepthMaxIn ? `–${formatSnowInt(liveReport.baseDepthMaxIn, units)}` : ''}
              </div>
              {liveReport.snow48hIn !== null && (
                <div className="text-[10px] text-slate-500">
                  48h: {formatSnow(liveReport.snow48hIn, units, true)}
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
              <div className="text-[10px] font-sans uppercase text-slate-500 font-semibold">
                {liveReport.isOfficial ? 'Season YTD' : 'SNOTEL season'}
              </div>
              <div className="text-lg font-extrabold text-indigo-300 mt-0.5">
                {formatSnowInt(liveReport.seasonTotalIn, units)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
              <div className="text-[10px] font-sans uppercase text-slate-500 font-semibold">
                Lifts Open
              </div>
              <div className="text-lg font-extrabold text-emerald-300 mt-0.5">
                {liveReport.liftsOpen !== null
                  ? `${liveReport.liftsOpen}${liveReport.liftsTotal ? `/${liveReport.liftsTotal}` : ''}`
                  : '—'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
              <div className="text-[10px] font-sans uppercase text-slate-500 font-semibold">
                Trails Open
              </div>
              <div className="text-lg font-extrabold text-sky-300 mt-0.5">
                {liveReport.trailsOpen !== null
                  ? `${liveReport.trailsOpen}${liveReport.trailsTotal ? `/${liveReport.trailsTotal}` : ''}`
                  : '—'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
              <div className="text-[10px] font-sans uppercase text-slate-500 font-semibold">
                Terrain Open
              </div>
              <div className="text-lg font-extrabold text-white mt-0.5">
                {liveReport.openPct !== null ? `${liveReport.openPct}%` : '—'}
              </div>
              {liveReport.openPct !== null && (
                <div className="w-full h-1.5 rounded-full bg-slate-800 mt-1.5 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400"
                    style={{ width: `${Math.min(100, Math.max(3, liveReport.openPct))}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          {liveReport.resortComments && (
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/90 text-xs text-slate-300 leading-relaxed">
              <span className="font-bold text-slate-100 mr-1.5">{resortName} Report:</span>
              {liveReport.resortComments}
            </div>
          )}
        </div>
      )}

      {/* Embedded Live Mountain, Snow-Stake & Highway Webcams */}
      <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-cyan-400" />
              Live Mountain, Snow-Stake &amp; Pass Webcams
            </h3>
            <p className="text-xs text-slate-400">
              {visibleCams.length > 0
                ? `${visibleCams.length} cameras · Tap one to enlarge it`
                : webcamFallbackUrl
                  ? 'Direct link to official resort mountain cameras'
                  : 'No camera page is known for this resort'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {webcams.length > 0 && (
              <button
                type="button"
                onClick={() => setRefreshSeed((s) => s + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 border border-slate-700 text-slate-200 hover:border-sky-400 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh Cams
              </button>
            )}
            {webcamFallbackUrl && (
              <a
                href={webcamFallbackUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-sky-500/15 border border-sky-500/35 text-sky-300 hover:bg-sky-500/25"
              >
                All Resort Cams <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        {visibleCams.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {visibleCams.map((cam) => (
              <button
                key={cam.id}
                type="button"
                onClick={() => setLightboxCam(cam)}
                className="group text-left rounded-xl overflow-hidden bg-slate-950 border border-slate-800 hover:border-sky-500/50 transition cursor-pointer"
              >
                <div className="relative aspect-video bg-slate-900 overflow-hidden">
                  <img
                    // A new element, so that the old picture does not stay under the new time while the next one loads.
                    key={pictureUrl(cam)}
                    src={pictureUrl(cam)}
                    alt={cam.name}
                    loading="lazy"
                    onError={() => setBrokenUrls((prev) => new Set([...prev, pictureUrl(cam)]))}
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300"
                  />
                  <span
                    className={`absolute top-2 left-2 text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md backdrop-blur-md border ${
                      cam.category === 'snow-stake'
                        ? 'bg-cyan-500/80 text-slate-950 border-cyan-300'
                        : cam.category === 'highway'
                        ? 'bg-amber-500/80 text-slate-950 border-amber-300'
                        : 'bg-slate-950/75 text-sky-300 border-slate-700'
                    }`}
                  >
                    {cam.category === 'snow-stake'
                      ? 'Snow Stake'
                      : cam.category === 'highway'
                      ? 'Highway Cam'
                      : 'Mountain Cam'}
                  </span>
                </div>
                <div className="p-2.5">
                  <div className="text-xs font-bold text-white truncate">{textInUnits(cam.name, units)}</div>
                  <div className="flex items-center justify-between text-[10.5px] text-slate-500 mt-0.5">
                    <span>{cam.source}</span>
                    <ImageTime at={cam.updatedAt} />
                  </div>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="p-5 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-slate-400">
              <Snowflake className="w-4 h-4 text-sky-400 shrink-0" />
              <span>
                {webcams.length > 0
                  ? 'The camera pictures could not be loaded.'
                  : 'No camera pictures are available here right now. They come from Ski Utah and Caltrans, so most resorts outside Utah and California have none.'}
              </span>
            </div>
            {webcamFallbackUrl && (
              <a
                href={webcamFallbackUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-sky-500 text-slate-950 hover:bg-sky-400 shrink-0"
              >
                Open {resortName} Webcams <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}
      </div>

      {/* Fullscreen Webcam Lightbox */}
      {lightboxCam && (
        <div
          onClick={() => setLightboxCam(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
        >
          <div
            ref={lightbox}
            role="dialog"
            aria-modal="true"
            aria-label={lightboxCam.name}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="outline-none w-full max-w-4xl rounded-2xl bg-slate-900 border border-slate-700 overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div>
                <div className="text-sm font-bold text-white">{textInUnits(lightboxCam.name, units)}</div>
                <div className="text-xs text-slate-400">
                  {lightboxCam.source} · <ImageTime at={lightboxCam.updatedAt} />
                </div>
              </div>
              <button
                onClick={() => setLightboxCam(null)}
                aria-label="Close camera"
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[78dvh]">
              <img
                src={pictureUrl(lightboxCam)}
                alt={lightboxCam.name}
                className="max-h-[78dvh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
