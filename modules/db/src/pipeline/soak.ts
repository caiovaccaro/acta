import type { PrismaClient } from '@prisma/client';
import { formatMicrosAsUsd, LEDGER_ZERO, parseDecimalToMicros } from '../../../core/src/llm/usageLedger';
import { evaluateSoak, type SoakDayMetrics, type SoakReport } from '../../../core/src/operations/soak';

export async function loadSoakReport(input: {
  db: PrismaClient;
  now?: Date;
  weeklyEditorial?: boolean;
}): Promise<SoakReport> {
  const runs = await input.db.pipelineRun.findMany({
    where: { trigger: 'scheduled' },
    orderBy: { createdAt: 'asc' },
    include: {
      llmUsages: { select: { estimatedCostUsd: true } },
      notifications: { select: { status: true, kind: true } },
    },
  });
  const days: SoakDayMetrics[] = [];
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i];
    const stamp = run.finishedAt ?? run.createdAt;
    let cost = LEDGER_ZERO;
    for (let j = 0; j < run.llmUsages.length; j += 1) {
      cost += parseDecimalToMicros(run.llmUsages[j].estimatedCostUsd.toFixed(6));
    }
    const recovered = run.status === 'completed';
    days.push({
      day: stamp.toISOString().slice(0, 10),
      runId: run.id,
      status: run.status,
      finishedAt: stamp.toISOString(),
      estimatedCostUsd: formatMicrosAsUsd(cost),
      receiptSent: run.notifications.some((row) => row.status === 'accepted'),
      recovered,
    });
  }
  const now = input.now ?? new Date();
  if (!(input.weeklyEditorial ?? (process.env.ACTA_WEEKLY_EDITORIAL === '1'))) {
    return evaluateSoak({ days, now });
  }
  const mail = await input.db.editorialMail.findMany({
    where: { acceptedAt: { lte: now }, providerMessageId: { not: null } },
    select: { key: true, topicIds: true },
  });
  const acceptedKeys = new Set(mail.map(({ key }) => key));
  const approved = await input.db.topic.findMany({
    where: { moderationStatus: 'approved', id: { in: mail.filter(({ key }) => key.startsWith('weekly/'))
      .flatMap(({ topicIds }) => topicIds) } },
    select: { editorialBatchId: true },
  });
  const pendingResults = new Set(approved.map(({ editorialBatchId }) => editorialBatchId)
    .filter((id) => !id || !acceptedKeys.has('results/' + id))).size;
  const lastDay = days.map(({ day }) => day).sort().at(-1);
  const from = lastDay ? new Date(Date.parse(lastDay) - 6 * 86400000).toISOString().slice(0, 10) : '';
  return evaluateSoak({ days: days.filter(({ day }) => day >= from), now, editorial: { acceptedKeys, pendingResults } });
}
