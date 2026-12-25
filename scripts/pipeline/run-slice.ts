#!/usr/bin/env npx tsx

import { prisma } from '../../modules/db/src/index';
import { runPipelineSlice } from '../../modules/db/src/pipeline/runSlice';
import { createProductionStageAdapters } from './productionAdapters';

const result = await runPipelineSlice({
  argv: process.argv.slice(2),
  adapters: createProductionStageAdapters({
    db: prisma,
    env: process.env,
  }),
});

process.stdout.write(`${JSON.stringify(result.summary)}\n`);
process.exitCode = result.exitCode;
