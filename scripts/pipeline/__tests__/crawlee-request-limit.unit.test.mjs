import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');

test('pipeline crawl helpers isolate RSS and article request queues', async () => {
  const crawl = await readFile(path.join(root, 'apps/crawler/src/jobs/pipelineCrawl.js'), 'utf8');
  assert.match(crawl, /RequestQueue\.open/);
  assert.match(crawl, /openIsolatedQueue\('rss'\)/);
  assert.match(crawl, /openIsolatedQueue\('articles'\)/);
  assert.match(crawl, /requestQueue: await openIsolatedQueue/);
});
