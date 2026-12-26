import { afterEach, describe, expect, it } from '@jest/globals';
import { createLLMConfigFromEnv, DEFAULT_OPENAI_MODEL } from '../../llm/config';

const MODEL_ENV_KEYS = [
  'OPENAI_MODEL',
  'OPENAI_MODEL_CHEAP',
  'OPENAI_MODEL_STRONG',
  'OPENAI_MODEL_CLASSIFICATION',
  'OPENAI_MODEL_VALIDATION',
  'OPENAI_MODEL_CONVERGENCE',
  'OPENAI_MODEL_GENERATION',
] as const;

describe('createLLMConfigFromEnv', () => {
  const original = new Map<string, string | undefined>();

  afterEach(() => {
    for (const [key, value] of original) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    original.clear();
  });

  function isolateModelEnv() {
    for (const key of ['OPENAI_API_KEY', ...MODEL_ENV_KEYS]) {
      original.set(key, process.env[key]);
    }
    process.env.OPENAI_API_KEY = 'test-key';
    for (const key of MODEL_ENV_KEYS) {
      delete process.env[key];
    }
  }

  it('uses a live default classification model when no override is set', () => {
    isolateModelEnv();
    const config = createLLMConfigFromEnv('classification');
    expect(DEFAULT_OPENAI_MODEL).toBe('gpt-4o-mini');
    expect(config.openai?.model).toBe('gpt-4o-mini');
    expect(config.openai?.model).not.toBe('gpt-4-turbo-preview');
  });
});
