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
  let runId;
  const resource = `p122-integration-crawl-${Date.now()}`;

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
    if (runId) {
      await prisma.pipelineLeaseEvent.deleteMany({ where: { resource } });
      await prisma.pipelineLease.deleteMany({ where: { resource } });
      await prisma.pipelineRun.delete({ where: { id: runId } });
    }
    await prisma.$disconnect();
    await fixture.close();
  });

  it('stores fetchable articles after the oldest claimed pages fail', async () => {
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
    const refresh = adapters.rss_refresh.run;
    adapters.rss_refresh.run = async (context) => {
      runId = context.runId;
      const outcome = await refresh(context);
      // Simulate two earlier attempts on this fetch's oldest requests.
      const run = await prisma.pipelineRun.findUniqueOrThrow({ where: { id: runId } });
      const seeded = await prisma.crawlRequest.updateMany({
        where: { outletId, id: { in: outcome.metrics.currentCrawlIds }, url: { contains: '/blocked-' } },
        data: { attempts: 2, createdAt: run.startedAt ?? run.createdAt },
      });
      assert.equal(seeded.count, 2);
      return outcome;
    };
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
      resource,
      ownerToken: 'owner-p122-integration',
      adapters,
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
    assert.equal(historical.attempts, 0);
    assert.ok(metrics.extracted >= 1);
    assert.ok(metrics.claimed >= metrics.extracted);
  });
});
