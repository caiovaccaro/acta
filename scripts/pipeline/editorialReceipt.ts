import type { Prisma, PrismaClient } from '@prisma/client';

function sourceLink(value: string): string {
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
}

export async function buildEditorialReceipt(db: PrismaClient, runId: string, publicUrl: string,
  adminUrl: string, pendingTopics: Array<{ id: string; name: string; createdAt: Date }>, articleLimit = Number.POSITIVE_INFINITY) {
  const run = await db.pipelineRun.findUniqueOrThrow({ where: { id: runId } });
  const stages = await db.pipelineStageRun.findMany({ where: { pipelineRunId: runId } });
  const extraction = stages.find((stage) => stage.stage === 'article_extraction');
  const validation = stages.find((stage) => stage.stage === 'question_validation');
  const validatedQuestionIds = (validation?.cursor as { validatedQuestionIds?: string[] } | null)?.validatedQuestionIds;
  const analysis = stages.find((stage) => stage.stage === 'stance_classification');
  const scope = extraction?.metrics as { claimedIds?: string[] } | null;
  const cursor = analysis?.cursor as { affectedQuestionIds?: string[]; reportingMonth?: string } | null;
  const from = run.startedAt ?? run.createdAt;
  const to = run.finishedAt ?? from;
  const month = cursor?.reportingMonth ? new Date(cursor.reportingMonth) : undefined;
  const questionIds = cursor?.affectedQuestionIds ?? [];
  const [articles, stances, verdicts, drafts] = await Promise.all([
    db.article.findMany({
      where: { crawlRequestId: { in: scope?.claimedIds ?? [] }, extractedAt: { gte: from, lte: to } },
      select: { title: true, url: true, outlet: { select: { name: true } } }, orderBy: { title: 'asc' },
    }),
    db.articleStance.findMany({
      where: { questionId: { in: questionIds }, matchedAt: { gte: from, lte: to },
        ...(month ? { articleAnalysisAttempt: { month } } : {}) },
      include: { article: true, question: true, articleAnalysisAttempt: true }, orderBy: { id: 'asc' },
    }),
    db.verdict.findMany({
      where: { questionId: { in: questionIds }, calculatedAt: { gte: from, lte: to }, ...(month ? { month } : {}) },
      include: { question: { include: { topic: true } } }, orderBy: { id: 'asc' },
    }),
    db.question.findMany({
      where: { source: 'auto_discovered', isActive: false, validationStatus: 'validated',
        ...(validatedQuestionIds ? { id: { in: validatedQuestionIds } } : {
          updatedAt: { gte: validation?.startedAt ?? from, lte: validation?.heartbeatAt ?? to },
        }),
        validationResults: { path: ['editorialApproved'], equals: false }, topic: { moderationStatus: 'approved' } },
      select: { id: true, questionText: true, topic: { select: { name: true } } }, orderBy: { questionText: 'asc' },
    }),
  ]);
  const publicQuestion = (id: string) => new URL('/questions/' + encodeURIComponent(id), publicUrl).href;
  const admin = (kind: string, id: string) => new URL('/admin/' + kind + '/' + encodeURIComponent(id) + '/edit', adminUrl).href;
  const section = (heading: string, entries: string[]) => [heading + ' (' + entries.length + ')', ...entries].join('\n\n');
  const bullets = (value: Prisma.JsonValue) => Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];
  return [
    'Acta production run ' + run.id,
    section('Extracted articles', articles.slice(0, articleLimit).map((a) => [a.title, a.outlet.name, sourceLink(a.url)].join('\n'))),
    section('Saved stances', stances.map((s) => [
      s.article.title + ' → ' + s.articleAnalysisAttempt.stance,
      sourceLink(s.article.url), s.question.questionText, publicQuestion(s.questionId),
    ].join('\n'))),
    section('Recalculated verdicts and overviews', verdicts.map((v) => [
      v.question.questionText,
      v.question.topic.name + ' · ' + v.month.toISOString().slice(0, 7) + ' · ' + v.verdictLabel,
      publicQuestion(v.questionId),
      ...(bullets(v.overviewBullets).length ? bullets(v.overviewBullets).map((line) => '• ' + line) : ['Overview pending']),
    ].join('\n'))),
    section('Questions ready for review from this run', drafts.map((q) => [q.questionText, q.topic.name, admin('questions', q.id)].join('\n'))),
    section('New topics awaiting review from this run', pendingTopics.filter((t) => t.createdAt >= from && t.createdAt <= to).map((t) => [t.name, admin('topics', t.id)].join('\n'))),
  ].join('\n\n');
}
