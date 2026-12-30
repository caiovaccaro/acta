import { weekKey } from '../../modules/core/src/operations/editorialWeek';
import { excludedCategory } from '../../modules/core/src/analysis/editorialExclusions';
import { installEditorialStages, pendingBatches } from './editorialCycle';
import type { PrismaClient } from '@prisma/client';
import type { LLMProvider } from '../../modules/core/src/llm/provider';
import { OpenAIProvider } from '../../modules/core/src/llm/providers/openaiProvider';
import { createLLMConfigFromEnv } from '../../modules/core/src/llm/config';
import {
  classifyArticleStances,
  calculateAndStoreVerdicts,
  matchArticleToQuestions,
  processArticlesForTopics,
} from '../../modules/core/src/analysis';
import {
  createDefaultStageAdapters,
  type StageAdapterMap,
  type StageOutcome,
} from '../../modules/db/src/pipeline/sliceAdapters';
import { createTavilyTrendsAdapter } from '../../modules/db/src/pipeline/tavilyTrends';
import { createTavilyPriorityAdapter } from '../../modules/db/src/pipeline/tavilyPriority';
import { createShadowModerationAdapter } from '../../modules/db/src/pipeline/moderationPolicy';
import {
  allocateKind,
  claimAllocatedCrawls,
  crawlWorkItems,
  loadPriorityCatalog,
  matchCatalog,
  poolMetrics,
} from '../../modules/db/src/pipeline/priorityClaim';
import { createLlmBudgetGuard } from '../../modules/db/src/repositories/llmBudgetRepository';
import { createLlmUsageSink } from '../../modules/db/src/repositories/llmUsageRepository';
import {
  MAX_RETRY_ATTEMPTS,
} from '../../modules/db/src/repositories/crawlRequestRepository';
import { normalizeUrl } from '../../modules/db/src/utils/urlNormalizer';
import { insertFreshCrawls, validCrawlUrl } from '../../apps/crawler/src/rss/currentRssUrls.js';
import { getCurrentMonthPeriod } from '../../modules/core/src/utils/monthPeriod';
import { resolveMonthlyCeilingUsd } from '../../modules/core/src/llm/budget';

const PRODUCTION_QUESTION_MATCH_MIN_CONFIDENCE = 0.2;
const PRODUCTION_MAX_QUESTIONS_PER_ARTICLE = 3;

export interface ProductionAdapterOptions {
  db: PrismaClient;
  env?: NodeJS.ProcessEnv;
  llmProvider?: LLMProvider;
}

async function crawlHelpers() {
  return import('../../apps/crawler/src/jobs/pipelineCrawl.js');
}

