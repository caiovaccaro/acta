#!/usr/bin/env npx tsx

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
    const receiptRunId = result.summary.trigger === 'manual' ? result.summary.runId ?? undefined : undefined;
    await deliverEditorialMail(prisma, process.env, new Date(), fetch, receiptRunId);
  } catch {
    console.error('Editorial notification failed. Check the durable delivery record.');
    process.exitCode = 1;
  }
}
