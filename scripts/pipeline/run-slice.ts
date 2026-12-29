#!/usr/bin/env npx tsx

import { prisma } from '../../modules/db/src/index';
import { runPipelineSlice } from '../../modules/db/src/pipeline/runSlice';
import { createProductionStageAdapters } from './productionAdapters';
import { hasEditorialFollowupWork } from './editorialCycle';
import { deliverEditorialMail } from './editorialMail';
import { assessWeeklyCompletion } from './weeklyCompletion';

const weekly = process.env.ACTA_WEEKLY_EDITORIAL === '1';
const followup = weekly && process.env.ACTA_EDITORIAL_FOLLOWUP === '1';
const args = process.argv.slice(2);
const runtimeArg = args.find((arg) => arg.startsWith('--max-runtime-minutes='));
const maxMinutes = Number(runtimeArg?.split('=')[1]);
const now = new Date();
const midnight = new Date(now);
midnight.setUTCHours(24, 0, 0, 0);
const deadline = Math.min(now.getTime() + maxMinutes * 60_000, midnight.getTime());
const adapters = createProductionStageAdapters({ db: prisma, env: process.env });
const search = adapters.tavily_trends.run;
let searchedThisInvocation = false;
if (weekly) adapters.tavily_trends.run = async (context) => {
  // Follow-up slices drain the same intake. Keep prior signals available
  // without repeating a paid search batch or hammering a provider limit.
  if (searchedThisInvocation) return { kind: 'completed', metrics: { reused: true } };
  const result = await search(context);
  searchedThisInvocation = true;
  return result;
};

if (followup) {
  for (const stage of ['tavily_trends', 'rss_refresh', 'tavily_priority', 'article_extraction'] as const) {
    adapters[stage].run = async () => ({ kind: 'completed', metrics: { skipped: true } });
  }
}

let consecutiveStalls = 0;
try {
  const followupWork = !followup || await hasEditorialFollowupWork(prisma);
  for (let slice = 0; followupWork; slice++) {
    if (weekly && slice >= 200) {
      console.warn('Weekly editorial email held at slice limit');
      process.exitCode = 1;
      break;
    }
    const remaining = Math.floor((deadline - Date.now()) / 60_000);
    if (weekly && Number.isFinite(deadline) && remaining < 1) {
      console.warn('Weekly editorial email held at runtime cutoff');
      break;
    }
    const result = await runPipelineSlice({
      mode: followup ? "editorial_followup" : "production",
      env: weekly ? { ...process.env, PIPELINE_EMAIL_DISABLED: '1' } : process.env,
      argv: weekly && runtimeArg && Number.isFinite(deadline)
        ? args.map((arg) => arg === runtimeArg ? '--max-runtime-minutes=' + remaining : arg)
        : args,
      adapters,
    });
    process.stdout.write(JSON.stringify(result.summary) + '\n');
    process.exitCode = result.exitCode;
    if (!weekly) break;
    if (result.summary.status === 'failed_recoverable') {
      if (++consecutiveStalls >= 3) break;
      await new Promise((resolve) => setTimeout(resolve, 5000 * 2 ** consecutiveStalls));
      continue;
    }
    if (result.summary.status !== 'completed') break;
    // Editorial approval email does not depend on RSS or Tavily coverage.
    if (followup) {
      await deliverEditorialMail(prisma, process.env, new Date(), fetch, undefined, true, [], true);
      break;
    }

    const runId = result.summary.runId;
    if (!runId) throw new Error('Missing completed pipeline run ID');
    const progress = result.summary.stages.some(({ stage, metrics }) =>
      ['article_extraction', 'question_discovery', 'question_validation', 'stance_classification', 'content_generation'].includes(stage)
      && Number((metrics as { processed?: number } | null)?.processed) > 0);
    consecutiveStalls = progress ? 0 : consecutiveStalls + 1;

    const completedAt = new Date();
    const { blockers, exclusions } = await assessWeeklyCompletion(prisma, runId, completedAt, consecutiveStalls);
    if (!result.summary.budget.paused && !result.summary.backlogRemaining && !blockers.length) {
      await deliverEditorialMail(prisma, process.env, completedAt, fetch, undefined, true, exclusions);
      break;
    }
    console.warn('Weekly editorial email held', { blockers, budgetPaused: result.summary.budget.paused,
      backlogRemaining: result.summary.backlogRemaining });
    if (result.summary.budget.paused) break;

    if (consecutiveStalls >= 3) {
      console.warn('Weekly pipeline made no progress after three slices');
      process.exitCode = 1;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 5000 * 2 ** consecutiveStalls));
  }
} catch {
  console.error('Editorial pipeline or notification failed. Check the durable run and delivery records.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
