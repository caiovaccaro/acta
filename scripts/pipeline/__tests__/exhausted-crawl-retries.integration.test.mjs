import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { prisma } from '../../../modules/db/src/index.ts';
import { runPipelineSlice } from '../../../modules/db/src/pipeline/runSlice.ts';
import { createProductionStageAdapters } from '../productionAdapters.ts';
import { startFixtureServer } from './fixtureServer.mjs';

const describeDatabase = process.env.RUN_P1_22_DB_TESTS === '1' ? describe : describe.skip;

describeDatabase('exhausted crawl retry integration', () => {
  const outletName = `P1-22 Fixture Outlet ${Date.now()}`;
  let fixture;
  let outletId;

  before(async () => {
    fixture = await startFixtureServer();
    const outlet = await prisma.outlet.create({
      data: {
        name: outletName,
        ideology: 'Center',
        rssFeeds: [{ url: `${fixture.baseUrl}/feed-retry.xml` }],
      },
    });
    outletId = outlet.id;
    await prisma.crawlRequest.createMany({
      data: [
        ...[0, 1].map((index) => ({
          url: `${fixture.baseUrl}/blocked-${index}`,
          outletId,
          status: 'pending',
          attempts: 2,
          createdAt: new Date(`2025-12-1${index + 1}T00:00:00.000Z`),
        })),
        {
          url: `${fixture.baseUrl}/article-old`,
          outletId,
          status: 'pending',
          attempts: 0,
          createdAt: new Date('2025-01-01T00:00:00.000Z'),
        },
      ],
    });
  });

  after(async () => {
    if (outletId) {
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

  it('stores fetchable articles after the oldest claimed pages fail', async () => {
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
      resource: 'p122-integration-crawl',
      ownerToken: 'owner-p122-integration',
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

    const articles = await prisma.article.count({ where: { outletId } });
    const blocked = await prisma.crawlRequest.findMany({
      where: { outletId, url: { contains: '/blocked-' } },
    });
    const historical = await prisma.crawlRequest.findFirst({
      where: { outletId, url: { contains: '/article-old' } },
    });
    const inProgress = await prisma.crawlRequest.count({
      where: { outletId, status: 'in_progress' },
    });
    const extraction = result.summary.stages.find((stage) => stage.stage === 'article_extraction');
    const metrics = extraction?.metrics ?? {};

    assert.equal(result.exitCode, 0);
    assert.ok(articles >= 1);
    assert.equal(inProgress, 0);
    assert.equal(blocked.length, 2);
    assert.ok(blocked.every((request) => request.status === 'failed'));
    assert.ok(blocked.every((request) => request.attempts >= 3));
    assert.equal(historical?.status, 'pending');
    assert.ok(metrics.extracted >= 1);
    assert.ok(metrics.claimed >= metrics.extracted);
  });
});
