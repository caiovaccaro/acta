import { readFile } from 'node:fs/promises';
import path from 'node:path';

const UNSAFE_INPUT = /[^A-Za-z0-9_-]/;

export function parsePositiveCap(value, name) {
  if (typeof value !== 'string' || UNSAFE_INPUT.test(value)) {
    throw new Error(`${name} is not a safe integer input`);
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 500) {
    throw new Error(`${name} must be a bounded positive integer`);
  }
  return parsed;
}

export function parseTrigger(value) {
  if (value !== 'scheduled' && value !== 'manual' && value !== 'retry') {
    throw new Error('trigger must be scheduled, manual, or retry');
  }
  return value;
}

export function validateWorkflowDocument(source) {
  if (!/permissions:\n  contents: read/.test(source)) {
    throw new Error('workflow must be contents: read');
  }
  if (/\b(?:write|write-all)\b/.test(source)) {
    throw new Error('workflow must not request write permissions');
  }
  if (!/timeout-minutes:\s*330/.test(source)) {
    throw new Error('workflow timeout must be 330 minutes');
  }
  if (!source.includes("group: ${{ github.event.schedule == '10,25,40,55 * * * *' && 'acta-editorial-followup' || 'acta-production-pipeline' }}")) {
    throw new Error('workflow must isolate editorial follow-up from the production concurrency group');
  }
  if (!/cancel-in-progress:\s*false/.test(source)) {
    throw new Error('workflow must not cancel an in-progress slice');
  }
  if (!source.includes('cron: "0 9 * * 1"')) {
    throw new Error('workflow must schedule weekly on Monday at 09:00 UTC');
  }
  if (!source.includes('cron: "10,25,40,55 * * * *"') ||
      !source.includes("ACTA_EDITORIAL_FOLLOWUP: ${{ github.event.schedule == '10,25,40,55 * * * *' && '1' || '0' }}")) {
    throw new Error('workflow must schedule editorial follow-up every 15 minutes');
  }
  if (/self-hosted/.test(source) || !/runs-on:\s*ubuntu-latest/.test(source)) {
    throw new Error('workflow must use the standard public runner');
  }
  if (!/npm ci --include=dev/.test(source) || !/db:migrate:deploy/.test(source) || !/pipeline:run-slice/.test(source)) {
    throw new Error('workflow must install development tools, migrate, and run a slice');
  }
  if (!/NODE_ENV:\s*production/.test(source)) {
    throw new Error('workflow must run as production');
  }
  if (!/secrets\.(DATABASE_URL|OPENAI_API_KEY|TAVILY_API_KEY|RESEND_API_KEY|PIPELINE_EMAIL_TO|PIPELINE_EMAIL_FROM)/.test(source)) {
    throw new Error('workflow must consume the documented secret contract');
  }
  if (/echo:.*secrets\./i.test(source) || /printenv/.test(source)) {
    throw new Error('workflow must not print secrets');
  }
  return true;
}

export async function readProductionWorkflow(repoRoot) {
  return readFile(
    path.join(repoRoot, '.github/workflows/production-pipeline.yml'),
    'utf8',
  );
}
