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
  const metrics = (stage: string) => stages.find((row) => row.pipelineRunId === runId && row.stage === stage && row.status === 'completed')
    ?.metrics as Record<string, unknown> | undefined;

  const blockers: string[] = [];
  const rss = metrics('rss_refresh');
  if (rss?.feedsFailed !== 0 || typeof rss.feedsProcessed !== 'number' || rss.feedsProcessed < 1) blockers.push('rss_incomplete');
  const extraction = metrics('article_extraction');
  if (!extraction || extraction.failed !== 0 || extraction.claimsInProgress !== 0 ||
    extraction.backlogRemaining !== false) blockers.push('extraction_incomplete');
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
  if (!metrics('verdict_recalculation')) blockers.push('verdicts_incomplete');
  const generation = metrics('content_generation');
  if (!generation || generation.skipped || generation.deferred !== 0 || generation.retryLimitReached !== 0) {
    blockers.push('content_incomplete');
  }
  return blockers;
}
