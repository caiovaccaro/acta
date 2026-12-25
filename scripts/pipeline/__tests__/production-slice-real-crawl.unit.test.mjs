import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');

test('production slice CLI resolves real crawl and analysis adapters', async () => {
  const cli = await readFile(path.join(root, 'scripts/pipeline/run-slice.ts'), 'utf8');
  const adapters = await readFile(path.join(root, 'scripts/pipeline/productionAdapters.ts'), 'utf8');
  const crawl = await readFile(path.join(root, 'apps/crawler/src/jobs/pipelineCrawl.js'), 'utf8');
  const notifications = await readFile(path.join(root, 'modules/db/src/pipeline/notifications.ts'), 'utf8');

  assert.match(cli, /createProductionStageAdapters/);
  assert.match(adapters, /refreshDatabaseOutletFeeds/);
  assert.match(adapters, /extractClaimedCrawlRequests/);
  assert.match(adapters, /processArticlesForTopics/);
  assert.match(adapters, /classifyArticleStances/);
  assert.match(adapters, /calculateAndStoreVerdicts/);
  assert.match(adapters, /extracted: extraction\.extracted/);
  assert.match(crawl, /CheerioCrawler/);
  assert.doesNotMatch(crawl, /playwright/i);
  assert.doesNotMatch(adapters, /playwright/i);
  assert.match(notifications, /\['extracted', 'stored', 'processed'\]/);
});
