import assert from 'node:assert/strict';
import test from 'node:test';
import { tsImport } from 'tsx/esm/api';
import { currentRssBatch, insertFreshCrawls, validCrawlUrl } from '../../../apps/crawler/src/rss/currentRssUrls.js';

test('checks crawl URLs before normalization and before fetching', () => {
  for (const url of ['file:///tmp/page', 'javascript:void(0)', 'https://user:pass@example.org',
    'https://example.org/\npath', 'https://example.org/%0D', 'https://example.org/\\path',
    'https://example.org/' + 'x'.repeat(8192), null]) {
    assert.equal(validCrawlUrl(url), false);
  }
  assert.equal(validCrawlUrl('https://example.org/story?q=new%20article'), true);
});

test('overlapping feed handlers do not share candidates', async () => {
  const a = [];
  const b = [];
  await Promise.all([a, b].map((batch, i) => currentRssBatch.run(batch, async () => {
    await Promise.resolve();
    currentRssBatch.getStore().push(i);
  })));
  assert.deepEqual(a, [0]);
  assert.deepEqual(b, [1]);
  assert.equal(currentRssBatch.getStore(), undefined);
});

test('RSS and Tavily insertion returns only new rows and never resets pending or failed crawls', async () => {
  const origin = 'https://example.org/';
  const candidates = ['pending', 'failed', 'known', 'new', 'new#duplicate']
    .map((path) => ({ url: origin + path, outletId: 'outlet' }));
  candidates.push({ url: 'invalid', outletId: 'outlet' });
  const db = {
    article: { findMany: async () => [{ url: origin + 'known' }] },
    crawlRequest: {
      async createManyAndReturn({ data, skipDuplicates }) {
        assert.equal(skipDuplicates, true);
        assert.deepEqual(data.map((row) => row.url), ['pending', 'failed', 'new'].map((p) => origin + p));
        return [{ id: 'fresh' }];
      },
    },
  };
  assert.deepEqual(await insertFreshCrawls(db, candidates, (url) => url.split('#')[0]), ['fresh']);
});

test('both analysis stages require claims from the current run even when concurrent articles are newer', async () => {
  const { createProductionStageAdapters } = await tsImport('../productionAdapters.ts', import.meta.url);
  const startedAt = new Date();
  const filters = [];
  let claimedIds = ['new'];
  const db = {
    pipelineRun: { findUnique: async () => ({ startedAt, createdAt: new Date(0) }) },
    pipelineStageRun: {
      async findMany({ where }) {
        assert.deepEqual(where, { pipelineRunId: 'current', stage: 'article_extraction' });
        return [{ metrics: { claimedIds } }];
      },
    },
    article: { findMany: async ({ where }) => { filters.push(where); return []; } },
    topic: { findMany: async () => [] },
  };
  const adapters = createProductionStageAdapters({ db });
  const context = {
    runId: 'current',
    limits: { maxNewArticles: 4, maxAnalysisArticles: 4 },
    heartbeat: async () => {},
  };
  for (const ids of [['new'], []]) {
    claimedIds = ids;
    await adapters.topic_matching.run(context);
    await adapters.stance_classification.run(context);
  }
  assert.equal(filters.length, 2);
  for (const filter of filters) {
    assert.deepEqual(filter.crawlRequestId, { in: ['new'] });
    assert.deepEqual(filter.extractedAt, { gte: startedAt });
  }
});
