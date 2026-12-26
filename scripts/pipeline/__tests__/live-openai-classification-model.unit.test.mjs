import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');

test('production classification uses a live default OpenAI model and fails recoverable runs', async () => {
  const config = await readFile(path.join(root, 'modules/core/src/llm/config.ts'), 'utf8');
  const provider = await readFile(path.join(root, 'modules/core/src/llm/providers/openaiProvider.ts'), 'utf8');
  const adapters = await readFile(path.join(root, 'scripts/pipeline/productionAdapters.ts'), 'utf8');
  const workflow = await readFile(path.join(root, '.github/workflows/production-pipeline.yml'), 'utf8');
  const sliceDecision = await readFile(path.join(root, 'modules/db/src/pipeline/sliceDecision.ts'), 'utf8');

  assert.match(config, /DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'/);
  assert.doesNotMatch(config, /gpt-4-turbo-preview/);
  assert.match(provider, /error\.status === 404/);
  assert.match(provider, /OpenAI model or resource was not found/);
  assert.match(adapters, /createLLMConfigFromEnv\('classification'\)/);
  assert.match(workflow, /OPENAI_MODEL: gpt-4o-mini/);
  assert.match(sliceDecision, /status !== 'failed_recoverable'/);
  assert.doesNotMatch(adapters, /playwright/i);
});
