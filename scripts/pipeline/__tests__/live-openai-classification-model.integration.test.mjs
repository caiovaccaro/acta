import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createLLMConfigFromEnv } from '../../../modules/core/src/llm/config.ts';
import { createProductionStageAdapters } from '../productionAdapters.ts';

const describeIntegration = process.env.RUN_P1_24_DB_TESTS === '1' ? describe : describe.skip;

describeIntegration('live OpenAI classification model integration', () => {
  const original = new Map();

  before(() => {
    for (const key of [
      'OPENAI_API_KEY',
      'OPENAI_MODEL',
      'OPENAI_MODEL_CHEAP',
      'OPENAI_MODEL_CLASSIFICATION',
    ]) {
      original.set(key, process.env[key]);
    }
    process.env.OPENAI_API_KEY = 'test-key';
    delete process.env.OPENAI_MODEL;
    delete process.env.OPENAI_MODEL_CHEAP;
    delete process.env.OPENAI_MODEL_CLASSIFICATION;
  });

  after(() => {
    for (const [key, value] of original) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('builds the production classification provider with the live default model', () => {
    const adapters = createProductionStageAdapters({
      db: {},
      env: process.env,
    });
    const config = createLLMConfigFromEnv('classification');

    assert.equal(typeof adapters.stance_classification.run, 'function');
    assert.equal(config.openai?.model, 'gpt-4o-mini');
  });
});
