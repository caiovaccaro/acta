#!/usr/bin/env npx tsx

import { weeklyCompletionBlockers } from './weeklyCompletion';

import { prisma } from '../../modules/db/src/index';
import { runPipelineSlice } from '../../modules/db/src/pipeline/runSlice';
import { createProductionStageAdapters } from './productionAdapters';

import { deliverEditorialMail } from './editorialMail';

const weekly = process.env.ACTA_WEEKLY_EDITORIAL === '1';
const result = await runPipelineSlice({
  env: weekly ? { ...process.env, PIPELINE_EMAIL_DISABLED: '1' } : process.env,
  argv: process.argv.slice(2),
  adapters: createProductionStageAdapters({
    db: prisma,
    env: process.env,
  }),
});

process.stdout.write(`${JSON.stringify(result.summary)}\n`);
process.exitCode = result.exitCode;

if (weekly && result.summary.status === 'completed') {
  try {
    const now = new Date();
    const runId = result.summary.runId;
    if (!runId) throw new Error('Missing completed pipeline run ID');
    const blockers = await weeklyCompletionBlockers(prisma, runId, now);
    if (result.summary.budget.paused || result.summary.backlogRemaining || blockers.length) {
      console.warn('Weekly editorial email held', { blockers, budgetPaused: result.summary.budget.paused,
        backlogRemaining: result.summary.backlogRemaining });
    } else {
      await deliverEditorialMail(prisma, process.env, now, fetch,
        undefined, true);
    }
  } catch {
    console.error('Editorial notification failed. Check the durable delivery record.');
    process.exitCode = 1;
  }
}