function asIdList(value: unknown, field: 'currentCrawlIds' | 'claimedIds' = 'currentCrawlIds'): string[] {
  if (!value || typeof value !== 'object') {
    return [];
  }
  const ids = (value as Record<string, unknown>)[field];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

async function loadCurrentRunCrawlIds(db: PrismaClient, runId: string, weekly = false): Promise<Set<string>> {
  const run = await db.pipelineRun.findUniqueOrThrow({
    where: { id: runId }, select: { startedAt: true, createdAt: true },
  });
  const started = run.startedAt ?? run.createdAt;
  const cutoff = weekly ? new Date(weekKey(started).slice('weekly/'.length)) : started;
  const stages = await db.pipelineStageRun.findMany({
    where: {
      ...(weekly ? { pipelineRun: { createdAt: { gte: cutoff, lte: started } } } : { pipelineRunId: runId }),
      stage: { in: ['rss_refresh', 'tavily_priority'] },
      status: 'completed',
    },
  });
  const ids = new Set<string>();
  for (const stage of stages) {
    // Only final inserts recorded by both outputs of the same discovery stage
    // can authorize extraction. Never combine conflicting checkpoints by union.
    const inserted = new Set(asIdList(stage.metrics));
    for (const id of asIdList(stage.cursor)) {
      if (inserted.has(id)) ids.add(id);
    }
  }
  // A checkpoint cannot authorize a row outside the active run or weekly batch.
  const current = await db.crawlRequest.findMany({
    where: { id: { in: [...ids] }, createdAt: { gte: cutoff } },
    select: { id: true, url: true },
  });
  return new Set(current.filter(({ url }) => validCrawlUrl(url)).map(({ id }) => id));
}

async function currentRunArticles(db: PrismaClient, runId: string) {
  const run = await db.pipelineRun.findUnique({
    where: { id: runId },
    select: { startedAt: true, createdAt: true },
  });
  const cutoff = run?.startedAt ?? run?.createdAt;
  if (!cutoff) return null;
  const stages = await db.pipelineStageRun.findMany({
    where: { pipelineRunId: runId, stage: 'article_extraction' },
    select: { metrics: true },
  });
  const claimedIds = stages.flatMap(({ metrics }) => asIdList(metrics, 'claimedIds'));
  return claimedIds.length > 0
    ? { crawlRequestId: { in: claimedIds }, extractedAt: { gte: cutoff } }
    : null;
}

function outletDomainMap(
  outlets: Array<{ id: string; rssFeeds: unknown }>,
): Map<string, string> {
  const domains = new Map<string, string>();
  for (const outlet of outlets) {
    const feeds = Array.isArray(outlet.rssFeeds) ? outlet.rssFeeds : [];
    for (const feed of feeds) {
      const url = typeof feed === 'string'
        ? feed
        : feed && typeof feed === 'object'
          ? String((feed as { url?: unknown; link?: unknown }).url
            ?? (feed as { link?: unknown }).link
            ?? '')
          : '';
      if (!url) {
        continue;
      }
      try {
        domains.set(new URL(url).hostname.replace(/^www\./, '').toLowerCase(), outlet.id);
      } catch {
        // Ignore outlet feeds that are not valid URLs.
      }
    }
  }
  return domains;
}

async function enqueueCurrentTavilyCrawls(db: PrismaClient, runId: string): Promise<string[]> {
  const [signals, outlets] = await Promise.all([
    db.trendSignal.findMany({
      where: { pipelineRunId: runId, matchedArticleId: null, matchedCrawlRequestId: null },
    }),
    db.outlet.findMany({ select: { id: true, rssFeeds: true } }),
  ]);
  const outletByDomain = outletDomainMap(outlets);
  const candidates = signals.flatMap((signal) => {
    const outletId = outletByDomain.get(signal.domain.replace(/^www\./, '').toLowerCase());
    return outletId ? [{ url: signal.url, outletId }] : [];
  });
  return insertFreshCrawls(db, candidates, normalizeUrl);
}

function createProductionLlmProvider(
  options: ProductionAdapterOptions,
  runId: string,
  stage: string,
): LLMProvider {
  if (options.llmProvider) {
    return options.llmProvider;
  }
  const env = options.env ?? process.env;
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY environment variable is required');
  }
  const llmConfig = createLLMConfigFromEnv('classification');
  const guard = createLlmBudgetGuard({
    db: options.db,
    pipelineRunId: runId,
    ceilingUsd: resolveMonthlyCeilingUsd(env.ACTA_LLM_MONTHLY_CEILING_USD),
    reservationMs: 60_000,
  });
  const provider = new OpenAIProvider({
    apiKey,
    model: llmConfig.openai?.model,
    maxRetries: llmConfig.openai?.maxRetries,
    timeout: llmConfig.openai?.timeout,
    onUsage: createLlmUsageSink(options.db),
    onReserve: (operation) => guard.reserve(operation),
    onSettle: (payload) => guard.settle(payload),
  });
  provider.setUsageContext({ pipelineRunId: runId, stage });
  return provider;
}

