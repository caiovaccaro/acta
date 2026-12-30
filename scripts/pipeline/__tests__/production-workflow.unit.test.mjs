import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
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
  assert.throws(() => validateWorkflowDocument(source.replace('cron: "0 9 * * 1"', 'cron: "0 */6 * * *"')),
    /weekly on Monday/);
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

test('editorial follow-up can claim work before its deadline reserve', async () => {
  const source = await readProductionWorkflow(root);
  const deadline = await readFile(path.join(root, 'modules/db/src/pipeline/deadline.ts'), 'utf8');
  const runtime = Number(source.match(/ACTA_EDITORIAL_FOLLOWUP" == 1 ]]; then RUNTIME=(\d+)/)?.[1]);
  const reserve = Number(deadline.match(/DEFAULT_CLAIM_RESERVE_MS = (\d+) \* 60 \* 1000/)?.[1]);
  // The slice runner rounds down the remaining runtime before passing it on.
  assert.ok(runtime - 1 > reserve);
});

test('dispatch inputs reject unsafe values and accept bounded caps', () => {
  assert.equal(parsePositiveCap('20', 'max_new_articles'), 20);
  assert.equal(parseTrigger('manual'), 'manual');
  assert.throws(() => parsePositiveCap('20; rm -rf /', 'max_new_articles'));
  assert.throws(() => parsePositiveCap('0', 'max_new_articles'));
  assert.throws(() => parseTrigger('delete'));
});
