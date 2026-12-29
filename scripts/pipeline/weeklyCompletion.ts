import type { PrismaClient } from '@prisma/client';
import { weekKey } from '../../modules/core/src/operations/editorialWeek';

export async function assessWeeklyCompletion(db: PrismaClient, runId: string, now = new Date(), noProgressSlices = 0) {
  const allowExclusions = noProgressSlices >= 3;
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
  const exclusions: string[] = [];
  const rss = metrics('rss_refresh');
  if (typeof rss?.feedsProcessed !== 'number' || rss.feedsProcessed < 1 || typeof rss.feedsFailed !== 'number') {
    blockers.push('rss_incomplete');
  } else if (rss.feedsFailed > 0) {
    if (!allowExclusions) blockers.push('rss_incomplete');
    else {
      exclusions.push(`${rss.feedsFailed} RSS feeds remained unavailable after retries.`);
      if (Array.isArray(rss.failedFeedLabels)) {
        exclusions.push(...rss.failedFeedLabels.filter((label): label is string => typeof label === 'string'));
      }
    }
  }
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
  const unresolved = ids.size ? await db.crawlRequest.findMany({
    where: { id: { in: Array.from(ids) }, article: { is: null } },
    select: { status: true, outlet: { select: { name: true } } },
  }) : [];
  if (unresolved.some(({ status }) => status !== 'failed') || (!allowExclusions && unresolved.length)) {
    blockers.push('weekly_crawls_without_articles');
  }
  if (allowExclusions) {
    const failed = new Map<string, number>();
    for (const row of unresolved.filter(({ status }) => status === 'failed')) {
      const name = row.outlet.name;
      failed.set(name, (failed.get(name) ?? 0) + 1);
    }
    for (const [outlet, count] of failed) exclusions.push(`${outlet} · ${count} article crawls failed after retries.`);
  }

  if (metrics('question_validation')?.backlogRemaining !== false) blockers.push('question_validation_incomplete');
  const analysis = metrics('stance_classification');
  if (!analysis || analysis.skipped === true || analysis.backlogRemaining !== false) blockers.push('analysis_incomplete');
  if (!metrics('verdict_recalculation')) blockers.push('verdicts_incomplete');
  const generation = metrics('content_generation');
  if (!generation || generation.skipped || generation.deferred !== 0 || generation.retryLimitReached !== 0) {
    blockers.push('content_incomplete');
  }
  return { blockers, exclusions };
}
