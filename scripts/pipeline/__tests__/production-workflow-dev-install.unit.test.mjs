import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  readProductionWorkflow,
  validateWorkflowDocument,
} from '../validate-production-workflow.mjs';

const root = path.resolve(import.meta.dirname, '../../..');

test('production workflow installs development tools under NODE_ENV=production', async () => {
  const source = await readProductionWorkflow(root);
  assert.equal(validateWorkflowDocument(source), true);
  assert.match(source, /NODE_ENV:\s*production/);
  assert.match(source, /run:\s*npm ci --include=dev/);
});

test('policy validation rejects a production install that omits development tools', async () => {
  const source = await readProductionWorkflow(root);
  const omitted = source.replace('npm ci --include=dev', 'npm ci');
  assert.throws(
    () => validateWorkflowDocument(omitted),
    /install development tools/,
  );
});
