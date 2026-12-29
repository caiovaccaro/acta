import {
  type PipelineRun,
  type PipelineRunStatus,
  type PipelineStageRun,
  type PipelineStageStatus,
  type PipelineTrigger,
  Prisma,
  type PrismaClient,
} from '@prisma/client';
import { prisma } from '../index';
import { assertPipelineRunTransition } from '../pipeline/stateMachine';
import { sanitizePipelineError } from '../pipeline/sanitizeError';

export class PipelineRunConflictError extends Error {
  readonly code = 'PIPELINE_RUN_CONFLICT';

  constructor() {
    super('Pipeline run state changed concurrently');
    this.name = 'PipelineRunConflictError';
  }
}

export type PipelineRunMode = "production" | "editorial_followup";

export interface CreatePipelineRunInput {
  mode?: PipelineRunMode;
  trigger: PipelineTrigger;
  deadlineAt?: Date;
  nextEligibleAt?: Date;
  summary?: Prisma.InputJsonValue;
}

export async function createPipelineRun(
  input: CreatePipelineRunInput,
  db: PrismaClient = prisma,
): Promise<PipelineRun> {
  return db.pipelineRun.create({ data: input });
}

export async function transitionPipelineRun(
  id: string,
  from: PipelineRunStatus,
  to: PipelineRunStatus,
  options: {
    heartbeatAt?: Date;
    nextEligibleAt?: Date | null;
    summary?: Prisma.InputJsonValue;
    errorCode?: string | null;
    errorMessage?: string | null;
  } = {},
  db: PrismaClient = prisma,
): Promise<PipelineRun> {
  assertPipelineRunTransition(from, to);
  const error = sanitizePipelineError(options.errorCode, options.errorMessage);
  const now = new Date();
  const terminal = to === 'completed' || to === 'failed_terminal';

  const result = await db.pipelineRun.updateMany({
    where: { id, status: from },
    data: {
      status: to,
      // A resumed run keeps the boundary used by discovery and classification.
      startedAt: from === 'queued' && to === 'running' ? now : undefined,
      heartbeatAt: options.heartbeatAt,
      finishedAt: terminal ? now : undefined,
      nextEligibleAt: options.nextEligibleAt,
      summary: options.summary,
      ...error,
    },
  });

  if (result.count !== 1) {
    throw new PipelineRunConflictError();
  }

  return db.pipelineRun.findUniqueOrThrow({ where: { id } });
}

export async function upsertPipelineStageRun(
  pipelineRunId: string,
  stage: string,
  input: {
    status?: PipelineStageStatus;
    cursor?: Prisma.InputJsonValue;
    metrics?: Prisma.InputJsonValue;
    heartbeatAt?: Date;
    errorCode?: string | null;
    errorMessage?: string | null;
  } = {},
  db: PrismaClient = prisma,
): Promise<PipelineStageRun> {
  const error = sanitizePipelineError(input.errorCode, input.errorMessage);
  const data = {
    status: input.status,
    cursor: input.cursor,
    metrics: input.metrics,
    heartbeatAt: input.heartbeatAt,
    ...error,
  };

  return db.pipelineStageRun.upsert({
    where: { pipelineRunId_stage: { pipelineRunId, stage } },
    create: {
      pipelineRunId,
      stage,
      ...data,
    },
    update: data,
  });
}

export async function listPipelineRunsByState(
  statuses: PipelineRunStatus[],
  db: PrismaClient = prisma,
): Promise<PipelineRun[]> {
  return db.pipelineRun.findMany({
    where: { status: { in: statuses } },
    orderBy: [{ nextEligibleAt: 'asc' }, { createdAt: 'asc' }],
  });
}

const RESUMABLE_STATUSES: PipelineRunStatus[] = [
  'queued',
  'running',
  'paused_deadline',
  'paused_budget',
  'blocked_moderation',
  'failed_recoverable',
];

export async function findResumablePipelineRun(
  db: PrismaClient = prisma,
  now: Date = new Date(),
  mode: PipelineRunMode = "production",
): Promise<(PipelineRun & { stageRuns: PipelineStageRun[] }) | null> {
  return db.pipelineRun.findFirst({
    where: {
      mode,
      status: { in: RESUMABLE_STATUSES },
      OR: [{ nextEligibleAt: null }, { nextEligibleAt: { lte: now } }],
    },
    orderBy: [{ nextEligibleAt: 'asc' }, { createdAt: 'asc' }],
    include: { stageRuns: true },
  });
}

export async function heartbeatPipelineRun(
  id: string,
  db: PrismaClient = prisma,
): Promise<boolean> {
  const result = await db.pipelineRun.updateMany({
    where: { id, status: 'running' },
    data: { heartbeatAt: new Date() },
  });
  return result.count === 1;
}
