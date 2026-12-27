import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discoverTopics } from '../../../modules/core/src/analysis/topicDiscovery.ts';
import { insertFreshCrawls } from '../../../apps/crawler/src/rss/currentRssUrls.js';

test('event assignments, prior aliases and repeated proposals retain unique evidence', async () => {
  const catalog = [{ id: 'existing', name: 'Elections', moderationStatus: 'approved',
    discoveredFromArticles: [{ type: 'convergence', sourceTopics: [{ name: 'Old ballot topic' }] }] },
    { name: 'Football', moderationStatus: 'approved' }, { name: 'Rejected', moderationStatus: 'rejected' }];
  const articles = ['A', 'B', 'C', 'C'].map((title, i) => ({ title, id: String(i) }));
  const provider = { discoverTopicsFromArticles: async (_, names) => {
    assert.deepEqual(names, ['Elections']);
    return { topics: [
      ['Serbia vote', 'Elections', ['0', 'foreign']], ['Polls close', 'Elections', ['1', '0']],
      ['Old ballot topic', null, ['2']], ['Unknown', 'Missing', ['1', '2']],
      ['One off', null, ['2', '3']], ['Water quality', null, ['1']], ['Water Quality', null, ['2']],
    ].map(([name, catalogName, articleIds]) => ({ name, catalogName, articleIds, recurring: true, confidence: 0.9 })) };
  } };
  const result = await discoverTopics(articles, catalog, provider, { maxTopics: 1 });
  assert.deepEqual(result.map(t => [t.name, t.articleIds]), [['Elections', ['0','1','2']], ['Water quality', ['1','2']]]);
});

test('skip excluded URL sections and collapse DW tracking variants without losing content parameters', async () => {
  const urls = ['en/news?maca=one', 'en/news?maca=two', 'en/news?id=2', 'sports/team', 'deportes/futbol/team', 'crime/report'];
  const db = { article: { findMany: async () => [] },
    crawlRequest: { createManyAndReturn: async ({ data }) => data.map(({ url }) => ({ id: url })) } };
  const result = await insertFreshCrawls(db, urls.map(url => ({ url: 'https://www.dw.com/' + url, outletId: '1' })), x => x);
  assert.deepEqual(result, ['https://www.dw.com/en/news', 'https://www.dw.com/en/news?id=2']);
});
