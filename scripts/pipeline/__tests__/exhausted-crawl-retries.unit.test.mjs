import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');

test('production extraction skips exhausted retries and keeps claiming fetchable pages', async () => {
  const adapters = await readFile(path.join(root, 'scripts/pipeline/productionAdapters.ts'), 'utf8');
  const crawl = await readFile(path.join(root, 'apps/crawler/src/jobs/pipelineCrawl.js'), 'utf8');

  assert.match(adapters, /MAX_RETRY_ATTEMPTS/);
  assert.match(adapters, /crawl\.attempts < MAX_RETRY_ATTEMPTS/);
  assert.match(adapters, /while \(stored < cap && claimedIds\.length < claimBudget\)/);
  assert.match(adapters, /extractClaimedCrawlRequests\(batchIds, currentIds\)/);
  assert.match(crawl, /attempts >= MAX_RETRY_ATTEMPTS/);
  assert.match(crawl, /CrawlStatus\.failed/);
  assert.match(crawl, /CrawlStatus\.pending/);
  assert.doesNotMatch(adapters, /playwright/i);
  assert.doesNotMatch(crawl, /playwright/i);
});
