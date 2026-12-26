import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { prisma } from '../../../modules/db/src/index.ts';
import { runPipelineSlice } from '../../../modules/db/src/pipeline/runSlice.ts';
import { createProductionStageAdapters } from '../productionAdapters.ts';
import { startFixtureServer } from './fixtureServer.mjs';

const describeDatabase = process.env.RUN_P1_25_DB_TESTS === '1' ? describe : describe.skip;

describeDatabase('fresh RSS and Tavily extraction integration', () => {
  const outletName = `P1-25 Fixture Outlet ${Date.now()}`;
  let fixture;
  let outletId;
  let historicalId;

  before(async () => {
    fixture = await startFixtureServer();
    const outlet = await prisma.outlet.create({
      data: {
        name: outletName,
        ideology: 'Center',
        rssFeeds: [{ url: `${fixture.baseUrl}/feed.xml` }],
      },
    });
    outletId = outlet.id;
    const historical = await prisma.crawlRequest.create({
      data: {
        url: `${fixture.baseUrl}/article-old`,
        outletId,
        status: 'pending',
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
      },
    });
    historicalId = historical.id;
    await prisma.article.create({
      data: {
        url: `${fixture.baseUrl}/historical-article`,
        outletId,
        title: 'Historical queued article',
        textContent: 'This historical article should not be matched or classified by the current slice.',
        extractedAt: new Date('2024-01-02T00:00:00.000Z'),
      },
    });
  });

  after(async () => {
    if (outletId) {
      const articles = await prisma.article.findMany({ where: { outletId } });
      const articleIds = articles.map((article) => article.id);
      await prisma.articleStance.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.articleAnalysisAttempt.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.topicArticle.deleteMany({ where: { articleId: { in: articleIds } } });
      await prisma.article.deleteMany({ where: { outletId } });
      await prisma.crawlRequest.deleteMany({ where: { outletId } });
      await prisma.outlet.delete({ where: { id: outletId } });
    }
    await prisma.pipelineLeaseEvent.deleteMany();
    await prisma.pipelineLease.deleteMany();
    await prisma.pipelineStageRun.deleteMany();
    await prisma.pipelineRun.deleteMany();
    await prisma.$disconnect();
    await fixture.close();
  });

  it('extracts current feed articles and leaves the historical queue pending', async () => {
    const result = await runPipelineSlice({
      argv: [
        '--max-runtime-minutes=285',
        '--max-new-articles=2',
        '--max-analysis-articles=1',
        '--trigger=manual',
      ],
      env: {
        DATABASE_URL: process.env.DATABASE_URL,
        ACTA_LLM_MONTHLY_CEILING_USD: '30.000000',
      },
      db: prisma,
      resource: 'p125-integration-fresh',
      ownerToken: 'owner-p125-integration',
      adapters: createProductionStageAdapters({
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
      }),
    });

    const historical = await prisma.crawlRequest.findUniqueOrThrow({
      where: { id: historicalId },
    });
    const historicalArticle = await prisma.article.findUniqueOrThrow({
      where: { url: `${fixture.baseUrl}/historical-article` },
      include: { topicArticles: true, articleAnalysisAttempts: true },
    });
    const currentArticles = await prisma.article.findMany({
      where: {
        outletId,
        url: { contains: '/article-' },
        NOT: { url: { contains: '/article-old' } },
      },
    });
    const extraction = result.summary.stages.find((stage) => stage.stage === 'article_extraction');
    const matching = result.summary.stages.find((stage) => stage.stage === 'topic_matching');
    const claimedIds = extraction?.metrics?.claimedIds ?? [];

    assert.equal(result.exitCode, 0);
    assert.equal(historical.status, 'pending');
    assert.ok(!claimedIds.includes(historicalId));
    assert.ok(currentArticles.length >= 1);
    assert.equal(historicalArticle.topicArticles.length, 0);
    assert.equal(historicalArticle.articleAnalysisAttempts.length, 0);
    assert.ok((matching?.metrics?.processed ?? 0) <= currentArticles.length);
  });
});
