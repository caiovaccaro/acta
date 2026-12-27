import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { prisma } from '../../../modules/db/src/index.ts';
import { transitionPipelineRun } from '../../../modules/db/src/repositories/pipelineRunRepository.ts';
import { runPipelineSlice } from '../../../modules/db/src/pipeline/runSlice.ts';
import { createProductionStageAdapters } from '../productionAdapters.ts';
import { startFixtureServer } from './fixtureServer.mjs';

const describeDatabase = process.env.RUN_P1_25_DB_TESTS === '1' ? describe : describe.skip;

describeDatabase('fresh RSS and Tavily extraction integration', () => {
  const outletName = `P1-25 Fixture Outlet ${Date.now()}`;
  let fixture;
  let outletId;
  const resource = `p125-${randomUUID()}`;
  let runId;
  let topicId;
  let questionId;

  before(async () => {
    // The production slice may resume any unfinished run and refresh every outlet.
    for (const model of [prisma.pipelineRun, prisma.outlet, prisma.trendSignal, prisma.topic]) {
      assert.equal(await model.count(), 0, 'Use an empty, isolated test database');
    }
    fixture = await startFixtureServer();
    const outlet = await prisma.outlet.create({
      data: {
        name: outletName,
        ideology: 'Center',
        rssFeeds: [{ url: `${fixture.baseUrl}/feed.xml` }],
      },
    });
    outletId = outlet.id;
    const topic = await prisma.topic.create({
      data: {
        name: 'Fixture climate policy',
        questions: { create: { questionText: 'Does fixture climate policy work?', isActive: true } },
      },
      include: { questions: true },
    });
    topicId = topic.id;
    questionId = topic.questions[0].id;
    await prisma.crawlRequest.createMany({
      data: ['pending', 'failed'].map((status, index) => ({
        outletId, status, attempts: index,
        url: `${fixture.baseUrl}/article-${index}`,
        createdAt: new Date('2024-01-01T00:00:00Z'),
      })),
    });
  });

  after(async () => {
    try {
      if (runId) {
        await prisma.trendSignal.deleteMany({ where: { pipelineRunId: runId } });
        await prisma.pipelineNotification.deleteMany({ where: { pipelineRunId: runId } });
        await prisma.pipelineLeaseEvent.deleteMany({ where: { resource } });
        await prisma.pipelineLease.deleteMany({ where: { resource } });
        await prisma.pipelineRun.delete({ where: { id: runId } });
      }
      // Fixture-owned children (including stages, questions and stances) cascade.
      if (outletId) await prisma.outlet.delete({ where: { id: outletId } });
      if (topicId) await prisma.topic.delete({ where: { id: topicId } });
    } finally {
      await fixture?.close();
      await prisma.$disconnect();
    }
  });

  it('scores only fresh RSS and Tavily claims despite resurfaced and concurrent work', async () => {
    const rejected = await prisma.question.create({
      data: { topicId, questionText: 'Does fixture climate policy reduce emissions?', isActive: true },
    });
    const stance = { stance: 'YesItSeemsSo', confidence: 0.9, reasoning: 'fixture' };
    let paidPairs = 0;
    const adapters = createProductionStageAdapters({
      db: prisma,
      env: { ACTA_LLM_MONTHLY_CEILING_USD: '30.000000' },
      llmProvider: {
        classifyStance: async () => stance,
        batchClassifyStances: async ({ items }) => {
          paidPairs += items.length;
          return items.map(({ question }) => question.text === rejected.questionText
            ? { stance: 'Unclear', confidence: 0.1, reasoning: 'unrelated' }
            : stance);
        },
      },
    });
    adapters.tavily_trends.run = async (context) => {
      runId = context.runId;
      await prisma.trendSignal.createMany({
        data: ['0', '1', 'tavily'].map((suffix) => ({
          pipelineRunId: runId, query: 'fixture', title: 'Fixture climate policy',
          domain: new URL(fixture.baseUrl).hostname,
          url: `${fixture.baseUrl}/article-${suffix}`,
        })),
      });
      return { kind: 'completed' };
    };
    // A partially failed refresh and a stale checkpoint must not authorize old work.
    const refresh = adapters.rss_refresh.run;
    adapters.rss_refresh.run = async (context) => {
      const good = { url: fixture.baseUrl + '/feed.xml' };
      await prisma.outlet.update({
        where: { id: outletId }, data: { rssFeeds: [good, { url: fixture.baseUrl + '/blocked-feed' }] },
      });
      try {
        const outcome = await refresh(context);
        const old = await prisma.crawlRequest.findUniqueOrThrow({
          where: { url: fixture.baseUrl + '/article-0' },
        });
        const unrelated = await prisma.crawlRequest.create({
          data: { outletId, url: fixture.baseUrl + '/unrelated', status: 'pending' },
        });
        outcome.cursor = { currentCrawlIds: [...outcome.metrics.currentCrawlIds, old.id, unrelated.id] };
        return outcome;
      } finally {
        await prisma.outlet.update({ where: { id: outletId }, data: { rssFeeds: [good] } });
      }
    };
    // Newer than the claimed articles. One tests matching, the other classification.
    const extract = adapters.article_extraction.run;
    adapters.article_extraction.run = async (context) => {
      const outcome = await extract(context);
      for (const matched of [false, true]) {
        await prisma.article.create({
          data: {
            outletId, url: `${fixture.baseUrl}/other-${matched}`,
            title: 'Fixture climate policy', textContent: 'Does fixture climate policy work?',
            ...(matched && { topicArticles: { create: { topicId } } }),
          },
        });
      }
      return outcome;
    };
    const classify = adapters.stance_classification.run;
    adapters.stance_classification.run = async (context) => {
      // Interrupt after the first article's writes, before the stage can checkpoint.
      await assert.rejects(classify({
        ...context, heartbeat: async () => { throw new Error('fixture interruption'); },
      }), /fixture interruption/);
      assert.equal(paidPairs, 2);
      const paused = await transitionPipelineRun(context.runId, 'running', 'failed_recoverable', {}, prisma);
      const resumed = await transitionPipelineRun(context.runId, 'failed_recoverable', 'running', {}, prisma);
      assert.ok(paused.startedAt);
      assert.deepEqual(resumed.startedAt, paused.startedAt);
      return classify(context);
    };
    // Scheduling lives on GitHub. Local operational verification opts in
    // to a read-only check. CI uses the isolated fixture without live credentials.
    const assertDisabled = () => {
      if (process.env.VERIFY_ACTA_WORKFLOW_STATE !== '1') return;
      const state = execFileSync('gh', ['api', 'repos/caiovaccaro/acta/actions/workflows/447167065',
        '--jq', '.state'], { encoding: 'utf8' });
      assert.equal(state.trim(), 'disabled_manually');
    };
    assertDisabled();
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
      },
      db: prisma,
      resource,
      adapters,
    });

    assertDisabled();
    assert.equal(result.exitCode, 0);
    assert.equal(result.summary.trigger, 'manual');
    const moderation = result.summary.stages.find(({ stage }) => stage === 'finalize').metrics.moderation;
    assert.equal(moderation.mode, 'shadow');
    assert.equal(moderation.mutated, false);
    assert.ok(runId);
    const metrics = (name) => result.summary.stages.find(({ stage }) => stage === name).metrics;
    const crawls = await prisma.crawlRequest.findMany({ where: { outletId }, orderBy: { url: 'asc' } });
    assert.deepEqual(crawls.map(({ url }) => new URL(url).pathname),
      ['/article-0', '/article-1', '/article-2', '/article-tavily', '/unrelated']);
    assert.equal(crawls[4].status, 'pending');
    assert.equal(crawls[4].attempts, 0);
    const [pending, failed, rss, tavily] = crawls;
    assert.equal(pending.status, 'pending');
    assert.equal(pending.attempts, 0);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.attempts, 1);
    assert.equal(metrics('rss_refresh').feedsProcessed, 1);
    assert.equal(metrics('rss_refresh').feedsFailed, 1);
    assert.equal(metrics('article_extraction').current, 2);
    assert.deepEqual(metrics('rss_refresh').currentCrawlIds, [rss.id]);
    assert.deepEqual(metrics('tavily_priority').currentCrawlIds, [tavily.id]);
    assert.deepEqual(metrics('article_extraction').claimedIds.toSorted(), [rss.id, tavily.id].sort());
    assert.equal(metrics('article_extraction').claimsInProgress, 0);
    assert.equal(metrics('stance_classification').noQuestionMatch, 0);
    assert.equal(metrics('topic_matching').matched, 2);
    const classification = metrics('stance_classification');
    assert.equal(paidPairs, 4);
    assert.equal(classification.recoveredAttempts, 2);
    assert.equal(classification.classificationAttempts, 4);
    assert.equal(classification.unlinkedAttempts, 2);
    assert.equal(classification.stored, 2);
    assert.deepEqual(classification.affectedQuestionIds, [questionId]);
    assert.equal(metrics('verdict_recalculation').recalculated, 1);
    assert.equal(await prisma.articleAnalysisAttempt.count({ where: { questionId: rejected.id } }), 2);
    assert.equal(await prisma.articleStance.count({ where: { questionId: rejected.id } }), 0);
    assert.equal(await prisma.verdict.count({ where: { questionId: rejected.id } }), 0);
    const scored = await prisma.articleStance.findMany({
      where: { questionId }, include: { article: true },
    });
    assert.deepEqual(scored.map(({ article }) => article.crawlRequestId).sort(), [rss.id, tavily.id].sort());
    const unrelated = await prisma.article.findMany({
      where: { outletId, url: { startsWith: `${fixture.baseUrl}/other-` } },
      include: { topicArticles: true, articleAnalysisAttempts: true },
    });
    assert.equal(unrelated.length, 2);
    for (const article of unrelated) {
      assert.equal(article.topicArticles.length, Number(article.url.endsWith('true')));
      assert.equal(article.articleAnalysisAttempts.length, 0);
    }
  });

  it('does not allocate historical work when this run has no discoveries', async () => {
    const empty = await prisma.pipelineRun.create({ data: { trigger: 'manual', status: 'running' } });
    try {
      const adapters = createProductionStageAdapters({ db: prisma });
      const outcome = await adapters.article_extraction.run({
        runId: empty.id, limits: { maxNewArticles: 2 }, heartbeat: async () => {},
      });
      assert.equal(outcome.metrics.reason, 'empty_current_fetch');
      assert.deepEqual(outcome.metrics.claimedIds, []);
      assert.equal(outcome.backlogRemaining, false);
    } finally {
      await prisma.pipelineRun.delete({ where: { id: empty.id } });
    }
  });

  it('gives overlapping workers one claim and releases it on preflight failure', async () => {
    const { claimCrawlRequestsByIds } = await import('../../../modules/db/src/repositories/crawlRequestRepository.ts');
    const { extractClaimedCrawlRequests } = await import('../../../apps/crawler/src/jobs/pipelineCrawl.js');
    const { id } = await prisma.crawlRequest.create({
      data: { outletId, url: 'invalid:fixture', status: 'pending' },
    });
    const workers = await Promise.all([
      claimCrawlRequestsByIds([id], prisma), claimCrawlRequestsByIds([id], prisma),
    ]);
    assert.deepEqual(workers.flat(), [id]);
    await assert.rejects(extractClaimedCrawlRequests([id], new Set([id])), /Invalid or inactive/);
    const released = await prisma.crawlRequest.findUniqueOrThrow({ where: { id } });
    assert.equal(released.status, 'pending');
    assert.equal(released.attempts, 1);
  });

  it('isolates concurrent refreshes and competing Tavily inserts across outlets', async () => {
    const { refreshDatabaseOutletFeeds } = await import('../../../apps/crawler/src/jobs/pipelineCrawl.js');
    const { insertFreshCrawls } = await import('../../../apps/crawler/src/rss/currentRssUrls.js');
    const other = await startFixtureServer();
    let second;
    try {
      second = await prisma.outlet.create({
        data: { name: randomUUID(), ideology: 'Center', rssFeeds: [{ url: other.baseUrl + '/feed.xml' }] },
      });
      const [a, b, tavily] = await Promise.all([
        refreshDatabaseOutletFeeds(),
        refreshDatabaseOutletFeeds(),
        insertFreshCrawls(prisma, ['0', 'signal'].map((suffix) => ({
          url: other.baseUrl + '/article-' + suffix, outletId: second.id,
        })), (url) => url),
      ]);
      for (const refresh of [a, b]) {
        assert.equal(refresh.feedsProcessed, 2);
        assert.equal(refresh.feedsFailed, 0);
      }
      const rows = await prisma.crawlRequest.findMany({ where: { outletId: second.id } });
      assert.equal(rows.length, 4);
      const ids = [...a.currentCrawlIds, ...b.currentCrawlIds, ...tavily];
      assert.deepEqual(ids.sort(), rows.map(({ id }) => id).sort());
      for (const row of rows) {
        assert.equal(new URL(row.url).origin, other.baseUrl);
        if (row.url.endsWith('/article-signal')) assert.ok(tavily.includes(row.id));
        if (row.url.endsWith('/article-1') || row.url.endsWith('/article-2')) {
          assert.ok(!tavily.includes(row.id));
        }
      }
    } finally {
      if (second) await prisma.outlet.delete({ where: { id: second.id } });
      await other.close();
    }
  });

  it('rejects HTTP and soft 404 pages without storing articles or leaving open claims', async () => {
    const { extractClaimedCrawlRequests, summarizeExtractionClaims } = await import('../../../apps/crawler/src/jobs/pipelineCrawl.js');
    assert.throws(() => summarizeExtractionClaims([{ status: 'in_progress', _count: 1 }], 1), /reconcile/);
    assert.throws(() => summarizeExtractionClaims([], 1), /reconcile/);
    const claims = await prisma.crawlRequest.createManyAndReturn({
      data: ['missing', 'soft-missing', 'generic-missing'].map((path) => ({
        outletId, url: fixture.baseUrl + '/' + path, status: 'in_progress', attempts: 3,
      })),
    });
    const ids = claims.map(({ id }) => id);
    await assert.rejects(extractClaimedCrawlRequests(ids, new Set()), /outside current fetch/);
    const result = await extractClaimedCrawlRequests(ids, new Set(ids));
    assert.equal(result.extracted, 0);
    assert.equal(result.failed, 3);
    const generic = await prisma.crawlRequest.findUniqueOrThrow({ where: { url: fixture.baseUrl + '/generic-missing' } });
    assert.match(generic.errorMessage, /missing-page template/);
    assert.equal(await prisma.article.count({ where: { crawlRequestId: { in: ids } } }), 0);
    const soft = await prisma.crawlRequest.findUniqueOrThrow({ where: { url: fixture.baseUrl + '/soft-missing' } });
    assert.match(soft.errorMessage, /missing-page template/);
  });
});
