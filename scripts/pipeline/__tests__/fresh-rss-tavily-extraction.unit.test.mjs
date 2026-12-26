import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');

test('production extraction uses crawl requests from the current RSS and Tavily fetch', async () => {
  const adapters = await readFile(path.join(root, 'scripts/pipeline/productionAdapters.ts'), 'utf8');
  const crawl = await readFile(path.join(root, 'apps/crawler/src/jobs/pipelineCrawl.js'), 'utf8');
  const rss = await readFile(path.join(root, 'apps/crawler/src/rss/handler.js'), 'utf8');

  assert.match(adapters, /loadCurrentRunCrawlIds/);
  assert.match(adapters, /currentIds\.has\(crawl\.id\)/);
  assert.match(adapters, /enqueueCurrentTavilyCrawls/);
  assert.match(adapters, /extractedAt: \{ gte: cutoff \}/);
  assert.match(crawl, /currentCrawlIds/);
  assert.match(crawl, /resetCurrentRssUrls/);
  assert.match(rss, /recordCurrentRssUrl/);
  assert.doesNotMatch(adapters, /playwright/i);
  assert.doesNotMatch(crawl, /playwright/i);
});
