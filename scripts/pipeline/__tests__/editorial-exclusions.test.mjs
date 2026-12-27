import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverTopics, topicExclusion } from '../../../modules/core/src/analysis/topicDiscovery.ts';

test('excluded headlines never enter discovery or contribute evidence to eligible topics', async () => {
  const articles = ['Police arrest suspect', 'NBA playoffs', 'Acidente aéreo', 'Climate policy', 'Emissions policy']
    .map((title, index) => ({ title, id: String(index), textContent: 'fixture' }));
  const provider = { discoverTopicsFromArticles: async (items) => {
    assert.deepEqual(items, articles.slice(3));
    return { topics: ['Football', 'Plane crash', 'Gaza war', 'New rules', 'Carbon tax'].map((name) => ({
      name, description: name === 'New rules' ? 'Organized crime' : '', confidence: 1, recurring: true, articleIds: ['0', '3', '4'],
    })) };
  } };
  const result = await discoverTopics(articles, [{ name: 'Israel Gaza War', moderationStatus: 'rejected' }],
    provider, { maxTopics: 1 });
  assert.deepEqual(result.map(({ name, articleIds }) => [name, articleIds]), [['Carbon tax', ['3', '4']]]);
  assert.deepEqual(await discoverTopics(articles.slice(0, 3), [], provider), []);
});

test('pending aliases stay hidden without modifying decisions or excluding unrelated subjects', () => {
  const rejected = Object.freeze([Object.freeze({ name: 'Israel Gaza war', moderationStatus: 'rejected' })]);
  assert.equal(topicExclusion({ name: 'The Gaza War' }, rejected), 'previously rejected');
  for (const name of ['Sports', 'Futebol', 'Police shooting', 'Homicídio', 'Colisão', 'Train derailment', 'Plane crash', 'Car wreck', 'Fatal collision']) {
    assert.ok(topicExclusion({ name }, rejected), name);
  }
  for (const name of ['Transport policy', 'Stock market crash', 'Healthcare reform', 'Exports']) {
    assert.equal(topicExclusion({ name }, rejected), null, name);
  }
});
