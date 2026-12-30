import { weekKey } from '../../modules/core/src/operations/editorialWeek';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { discoverTopics, discoverQuestionsForTopic } from '../../modules/core/src/analysis';
import type { LLMProvider } from '../../modules/core/src/llm/provider';
import type { StageAdapterContext, StageAdapterMap } from '../../modules/db/src/pipeline/sliceAdapters';

const checks = [
  'public clarity', 'alignment with real debate', 'simplicity without bias',
  'anchoring in current news', 'explicit objective', 'clear binary nature', 'answerable with evidence',
];

async function currentWeekEditorialTopics(db: PrismaClient, now = new Date()) {
  const week = weekKey(now);
  const weekStart = new Date(week.slice('weekly/'.length));
  const digests = await db.editorialMail.findMany({
    where: { key: { in: [week, week + '/complete'] }, acceptedAt: { not: null } },
    select: { topicIds: true },
  });
  return {
    weekStart,
    topicIds: [...new Set(digests.flatMap(({ topicIds }) => topicIds))],
  };
}

export async function pendingBatches(db: PrismaClient, now = new Date()) {
  const { weekStart, topicIds } = await currentWeekEditorialTopics(db, now);
  if (!topicIds.length) return [];
  const accepted = await db.editorialMail.findMany({
    where: { acceptedAt: { not: null }, key: { startsWith: 'results/' } }, select: { key: true },
  });
  return db.topic.findMany({
    where: {
      id: { in: topicIds },
      moderationStatus: 'approved',
      createdAt: { gte: weekStart, lte: now },
      editorialBatchId: { not: null, notIn: accepted.map(({ key }) => key.slice('results/'.length)) },
    },
    select: { id: true, editorialBatchId: true, name: true },
    orderBy: { id: 'asc' },
  });
}

export async function currentApprovedTopicIds(db: PrismaClient, now = new Date()) {
  const { weekStart, topicIds } = await currentWeekEditorialTopics(db, now);
  const topics = await db.topic.findMany({
    where: { id: { in: topicIds }, moderationStatus: 'approved',
      editorialBatchId: null, createdAt: { gte: weekStart, lte: now } },
    select: { id: true },
  });
  return topics.map(({ id }) => id);
}

export async function hasEditorialFollowupWork(db: PrismaClient, now = new Date()) {
  if ((await currentApprovedTopicIds(db, now)).length) return true;
  const batches = await pendingBatches(db, now);
  if (!batches.length) return false;
  const ids = batches.map(({ id }) => id);
  const weekStart = new Date(weekKey(now).slice('weekly/'.length));
  const [questions, notified, undrafted] = await Promise.all([
    db.question.findMany({ where: { topicId: { in: ids } },
      select: { topicId: true, isActive: true, validationStatus: true } }),
    db.editorialMail.findMany({
      where: { key: { in: batches.map(({ editorialBatchId }) => 'question-batch-review/' + editorialBatchId) }, acceptedAt: { not: null } },
      select: { key: true },
    }),
    db.topic.count({ where: { id: { in: ids }, createdAt: { gte: weekStart, lte: now },
      questions: { none: { OR: [{ isActive: true }, { validationStatus: { in: ['pending', 'validated'] } }] } },
      topicArticles: { some: { questionRunId: null } } } }),
  ]);
  if (undrafted || questions.some((q) => q.isActive || q.validationStatus === 'pending')) return true;
  const sent = new Set(notified.map(({ key }) => key));
  return batches.some((topic) =>
    !sent.has('question-batch-review/' + topic.editorialBatchId) &&
    questions.some((q) => q.topicId === topic.id && !q.isActive && q.validationStatus === 'validated'));
}

