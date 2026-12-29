import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  parsePositiveCap,
  parseTrigger,
  readProductionWorkflow,
  validateWorkflowDocument,
} from '../validate-production-workflow.mjs';

const root = path.resolve(import.meta.dirname, '../../..');

test('production workflow is read-only, bounded, and scheduled safely', async () => {
  const source = await readProductionWorkflow(root);
  assert.equal(validateWorkflowDocument(source), true);
  assert.throws(() => validateWorkflowDocument(source.replace('acta-editorial-followup', 'acta-production-pipeline')),
    /isolate editorial follow-up/);
  assert.throws(() => validateWorkflowDocument(source.replace('cron: "10,25,40,55 * * * *"', 'cron: "10 * * * *"')),
    /every 15 minutes/);
  assert.match(source, /timeout-minutes:\s*330/);
  assert.ok(330 < 360);
  assert.doesNotMatch(source, /echo .*secrets/);
  assert.doesNotMatch(source, /printenv/);
  assert.match(source, /npm ci --include=dev/);
  assert.match(source, /NODE_ENV:\s*production/);
});

test('dispatch inputs reject unsafe values and accept bounded caps', () => {
  assert.equal(parsePositiveCap('20', 'max_new_articles'), 20);
  assert.equal(parseTrigger('manual'), 'manual');
  assert.throws(() => parsePositiveCap('20; rm -rf /', 'max_new_articles'));
  assert.throws(() => parsePositiveCap('0', 'max_new_articles'));
  assert.throws(() => parseTrigger('delete'));
});
