import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');

test('production classification accepts partial overlap and caps questions per article', async () => {
  const adapters = await readFile(path.join(root, 'scripts/pipeline/productionAdapters.ts'), 'utf8');

  assert.match(adapters, /PRODUCTION_QUESTION_MATCH_MIN_CONFIDENCE = 0\.2/);
  assert.match(adapters, /PRODUCTION_MAX_QUESTIONS_PER_ARTICLE = 3/);
  assert.match(adapters, /matchArticleToQuestions/);
  assert.match(adapters, /minConfidence: PRODUCTION_QUESTION_MATCH_MIN_CONFIDENCE/);
  assert.match(adapters, /slice\(0, PRODUCTION_MAX_QUESTIONS_PER_ARTICLE\)/);
  assert.doesNotMatch(adapters, /playwright/i);
});
