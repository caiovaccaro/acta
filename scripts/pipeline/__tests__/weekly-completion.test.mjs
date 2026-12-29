import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyCompletionBlockers } from '../weeklyCompletion.ts';
import { brandedEditorialMail } from '../brandedEditorialMail.ts';

test('weekly email waits for feed failures, quota, unsettled crawls and analysis', async () => {
  const stages = [
    ['rss_refresh', { feedsFailed: 2, feedsProcessed: 20, currentCrawlIds: ['one'] }],
    ['tavily_trends', { searches: 1, degraded: 'quota' }],
    ['stance_classification', { backlogRemaining: true }],
    ['content_generation', { deferred: 1 }],
  ].map(([stage, metrics]) => ({ stage, metrics, pipelineRunId: 'run' }));
  let pending = 1;
  const db = {
    pipelineStageRun: { findMany: async () => stages },
    crawlRequest: { count: async ({ where }) => { assert.deepEqual(where.id.in, ['one']); return pending; } },
  };
  assert.deepEqual(await weeklyCompletionBlockers(db, 'run'), [
    'rss_incomplete', 'tavily_incomplete', 'weekly_crawls_without_articles', 'analysis_incomplete', 'content_incomplete',
  ]);
  stages[0].metrics.feedsFailed = 0;
  stages[1].metrics.degraded = null;
  stages[2].metrics.backlogRemaining = false;
  stages[3].metrics.deferred = 0;
  pending = 0;
  assert.deepEqual(await weeklyCompletionBlockers(db, 'run'), []);
});

test('branded email keeps links and escapes untrusted headings', () => {
  const html = brandedEditorialMail('Acta <Weekly>', '<script>oops</script>\nhttps://example.invalid/article?a=1&b=2');
  assert.match(html, /Acta &lt;Weekly&gt;/);
  assert.match(html, /href="https:\/\/example.invalid\/article\?a=1&amp;b=2"/);
  assert.doesNotMatch(html, /<script>/);
});
