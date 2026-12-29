/**
 * Summarize the latest recorded limit and whether a later search batch
 * recovered. Reused slices do not search and cannot clear a limit.
 */
export function tavilyCoverageNotice(orderedMetrics: readonly unknown[]): string | null {
  let notice: string | null = null;
  let recovered = false;
  for (const metrics of orderedMetrics) {
    if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) continue;
    const { searches, degraded } = metrics as { searches?: unknown; degraded?: unknown };
    if (degraded === 'weekly_cap') {
      notice = 'Acta reached its weekly Tavily limit of 250 basic searches.';
      recovered = false;
    } else if (degraded === 'rate_limited') {
      notice = 'Tavily rate-limited a search batch.';
      recovered = false;
    } else if (degraded === 'quota') {
      // Legacy telemetry also used quota for Acta's old daily/monthly caps.
      notice = 'A quota limit interrupted an earlier Tavily search batch.';
      recovered = false;
    } else if (notice && typeof searches === 'number' && searches > 0 && degraded == null) {
      recovered = true;
    }
  }
  return notice && (notice + (recovered ? ' A later search batch completed.' : ' RSS processing continued.'));
}
