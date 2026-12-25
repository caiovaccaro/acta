import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { prisma } from '../../../modules/db/src/index.ts';
import { runPipelineSlice } from '../../../modules/db/src/pipeline/runSlice.ts';
import { createProductionStageAdapters } from '../productionAdapters.ts';
import { startFixtureServer } from './fixtureServer.mjs';

const describeDatabase = process.env.RUN_P1_20_DB_TESTS === '1' ? describe : describe.skip;

describeDatabase('production slice crawl integration', () => {
  const outletName = `P1-20 Fixture Outlet ${Date.now()}`;
  let fixture;

  before(async () => {
    const leftovers = await prisma.outlet.findMany({
      where: { name: { startsWith: 'Debug Outlet' } },
    });
    for (const leftover of leftovers) {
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
  });

  after(async () => {
    const outlet = await prisma.outlet.findUnique({ where: { name: outletName } });
    if (outlet) {
      await prisma.article.deleteMany({ where: { outletId: outlet.id } });
      await prisma.crawlRequest.deleteMany({ where: { outletId: outlet.id } });
      await prisma.outlet.delete({ where: { id: outlet.id } });
    }
    await prisma.pipelineLeaseEvent.deleteMany();
    await prisma.pipelineLease.deleteMany();
    await prisma.pipelineStageRun.deleteMany();
    await prisma.pipelineRun.deleteMany();
    await prisma.$disconnect();
    await fixture.close();
  });

  it('stores crawl requests and extracted articles without leaving claims in progress', async () => {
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
      resource: 'p120-integration-crawl',
      ownerToken: 'owner-p120-integration',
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

    const outlet = await prisma.outlet.findUniqueOrThrow({ where: { name: outletName } });
    const articles = await prisma.article.count({ where: { outletId: outlet.id } });
    const pending = await prisma.crawlRequest.count({
      where: { outletId: outlet.id, status: 'pending' },
    });
    const inProgress = await prisma.crawlRequest.count({
      where: { outletId: outlet.id, status: 'in_progress' },
    });
    const extraction = result.summary.stages.find((stage) => stage.stage === 'article_extraction');
    const metrics = extraction?.metrics ?? {};

    assert.equal(result.exitCode, 0);
    assert.ok(articles >= 1);
    assert.equal(inProgress, 0);
    assert.ok(pending >= 1);
    assert.equal(metrics.extracted, articles);
    assert.ok(metrics.claimed >= articles);
  });
});
