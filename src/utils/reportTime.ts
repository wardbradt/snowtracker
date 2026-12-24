/**
 * When a resort filed its report, and whether that is too long ago for its "24h" figures to describe
 * today. A time without a zone is the resort's own, so it is compared with the resort's clock.
 */
export function describeReportTime(
  updatedAt: string | null,
  resortLocalTime: string,
  now = Date.now()
): { label: string; isOld: boolean } | null {
  if (!updatedAt) return null;
  if (!/^\d{4}-\d{2}-\d{2}T/.test(updatedAt)) return { label: updatedAt, isOld: false };
  const hasZone = updatedAt.endsWith('Z');
  const at = Date.parse(hasZone ? updatedAt : `${updatedAt}Z`);
  if (Number.isNaN(at)) return null;
  const clock = hasZone ? now : Date.parse(`${resortLocalTime}Z`);
  const label = new Date(at).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...(hasZone ? { timeZoneName: 'short' } : { timeZone: 'UTC' }),
  });
  return { label: hasZone ? label : `${label} resort time`, isOld: clock - at > 24 * 3_600_000 };
}