export function createProductionStageAdapters(
  options: ProductionAdapterOptions,
): StageAdapterMap {
  const env = options.env ?? process.env;
  const adapters = createDefaultStageAdapters();

  adapters.tavily_trends = createTavilyTrendsAdapter({
    db: options.db,
    client: { apiKey: env.TAVILY_API_KEY },
  });
  const tavilyPriority = createTavilyPriorityAdapter({ db: options.db });
  adapters.tavily_priority = {
    stage: 'tavily_priority',
    async run(context): Promise<StageOutcome> {
      const outcome = await tavilyPriority.run(context);
      const currentCrawlIds = await enqueueCurrentTavilyCrawls(options.db, context.runId);
      const metrics = outcome.metrics && typeof outcome.metrics === 'object'
        ? outcome.metrics as Record<string, unknown>
        : {};
      return {
        ...outcome,
        cursor: {
          ...(outcome.cursor && typeof outcome.cursor === 'object' ? outcome.cursor as Record<string, unknown> : {}),
          currentCrawlIds,
        },
        metrics: {
          ...metrics,
          queued: currentCrawlIds.length,
          currentCrawlIds,
        },
      };
    },
  };
  const weekly = env.ACTA_WEEKLY_EDITORIAL === '1';
  adapters.finalize = createShadowModerationAdapter({
    db: options.db, env: weekly ? { ...env, AUTO_APPROVE_TOPICS: 'false' } : env,
  });
  if (weekly) installEditorialStages(adapters, options.db,
    (context) => createProductionLlmProvider(options, context.runId, context.stage),
    (runId) => currentRunArticles(options.db, runId));

  adapters.rss_refresh = {
    stage: 'rss_refresh',
    async run(context): Promise<StageOutcome> {
      const helpers = await crawlHelpers();
      const result = await helpers.refreshDatabaseOutletFeeds();
      await context.heartbeat();
      const currentCrawlIds = result.currentCrawlIds ?? [];
      return {
        kind: 'completed',
        cursor: { currentCrawlIds },
        metrics: {
          processed: result.discovered,
          discovered: result.discovered,
          feedsProcessed: result.feedsProcessed,
          feedsFailed: result.feedsFailed,
          failedFeedLabels: result.failedFeedLabels,
          outlets: result.outlets,
          current: currentCrawlIds.length,
          currentCrawlIds,
        },
        backlogRemaining: false,
      };
    },
  };

  adapters.article_extraction = {
    stage: 'article_extraction',
    async run(context): Promise<StageOutcome> {
      const helpers = await crawlHelpers();
      const cap = context.limits.maxNewArticles;
      const claimBudget = Math.max(cap * MAX_RETRY_ATTEMPTS, cap);
      const attemptedIds = new Set<string>();
      const claimedIds: string[] = [];
      const allocatedItems: Awaited<ReturnType<typeof allocateKind>> = [];
      let stored = 0;
      let failed = 0;

      const currentIds = await loadCurrentRunCrawlIds(options.db, context.runId, weekly);

      if (!currentIds.size) {
        return {
          kind: 'completed', backlogRemaining: false,
          metrics: {
            ...poolMetrics([], []), reason: 'empty_current_fetch', claimed: 0,
            claimsInProgress: 0, extracted: 0, stored: 0, failed: 0, current: 0, backlogRemaining: false,
          },
        };
      }
      await helpers.recoverStuckCrawlRequests();
      while (stored < cap && claimedIds.length < claimBudget) {
        const catalog = await loadPriorityCatalog(options.db, [...currentIds]);
        catalog.crawls = catalog.crawls.filter(
          (crawl) => currentIds.has(crawl.id)
            && crawl.attempts < MAX_RETRY_ATTEMPTS
            && !attemptedIds.has(crawl.id),
        );
        const remaining = Math.min(cap - stored, claimBudget - claimedIds.length);
        const allocated = allocateKind(
          crawlWorkItems(catalog, matchCatalog(catalog)),
          remaining,
          new Date(),
        );
        if (allocated.some(({ id }) => !currentIds.has(id))) {
          throw new Error('Allocation outside current fetch');
        }
        const batchIds = await claimAllocatedCrawls(allocated, options.db);
        if (batchIds.length === 0) {
          break;
        }
        for (const id of batchIds) {
          attemptedIds.add(id);
        }
        claimedIds.push(...batchIds);
        allocatedItems.push(...allocated);
        const extraction = await helpers.extractClaimedCrawlRequests(batchIds, currentIds);
        if (!extraction) throw new Error('Missing extraction summary');
        stored += extraction.extracted;
        failed += extraction.failed;
        await context.heartbeat();
      }

      const metrics = poolMetrics(allocatedItems, claimedIds);
      const claimsInProgress = await options.db.crawlRequest.count({
        where: { status: 'in_progress', id: { in: claimedIds } },
      });
      if (claimsInProgress > 0) throw new Error('Extraction left unfinished claims');
      const pending = currentIds.size === 0
        ? 0
        : await options.db.crawlRequest.count({
          where: { status: 'pending', id: { in: [...currentIds] } },
        });
      return {
        kind: 'completed',
        metrics: {
          ...metrics,
          claimed: claimedIds.length,
          claimsInProgress,
          extracted: stored,
          stored,
          failed,
          processed: stored,
          current: currentIds.size,
          backlogRemaining: pending > 0,
        },
        backlogRemaining: pending > 0,
      };
    },
  };

  adapters.topic_matching = {
    stage: 'topic_matching',
    async run(context): Promise<StageOutcome> {
      const scope = await currentRunArticles(options.db, context.runId);
      const articles = scope
        ? await options.db.article.findMany({
          where: {
            topicArticles: { none: {} },
            ...scope,
          },
          orderBy: { extractedAt: 'desc' },
          take: Math.max(context.limits.maxNewArticles, 1),
        })
        : [];
      const topics = await options.db.topic.findMany({
        where: { moderationStatus: 'approved' },
      });
      const result = await processArticlesForTopics(weekly ? articles.filter((article) => !excludedCategory(article.title)) : articles, topics);
      await context.heartbeat();
      return {
        kind: 'completed',
        metrics: {
          processed: result.matchedArticles,
          matched: result.matchedArticles,
          assignments: result.totalAssignments,
        },
      };
    },
  };

  const editorialApprovalIntroducedAt = new Date('2026-12-28T13:00:00Z');
  const isEditoriallyEligible = (question: {
    isActive: boolean; validationStatus: string; validationResults: unknown; source: string; createdAt: Date;
  }) => {
    if (!question.isActive) return false;
    const review = question.validationResults;
    const tracked = review !== null && typeof review === 'object' && 'editorialApproved' in review;
    if (tracked) return question.validationStatus === 'validated'
      && typeof review.editorialApproved === 'boolean' && review.editorialApproved === true;
    // Manual seeds are curated by admins. Only pre-migration automated questions
    // retain their previous active status when no editorial marker exists.
    return question.source !== 'auto_discovered' || question.createdAt < editorialApprovalIntroducedAt;
  };

  adapters.stance_classification = {
    stage: 'stance_classification',
    async run(context): Promise<StageOutcome> {
      const scope = await currentRunArticles(options.db, context.runId);
      const reportingMonth = getCurrentMonthPeriod(scope?.extractedAt.gte);
      const approved = weekly ? await pendingBatches(options.db) : [];
      const cap = context.limits.maxAnalysisArticles;
      // Reserve the first slots for evidence retained across the moderation delay.
      // A full feed must not starve an approval. Reuse saved attempts on restart.
      const retained = weekly ? await options.db.article.findMany({
        where: { topicArticles: { some: { topic: {
          moderationStatus: 'approved',
          questions: { some: { isActive: true, validationStatus: 'validated' } },
        }, AND: [
          { OR: [{ editorialRunId: null }, { editorialRunId: context.runId }] },
          { OR: [{ topicId: { in: approved.map(({ id }) => id) } },
            ...(env.ACTA_EDITORIAL_FOLLOWUP === '1' ? [] : [{ article: { extractedAt: { gte: new Date(Date.now() - 7 * 86400_000) } } }])] },
        ] } } },
        orderBy: [{ extractedAt: 'asc' }, { id: 'asc' }], take: cap + 1,
      }) : [];
      const fresh = scope && retained.length <= cap ? await options.db.article.findMany({
        where: {
          ...scope, id: { notIn: retained.map(({ id }) => id) },
          topicArticles: { some: { topic: {
            moderationStatus: 'approved', questions: { some: { isActive: true } },
          } } },
        },
        orderBy: [{ extractedAt: 'desc' }, { id: 'asc' }], take: cap + 1 - retained.length,
      }) : [];
      const eligibleArticles = [...retained, ...fresh];
      const backlogRemaining = eligibleArticles.length > cap;
      const selected = eligibleArticles.slice(0, cap);
      const selectedIds = selected.map(({ id }) => id);
      const allocated = selected.map(({ id, createdAt, publishedDate }) => ({
        id, createdAt, publishedAt: publishedDate, topicTrend: false, exactMatch: false,
        kind: 'article' as const, pool: 'priority' as const, score: 0,
      }));
      let provider = options.llmProvider;
      let recoveredAttempts = 0;
      let stored = 0;
      let skipped = 0;
      let noQuestionMatch = 0;
      const blockedEditorialQuestions = new Set<string>();
      let classificationAttempts = 0;
      const affectedQuestionIds = new Set<string>();

      for (const articleId of selectedIds) {
        const article = await options.db.article.findUnique({
          where: { id: articleId },
          include: {
            topicArticles: { include: { topic: true } },
            articleAnalysisAttempts: { where: { month: reportingMonth }, select: { questionId: true, month: true } },
          },
        });
        if (!article) {
          skipped += 1;
          continue;
        }
        const topicIds = article.topicArticles
          .filter((link) => link.topic.moderationStatus === 'approved')
          .map((link) => link.topicId);
        const questions = await options.db.question.findMany({
          where: { topicId: { in: topicIds }, isActive: true },
          orderBy: { id: 'asc' },
          include: { topic: true },
        });
        const eligibleQuestions = weekly ? questions.filter(isEditoriallyEligible) : questions;
        const matches = await matchArticleToQuestions(article, eligibleQuestions, {
          minConfidence: PRODUCTION_QUESTION_MATCH_MIN_CONFIDENCE,
        });
        const batchTopics = new Set(approved.map(({ id }) => id));
        matches.sort((a, b) => Number(batchTopics.has(b.question.topicId)) - Number(batchTopics.has(a.question.topicId)));
        const cappedQuestions = matches
          .slice(0, PRODUCTION_MAX_QUESTIONS_PER_ARTICLE)
          .map((match) => match.question);
        // A worker may have saved attempts before losing its stage checkpoint.
        // Keep those articles inside the cap and never pay for a saved pair again.
        const excludedIds = new Set(questions.filter((question) => !isEditoriallyEligible(question)).map(({ id }) => id));
        for (const id of excludedIds) blockedEditorialQuestions.add(id);
        const prior = article.articleAnalysisAttempts.filter(({ questionId }) => !weekly || !excludedIds.has(questionId));
        recoveredAttempts += prior.length;
        const completed = new Set(prior.map(({ questionId }) => questionId));
        const pending = cappedQuestions
          .filter(({ id }) => !completed.has(id))
          .slice(0, Math.max(0, PRODUCTION_MAX_QUESTIONS_PER_ARTICLE - prior.length));
        if (cappedQuestions.length === 0 && prior.length === 0) noQuestionMatch += 1;
        const results = [...prior];
        if (pending.length > 0) {
          provider ??= createProductionLlmProvider(options, context.runId, context.stage);
          results.push(...await classifyArticleStances(
            article,
            pending,
            provider,
            { minConfidence: PRODUCTION_QUESTION_MATCH_MIN_CONFIDENCE },
            reportingMonth,
          ));
        }
        // A low-confidence Unclear response is an audit attempt only.
        // Count the persisted links for these exact article/question/month tuples.
        classificationAttempts += results.length;
        const linked = results.length === 0 ? [] : await options.db.articleStance.findMany({
          where: {
            articleId,
            OR: results.map(({ questionId, month }) => ({
              questionId, articleAnalysisAttempt: { month },
            })),
          },
          select: { questionId: true },
        });
        if (linked.length === 0) skipped += 1;
        stored += linked.length;
        for (const { questionId } of linked) affectedQuestionIds.add(questionId);
        await context.heartbeat();
      }

      const metrics = poolMetrics(allocated, selectedIds);
      return {
        kind: 'completed',
        cursor: {
          affectedQuestionIds: [...affectedQuestionIds], reportingMonth: reportingMonth.toISOString(),
          ...(weekly ? { selectedIds } : {}),
        },
        metrics: {
          ...metrics,
          attempted: selectedIds.length,
          noQuestionMatch,
          blockedEditorialQuestions: blockedEditorialQuestions.size,
          classificationAttempts,
          recoveredAttempts,
          unlinkedAttempts: classificationAttempts - stored,
          stored,
          skipped,
          processed: stored,
          mutated: stored > 0,
          affectedQuestionIds: [...affectedQuestionIds],
          backlogRemaining,
        },
        backlogRemaining,
      };
    },
  };

  adapters.verdict_recalculation = {
    stage: 'verdict_recalculation',
    async run(context): Promise<StageOutcome> {
      const classification = await options.db.pipelineStageRun.findFirst({
        where: {
          pipelineRunId: context.runId,
          stage: 'stance_classification',
        },
      });
      const cursor = classification?.cursor as { affectedQuestionIds?: string[]; reportingMonth?: string; selectedIds?: string[]; approvedIds?: string[] } | null;
      const metrics = classification?.metrics as { affectedQuestionIds?: string[] } | null;
      const candidates = cursor?.affectedQuestionIds
        ?? metrics?.affectedQuestionIds
        ?? [];
      const questionIds = weekly && candidates.length ? (await options.db.question.findMany({
        where: { id: { in: candidates }, isActive: true, topic: { moderationStatus: 'approved' } },
        select: { id: true, isActive: true, validationStatus: true, validationResults: true, source: true, createdAt: true },
      })).filter(isEditoriallyEligible).map(({ id }) => id) : candidates;
      const verdicts = questionIds.length > 0
        ? await calculateAndStoreVerdicts(questionIds, cursor?.reportingMonth ? new Date(cursor.reportingMonth) : undefined)
        : [];
      if (verdicts.length !== questionIds.length) {
        throw new Error('Incomplete verdict recalculation');
      }
      await context.heartbeat();
      return {
        kind: 'completed',
        metrics: {
          processed: verdicts.length,
          recalculated: verdicts.length,
        },
      };
    },
  };

  if (weekly) adapters.content_generation.run = async (context) => {
    const stage = await options.db.pipelineStageRun.findFirst({
      where: { pipelineRunId: context.runId, stage: 'stance_classification' },
    });
    const cursor = stage?.cursor as { affectedQuestionIds?: string[]; reportingMonth?: string; selectedIds?: string[] } | null;
    const activeBatchTopics = (await pendingBatches(options.db)).map(({ id }) => id);
    const batchQuestions = await options.db.question.findMany({
      where: { topicId: { in: activeBatchTopics }, isActive: true, validationStatus: 'validated' },
      select: { verdicts: { select: { id: true }, orderBy: { month: 'desc' }, take: 1 } },
    });
    const batchVerdictIds = batchQuestions.flatMap(({ verdicts }) => verdicts.map(({ id }) => id));
    const verdicts = await options.db.verdict.findMany({
      where: {
        OR: [
          { id: { in: batchVerdictIds } },
          ...(cursor?.reportingMonth ? [{
            questionId: { in: cursor.affectedQuestionIds ?? [] }, month: new Date(cursor.reportingMonth),
          }] : []),
        ],
        question: { isActive: true, topic: { moderationStatus: 'approved' } },
      },
      include: { question: { include: { topic: true } } },
    });
    const deferredIds: string[] = [];
    const exhaustedIds: string[] = [];
    const previousDeferrals = await options.db.pipelineStageRun.findMany({
      where: { stage: 'content_generation', pipelineRunId: { not: context.runId },
        heartbeatAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
      select: { cursor: true },
    });
    const attempts = new Map<string, number>();
    for (const row of previousDeferrals) {
      const cursor = row.cursor as { deferredIds?: string[] } | null;
      for (const id of cursor?.deferredIds ?? []) attempts.set(id, (attempts.get(id) ?? 0) + 1);
    }
    const approvedVerdicts = verdicts.filter(({ question }) => isEditoriallyEligible(question));
    for (const verdict of approvedVerdicts) {
      if ((attempts.get(verdict.id) ?? 0) >= 3) {
        exhaustedIds.push(verdict.id);
        continue;
      }
      const evidence = await options.db.articleStance.findMany({
        where: { questionId: verdict.questionId, articleAnalysisAttempt: { month: verdict.month } },
        include: { article: { include: { outlet: true } }, articleAnalysisAttempt: true },
        orderBy: [{ matchedAt: 'desc' }, { id: 'asc' }], take: 10,
      });
      if (!evidence.length) throw new Error('Missing evidence for verdict content');
      const provider = createProductionLlmProvider(options, context.runId, context.stage);
      const question = { id: verdict.questionId, text: verdict.question.questionText, topicName: verdict.question.topic.name };
      if (!verdict.question.contextBlurb?.trim()) {
        const { blurb } = await provider.generateQuestionContextBlurb({ question, articles: evidence.map(({ article }) => ({
          id: article.id, title: article.title, textContent: article.textContent,
        })) });
        if (!blurb.trim()) { deferredIds.push(verdict.id); await context.heartbeat(); continue; }
        await options.db.question.update({ where: { id: question.id }, data: { contextBlurb: blurb } });
      }
      if (!batchVerdictIds.includes(verdict.id) || !Array.isArray(verdict.overviewBullets) || !verdict.overviewBullets.length) {
        const { bullets } = await provider.generateOverviewBullets({
          question, verdict: { label: verdict.verdictLabel, confidence: verdict.confidence },
          stances: evidence.map(({ article, articleAnalysisAttempt }) => ({
            articleTitle: article.title, outletName: article.outlet.name,
            stance: articleAnalysisAttempt.stance, reasoning: articleAnalysisAttempt.reasoning ?? '',
          })),
        });
        if (!bullets.some((bullet) => bullet.trim())) { deferredIds.push(verdict.id); await context.heartbeat(); continue; }
        await options.db.verdict.update({ where: { id: verdict.id }, data: { overviewBullets: bullets } });
      }
      if (activeBatchTopics.includes(verdict.question.topicId) && !verdict.featuredPerspective) {
        const { quote } = await provider.generateFeaturedPerspective({
          question, verdict: { label: verdict.verdictLabel },
          articles: evidence.slice(0, 5).map(({ article, articleAnalysisAttempt }) => ({
            id: article.id, title: article.title, textContent: article.textContent, outletName: article.outlet.name,
            stance: articleAnalysisAttempt.stance, reasoning: articleAnalysisAttempt.reasoning ?? '',
            confidence: articleAnalysisAttempt.confidence,
          })),
        });
        const article = evidence.slice(0, 5).find(({ article }) => article.id === quote.articleId)?.article;
        const excerpt = quote.text.trim().replace(/\s+/g, ' ');
        if (article && excerpt.length >= 20 && article.textContent.replace(/\s+/g, ' ').includes(excerpt)) {
          await options.db.verdict.update({ where: { id: verdict.id }, data: { featuredPerspective: {
            text: excerpt, articleId: article.id, articleTitle: article.title,
            outletName: article.outlet.name, articleUrl: article.url,
          } } });
        }
      }
      if (activeBatchTopics.includes(verdict.question.topicId)) {
        const stored = await options.db.evidenceBullet.findMany({
          where: { verdictId: verdict.id, articleId: { not: null } }, select: { type: true },
        });
        const direction = (label: string) => ['ProbablyYes', 'YesItSeemsSo'].includes(label) ? 1
          : ['ProbablyNot', 'NoItDoesntSeemSo'].includes(label) ? -1 : 0;
        const verdictDirection = direction(verdict.verdictLabel);
        const groups = [
          { type: 'Why' as const, sources: evidence.filter(({ articleAnalysisAttempt }) =>
            !verdictDirection || direction(articleAnalysisAttempt.stance) === verdictDirection) },
          { type: 'Dissent' as const, sources: evidence.filter(({ articleAnalysisAttempt }) =>
            verdictDirection && direction(articleAnalysisAttempt.stance) === -verdictDirection) },
        ];
        for (const { type, sources } of groups) {
          if (!sources.length || stored.some((row) => row.type === type)) continue;
          const verified: { articleId: string; text: string }[] = [];
          const distinctOutlets = new Set<string>();
          for (const { article, articleAnalysisAttempt } of sources) {
            if (distinctOutlets.has(article.outletId)) continue;
            distinctOutlets.add(article.outletId);
            const { quotes } = await provider.extractQuotes({ article, question,
              stance: articleAnalysisAttempt.stance, maxQuotes: 1 });
            const excerpt = quotes[0]?.text.trim().replace(/\s+/g, ' ');
            if (excerpt && excerpt.length >= 20 && article.textContent.replace(/\s+/g, ' ').includes(excerpt)) {
              verified.push({ articleId: article.id, text: excerpt });
            }
            await context.heartbeat();
            if (distinctOutlets.size >= 3) break;
          }
          if (verified.length) await options.db.evidenceBullet.createMany({
            data: verified.map((quote, order) => ({ ...quote, verdictId: verdict.id, type, order })),
          });
        }
      }
      await context.heartbeat();
    }
    if (!deferredIds.length && !exhaustedIds.length && cursor?.selectedIds?.length) await options.db.topicArticle.updateMany({
      where: { articleId: { in: cursor.selectedIds }, editorialRunId: null,
        topic: { moderationStatus: 'approved', questions: { some: { isActive: true },
          none: { isActive: true, validationResults: { path: ['editorialApproved'], equals: false } } } } },
      data: { editorialRunId: context.runId },
    });
    if (exhaustedIds.length) console.warn('Verdict content retry limit reached', { count: exhaustedIds.length });
    return {
      kind: 'completed', cursor: { deferredIds },
      metrics: { processed: approvedVerdicts.length - deferredIds.length - exhaustedIds.length,
        deferred: deferredIds.length, retryLimitReached: exhaustedIds.length },
    };
  };

  return adapters;
}
