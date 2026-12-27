import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { prisma } from '../../../modules/db/src/index.ts';
import { createProductionStageAdapters } from '../productionAdapters.ts';

const describeDatabase = process.env.RUN_P1_23_DB_TESTS === '1' ? describe : describe.skip;

describeDatabase('production question matching integration', () => {
  const outletName = `P1-23 Fixture Outlet ${Date.now()}`;
  const topicName = `P1-23 climate overlap ${Date.now()}`;
  let outletId;
  let topicId;
  let questionId;
  let articleId;
  let runId;

  before(async () => {
    const outlet = await prisma.outlet.create({
      data: {
        name: outletName,
        ideology: 'Center',
        rssFeeds: [],
      },
    });
    outletId = outlet.id;
    const topic = await prisma.topic.create({
      data: {
        name: topicName,
        description: 'Fixture climate overlap topic',
        moderationStatus: 'approved',
      },
    });
    topicId = topic.id;
    const question = await prisma.question.create({
      data: {
        topicId,
        questionText: 'Is transitioning to clean energy the most effective way to reduce global warming?',
        isActive: true,
      },
    });
    questionId = question.id;
    const url = `https://fixture.example.invalid/p1-23-${Date.now()}`;
    const crawl = await prisma.crawlRequest.create({ data: { url, outletId, status: 'done' } });
    const article = await prisma.article.create({
      data: {
        url,
        crawlRequestId: crawl.id,
        outletId,
        title: 'Climate change fight focuses on global warming',
        textContent: 'The fight against global warming depends on clean energy and whether countries can reduce emissions. This fixture article overlaps some question terms without repeating the full question.',
        excerpt: 'Fixture climate overlap article',
      },
    });
    articleId = article.id;
    await prisma.topicArticle.create({
      data: {
        topicId,
        articleId,
      },
    });
    const run = await prisma.pipelineRun.create({
      data: {
        stageRuns: { create: {
          stage: 'article_extraction', status: 'completed', metrics: { claimedIds: [crawl.id] },
        } },
        trigger: 'manual',
        status: 'running',
        createdAt: new Date(article.extractedAt.getTime() - 1000),
        startedAt: new Date(article.extractedAt.getTime() + 1000),
      },
    });
    runId = run.id;
  });

  after(async () => {
    if (articleId) {
      await prisma.articleStance.deleteMany({ where: { articleId } });
      await prisma.articleAnalysisAttempt.deleteMany({ where: { articleId } });
      await prisma.topicArticle.deleteMany({ where: { articleId } });
      await prisma.article.deleteMany({ where: { id: articleId } });
    }
    if (questionId) {
      await prisma.question.deleteMany({ where: { id: questionId } });
    }
    if (topicId) {
      await prisma.topic.deleteMany({ where: { id: topicId } });
    }
    if (outletId) {
      await prisma.outlet.deleteMany({ where: { id: outletId } });
    }
    if (runId) await prisma.pipelineRun.delete({ where: { id: runId } });
    await prisma.$disconnect();
  });

  it('stores a stance when a fixture article partially overlaps an active question', async () => {
    const adapters = createProductionStageAdapters({
      db: prisma,
      env: { ACTA_LLM_MONTHLY_CEILING_USD: '30.000000' },
      llmProvider: {
        classifyStance: async () => ({
          stance: 'YesItSeemsSo',
          confidence: 0.9,
          reasoning: 'fixture',
        }),
        batchClassifyStances: async ({ items }) => items.map(() => ({
          stance: 'YesItSeemsSo',
          confidence: 0.9,
          reasoning: 'fixture',
        })),
      },
    });

    const outcome = await adapters.stance_classification.run({
      runId,
      stage: 'stance_classification',
      cursor: null,
      deadlineAt: new Date(Date.now() + 60_000),
      limits: { maxAnalysisArticles: 20, maxNewArticles: 4 },
      heartbeat: async () => {},
      checkpoint: async () => {},
    });
    const stances = await prisma.articleStance.count({
      where: { articleId, questionId },
    });

    assert.equal(outcome.kind, 'completed');
    assert.ok((outcome.metrics?.stored ?? 0) >= 1);
    assert.equal(stances, 1);
  });
});
