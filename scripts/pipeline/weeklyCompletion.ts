import type { PrismaClient } from '@prisma/client';
import { weekKey } from '../../modules/core/src/operations/editorialWeek';

export async function weeklyCompletionBlockers(db: PrismaClient, runId: string, now = new Date()) {
  const start = new Date(weekKey(now).slice('weekly/'.length));
  const stages = await db.pipelineStageRun.findMany({
    where: { OR: [{ pipelineRunId: runId }, {
      pipelineRun: { createdAt: { gte: start, lte: now } },
      stage: { in: ['rss_refresh', 'tavily_priority'] },
    }] },
  });
  const metrics = (stage: string) => stages.find((row) => row.pipelineRunId === runId && row.stage === stage)
    ?.metrics as Record<string, unknown> | undefined;

  const blockers: string[] = [];
  const rss = metrics('rss_refresh');
  if (rss?.feedsFailed !== 0 || !Number(rss.feedsProcessed)) blockers.push('rss_incomplete');
  const tavily = metrics('tavily_trends');
  if (!Number(tavily?.searches) || tavily?.degraded || tavily?.skipped) blockers.push('tavily_incomplete');
  const ids = new Set<string>();
  for (const stage of stages) {
    if (stage.stage !== 'rss_refresh' && stage.stage !== 'tavily_priority') continue;
    const recorded = (stage.metrics as { currentCrawlIds?: unknown } | null)?.currentCrawlIds;
    if (Array.isArray(recorded)) {
      for (const id of recorded) if (typeof id === 'string') ids.add(id);
    }
  }
  if (ids.size && await db.crawlRequest.count({
    where: { id: { in: Array.from(ids) }, article: { is: null } },
  })) blockers.push('weekly_crawls_without_articles');

  const analysis = metrics('stance_classification');
  if (!analysis || analysis.skipped === true || analysis.backlogRemaining !== false) blockers.push('analysis_incomplete');
  const generation = metrics('content_generation');
  if (!generation || generation.skipped || Number(generation.deferred) || Number(generation.retryLimitReached)) {
    blockers.push('content_incomplete');
  }
  return blockers;
}