export function installEditorialStages(
  adapters: StageAdapterMap, db: PrismaClient,
  provider: (context: StageAdapterContext) => LLMProvider,
  scopeForRun: (runId: string) => Promise<{ crawlRequestId: { in: string[] }; extractedAt: { gte: Date } } | null>,
) {
  adapters.topic_discovery.run = async (context) => {
    const scope = await scopeForRun(context.runId);
    const articles = scope ? await db.article.findMany({
      where: { ...scope, topicArticles: { none: {} } },
      take: Math.min(20, context.limits.maxNewArticles), orderBy: { id: 'asc' },
    }) : [];
    if (!articles.length) return { kind: 'completed', metrics: { processed: 0 } };
    const known = await db.topic.findMany();
    const candidates = await discoverTopics(articles, known, provider(context), { maxTopics: 5 });
    let created = 0;
    for (const candidate of candidates) {
      const evidence = articles.filter(({ id }) => candidate.articleIds?.includes(id));
      if (!evidence.length) continue;
      const match = known.find(({ id }) => id === candidate.matchedTopicId);
      if (match?.moderationStatus === 'rejected') continue;
      await db.$transaction(async (tx) => {
        const topic = match ?? await tx.topic.upsert({
          where: { name: candidate.name.trim() }, update: {},
          create: {
            name: candidate.name.trim(), description: candidate.description,
            source: 'auto_discovered', moderationStatus: 'pending', discoveredAt: new Date(),
            discoveredFromArticles: evidence.map(({ id }) => id),
          },
        });
        if (topic.moderationStatus === 'rejected') return;
        if (!match) created++;
        await tx.topicArticle.createMany({
          data: evidence.map(({ id }) => ({ articleId: id, topicId: topic.id, confidence: candidate.confidence })),
          skipDuplicates: true,
        });
      });
      await context.heartbeat();
    }
    return { kind: 'completed', metrics: { processed: articles.length, discovered: created } };
  };

  adapters.question_discovery.run = async (context) => {
    // Snapshot approvals once, including single and bulk admin actions. Replays
    // cannot assign a topic to a second batch after the conditional update.
    const reviewed = await currentApprovedTopicIds(db);
    if (reviewed.length) await db.topic.updateMany({
      where: { id: { in: reviewed }, editorialBatchId: null, moderationStatus: 'approved' },
      data: { editorialBatchId: randomUUID() },
    });
    const batches = await pendingBatches(db);
    const topics = await db.topic.findMany({
      where: {
        moderationStatus: 'approved',
        id: { in: batches.map(({ id }) => id) },
        createdAt: { gte: new Date(weekKey(new Date()).slice('weekly/'.length)) },
        topicArticles: { some: { questionRunId: null } },
        questions: { none: { OR: [{ isActive: true }, { validationStatus: { in: ['pending', 'validated'] } }] } },
      },
      orderBy: { updatedAt: 'asc' }, take: Math.min(5, context.limits.maxAnalysisArticles),
      include: { questions: true, topicArticles: { include: { article: true }, orderBy: [{ questionRunId: { sort: 'asc', nulls: 'first' } }, { assignedAt: 'desc' }], take: 8 } },
    });
    let discovered = 0;
    for (const topic of topics) {
      const articles = topic.topicArticles.map(({ article }) => article);
      const questions = await discoverQuestionsForTopic(topic, articles, topic.questions, provider(context),
        { maxQuestionsPerTopic: 3 });
      await db.$transaction(async (tx) => {
        const claimed = await tx.topicArticle.updateMany({
          where: { topicId: topic.id, articleId: { in: articles.map(({ id }) => id) },
            questionRunId: null, topic: { moderationStatus: 'approved' } },
          data: { questionRunId: context.runId },
        });
        if (!claimed.count) return;
        for (const question of questions) {
          const evidence = articles.filter(({ id }) => question.articleIds?.includes(id));
          if (!evidence.length) continue;
          await tx.question.create({ data: {
            topicId: topic.id, questionText: question.questionText.trim(), source: 'auto_discovered',
            discoveredAt: new Date(), discoveredFromArticles: evidence.map(({ id }) => id),
            sourceArticlesCount: evidence.length, confidence: question.confidence,
            isActive: false, validationStatus: 'pending', validationResults: { editorialApproved: false },
          } });
          discovered++;
        }
      });
      await context.heartbeat();
    }
    return { kind: 'completed', metrics: { processed: topics.length, discovered } };
  };

  adapters.question_validation.run = async (context) => {
    const openTopics = (await pendingBatches(db)).map(({ id }) => id);
    const where = {
      topic: { moderationStatus: 'approved' as const },
      source: 'auto_discovered' as const, validationStatus: 'pending' as const, isActive: false,
      // Only worker-created drafts participate in this queue. An open batch
      // can retain a tracked draft across the weekly boundary.
      validationResults: { path: ['editorialApproved'], equals: false },
      topicId: { in: openTopics },
    };
    const questions = await db.question.findMany({
      where,
      include: { topic: true }, orderBy: { createdAt: 'asc' }, take: Math.min(10, context.limits.maxAnalysisArticles),
    });
    const validatedQuestionIds: string[] = [];
    for (const question of questions) {
      const result = await provider(context).validateQuestion({
        question: question.questionText, topic: question.topic.name, context: question.topic.description ?? undefined,
      });
      const valid = result.isValid === true && result.overallConfidence >= 0.7
        && result.checks.length === checks.length
        && checks.every((name) => result.checks.some((c) => c.name.trim().toLowerCase() === name && c.passed === true));
      const saved = await db.question.updateMany({
        where: { id: question.id, ...where },
        data: {
          validationStatus: valid ? 'validated' : 'needs_reformulation', isActive: false,
          validationResults: { editorialApproved: false, checks: result.checks.map(({ name, passed }) => ({ name, passed })),
            overallConfidence: result.overallConfidence },
        },
      });
      if (valid && saved.count) validatedQuestionIds.push(question.id);
      await context.heartbeat();
    }
    return { kind: 'completed', cursor: { validatedQuestionIds },
      metrics: { processed: questions.length, validated: validatedQuestionIds.length,
        backlogRemaining: (await db.question.count({ where })) > 0 } };
  };
}
