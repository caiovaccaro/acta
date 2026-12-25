import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { prisma } from '../../../modules/db/src/index.ts';
import { runPipelineSlice } from '../../../modules/db/src/pipeline/runSlice.ts';
import { createProductionStageAdapters } from '../productionAdapters.ts';
import { startFixtureServer } from './fixtureServer.mjs';

const describeDatabase = process.env.RUN_P1_20_E2E_TESTS === '1' ? describe : describe.skip;

describeDatabase('production slice analysis E2E', () => {
  const outletName = `P1-20 E2E Outlet ${Date.now()}`;
  const approvedTopicName = 'Fixture climate policy';
  const pendingTopicName = `Pending fixture topic ${Date.now()}`;
  let fixture;
  let approvedTopic;
  let pendingTopic;
  let question;

  before(async () => {
    const leftovers = await prisma.outlet.findMany({
      where: { name: { startsWith: 'Debug Outlet' } },
    });
    for (const leftover of leftovers) {
      const articles = await prisma.article.findMany({ where: { outletId: leftover.id } });
      const articleIds = articles.map((article) => article.id);
      await prisma.articleStance.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.articleAnalysisAttempt.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.topicArticle.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.article.deleteMany({ where: { outletId: leftover.id } });
      await prisma.crawlRequest.deleteMany({ where: { outletId: leftover.id } });
      await prisma.outlet.delete({ where: { id: leftover.id } });
    }
    fixture = await startFixtureServer();
    await prisma.outlet.create({
      data: {
        name: outletName,
        ideology: 'Center',
        rssFeeds: [{ url: `${fixture.baseUrl}/feed.xml` }],
      },
    });
    const existingApproved = await prisma.topic.findUnique({
      where: { name: approvedTopicName },
      include: { questions: true },
    });
    if (existingApproved) {
      const questionIds = existingApproved.questions.map((row) => row.id);
      await prisma.verdict.deleteMany({ where: { questionId: { in: questionIds } } });
      await prisma.articleStance.deleteMany({ where: { questionId: { in: questionIds } } });
      await prisma.articleAnalysisAttempt.deleteMany({ where: { questionId: { in: questionIds } } });
      await prisma.question.deleteMany({ where: { topicId: existingApproved.id } });
      await prisma.topicArticle.deleteMany({ where: { topicId: existingApproved.id } });
      await prisma.topic.delete({ where: { id: existingApproved.id } });
    }
    approvedTopic = await prisma.topic.create({
      data: {
        name: approvedTopicName,
        description: 'Fixture climate policy reporting',
        moderationStatus: 'approved',
      },
    });
    pendingTopic = await prisma.topic.create({
      data: {
        name: pendingTopicName,
        moderationStatus: 'pending',
      },
    });
    question = await prisma.question.create({
      data: {
        topicId: approvedTopic.id,
        questionText: 'Does fixture climate policy work?',
        isActive: true,
      },
    });
  });

  after(async () => {
    const outlet = await prisma.outlet.findUnique({ where: { name: outletName } });
    if (outlet) {
      const articles = await prisma.article.findMany({ where: { outletId: outlet.id } });
      const articleIds = articles.map((article) => article.id);
      await prisma.articleStance.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.articleAnalysisAttempt.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.topicArticle.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.article.deleteMany({ where: { outletId: outlet.id } });
      await prisma.crawlRequest.deleteMany({ where: { outletId: outlet.id } });
      await prisma.outlet.delete({ where: { id: outlet.id } });
    }
    if (question) {
      await prisma.verdict.deleteMany({ where: { questionId: question.id } });
      await prisma.question.delete({ where: { id: question.id } });
    }
    if (approvedTopic) {
      await prisma.topic.delete({ where: { id: approvedTopic.id } });
    }
    if (pendingTopic) {
      await prisma.topic.delete({ where: { id: pendingTopic.id } });
    }
    await prisma.pipelineLeaseEvent.deleteMany();
    await prisma.pipelineLease.deleteMany();
    await prisma.pipelineStageRun.deleteMany();
    await prisma.pipelineRun.deleteMany();
    await prisma.$disconnect();
    await fixture.close();
  });

  it('stores an article, stance, and verdict while pending topics stay pending', async () => {
    const result = await runPipelineSlice({
      argv: [
        '--max-runtime-minutes=285',
        '--max-new-articles=2',
        '--max-analysis-articles=2',
        '--trigger=manual',
      ],
      env: {
        DATABASE_URL: process.env.DATABASE_URL,
        ACTA_LLM_MONTHLY_CEILING_USD: '30.000000',
        AUTO_APPROVE_TOPICS: 'false',
      },
      db: prisma,
      resource: 'p120-e2e-analysis',
      ownerToken: 'owner-p120-e2e',
      adapters: createProductionStageAdapters({
        db: prisma,
        env: {
          ACTA_LLM_MONTHLY_CEILING_USD: '30.000000',
          AUTO_APPROVE_TOPICS: 'false',
        },
        llmProvider: {
          classifyStance: async () => ({
            stance: 'YesItSeemsSo',
            confidence: 0.91,
            reasoning: 'fixture',
          }),
          batchClassifyStances: async ({ items }) => items.map(() => ({
            stance: 'YesItSeemsSo',
            confidence: 0.91,
            reasoning: 'fixture',
          })),
        },
      }),
    });

    const outlet = await prisma.outlet.findUniqueOrThrow({ where: { name: outletName } });
    const articles = await prisma.article.findMany({ where: { outletId: outlet.id } });
    const pending = await prisma.topic.findUniqueOrThrow({ where: { id: pendingTopic.id } });
    const approved = await prisma.topic.findUniqueOrThrow({ where: { id: approvedTopic.id } });
    const stances = await prisma.articleStance.count({
      where: { questionId: question.id },
    });
    const verdict = await prisma.verdict.findFirst({
      where: { questionId: question.id },
    });

    assert.equal(result.exitCode, 0);
    assert.equal(result.summary.status, 'completed');
    assert.ok(articles.length >= 1);
    assert.ok(articles[0].textContent.length > 0);
    assert.equal(pending.moderationStatus, 'pending');
    assert.equal(approved.moderationStatus, 'approved');
    assert.ok(stances >= 1);
    assert.ok(verdict);
  });
});
