import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyCompletionBlockers } from '../weeklyCompletion.ts';
import { brandedEditorialMail } from '../brandedEditorialMail.ts';

test('weekly email waits for feed failures, unsettled crawls and analysis even when Tavily is quota-limited', async () => {
  const stages = [
    ['rss_refresh', { feedsFailed: 2, feedsProcessed: 20, currentCrawlIds: ['one'] }],
    ['tavily_trends', { searches: 1, degraded: 'quota' }],
    ['stance_classification', { backlogRemaining: true }],
    ['article_extraction', { failed: 0, claimsInProgress: 0, backlogRemaining: false }],
    ['verdict_recalculation', { recalculated: 1 }],
    ['content_generation', { deferred: 1, retryLimitReached: 0 }],
  ].map(([stage, metrics]) => ({ stage, metrics, pipelineRunId: 'run', status: 'completed' }));
  let pending = 1;
  const db = {
    pipelineStageRun: { findMany: async () => stages },
    crawlRequest: { count: async ({ where }) => { assert.deepEqual(where.id.in, ['one']); return pending; } },
  };
  assert.deepEqual(await weeklyCompletionBlockers(db, 'run'), [
    'rss_incomplete', 'weekly_crawls_without_articles', 'analysis_incomplete', 'content_incomplete',
  ]);
  stages[0].metrics.feedsFailed = 0;
  stages[2].metrics.backlogRemaining = false;
  stages.find(({ stage }) => stage === 'content_generation').metrics.deferred = 0;
  pending = 0;
  assert.deepEqual(await weeklyCompletionBlockers(db, 'run'), []);
  stages.find(({ stage }) => stage === 'verdict_recalculation').status = 'failed';
  assert.deepEqual(await weeklyCompletionBlockers(db, 'run'), ['verdicts_incomplete']);
});

test('branded email keeps links and escapes untrusted headings', () => {
  const html = brandedEditorialMail('Acta <Weekly>', '<script>oops</script>\nhttps://example.invalid/article?a=1&b=2');
  assert.match(html, /Acta &lt;Weekly&gt;/);
  assert.match(html, /href="https:\/\/example.invalid\/article\?a=1&amp;b=2"/);
  assert.doesNotMatch(html, /<script>/);
});
