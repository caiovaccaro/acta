import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  readProductionWorkflow,
  validateWorkflowDocument,
} from '../validate-production-workflow.mjs';

const root = path.resolve(import.meta.dirname, '../../..');

test('manual dispatch workflow keeps tsx available for configuration validation', async () => {
  const source = await readProductionWorkflow(root);
  assert.equal(validateWorkflowDocument(source), true);
  assert.match(source, /workflow_dispatch:/);
  assert.match(source, /npm run config:validate:production/);
  assert.match(source, /npm ci --include=dev/);
  assert.doesNotMatch(source, /AUTO_APPROVE_TOPICS/);
});
