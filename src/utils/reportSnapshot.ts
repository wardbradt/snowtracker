import type { ResortDetailResponse, ResortLeaderboardItem } from '../../shared/types.ts';

// A point query and a regional batch can sample different model grids. Keep
// the dashboard's mid-mountain report when both describe the same window.
export function withReportSnapshot(detail: ResortDetailResponse, board?: ResortLeaderboardItem) {
  if (!board || board.resort.id !== detail.resort.id || detail.elevationBand !== 'mid') return detail;
  const report = board.timeline.report;
  const point = detail.timeline.report;
  if (
    !report ||
    !point ||
    report.cutoff !== point.cutoff ||
    report.source !== point.source ||
    report.totals[1] == null
  )
    return detail;

  const live = detail.liveReport;
  return {
    ...detail,
    timeline: { ...detail.timeline, report, last24hIn: report.totals[1] },
    liveReport:
      live && !live.isOfficial
        ? { ...live, snow24hIn: report.totals[1], snow48hIn: report.totals[2] }
        : live,
  };
}
