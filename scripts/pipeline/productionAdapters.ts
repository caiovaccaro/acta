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
import { MAX_RETRY_ATTEMPTS } from '../../modules/db/src/repositories/crawlRequestRepository';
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
  adapters.tavily_priority = createTavilyPriorityAdapter({ db: options.db });
  adapters.finalize = createShadowModerationAdapter({ db: options.db, env });

  adapters.rss_refresh = {
    stage: 'rss_refresh',
    async run(context): Promise<StageOutcome> {
      const helpers = await crawlHelpers();
      const result = await helpers.refreshDatabaseOutletFeeds();
      await context.heartbeat();
      return {
        kind: 'completed',
        metrics: {
          processed: result.discovered,
          discovered: result.discovered,
          feedsProcessed: result.feedsProcessed,
          feedsFailed: result.feedsFailed,
          outlets: result.outlets,
        },
        backlogRemaining: false,
      };
    },
  };

  adapters.article_extraction = {
    stage: 'article_extraction',
    async run(context): Promise<StageOutcome> {
      const helpers = await crawlHelpers();
      await helpers.recoverStuckCrawlRequests();
      const cap = context.limits.maxNewArticles;
      const claimBudget = Math.max(cap * MAX_RETRY_ATTEMPTS, cap);
      const attemptedIds = new Set<string>();
      const claimedIds: string[] = [];
      const allocatedItems: Awaited<ReturnType<typeof allocateKind>> = [];
      let stored = 0;
      let failed = 0;

      while (stored < cap && claimedIds.length < claimBudget) {
        const catalog = await loadPriorityCatalog(options.db);
        catalog.crawls = catalog.crawls.filter(
          (crawl) => crawl.attempts < MAX_RETRY_ATTEMPTS && !attemptedIds.has(crawl.id),
        );
        const remaining = Math.min(cap - stored, claimBudget - claimedIds.length);
        const allocated = allocateKind(
          crawlWorkItems(catalog, matchCatalog(catalog)),
          remaining,
          new Date(),
        );
        const batchIds = await claimAllocatedCrawls(allocated, options.db);
        if (batchIds.length === 0) {
          break;
        }
        for (const id of batchIds) {
          attemptedIds.add(id);
        }
        claimedIds.push(...batchIds);
        allocatedItems.push(...allocated);
        const extraction = await helpers.extractClaimedCrawlRequests(batchIds);
        stored += extraction.extracted;
        failed += extraction.failed;
        await context.heartbeat();
      }

      const metrics = poolMetrics(allocatedItems, claimedIds);
      const pending = await options.db.crawlRequest.count({
        where: { status: 'pending' },
      });
      return {
        kind: 'completed',
        metrics: {
          ...metrics,
          claimed: claimedIds.length,
          extracted: stored,
          stored,
          failed,
          processed: stored,
          backlogRemaining: pending > 0,
        },
        backlogRemaining: pending > 0,
      };
    },
  };

  adapters.topic_matching = {
    stage: 'topic_matching',
    async run(context): Promise<StageOutcome> {
      const articles = await options.db.article.findMany({
        where: { topicArticles: { none: {} } },
        orderBy: { extractedAt: 'desc' },
        take: Math.max(context.limits.maxNewArticles, 1),
      });
      const topics = await options.db.topic.findMany({
        where: { moderationStatus: 'approved' },
      });
      const result = await processArticlesForTopics(articles, topics);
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

  adapters.stance_classification = {
    stage: 'stance_classification',
    async run(context): Promise<StageOutcome> {
      const eligibleArticles = await options.db.article.findMany({
        where: {
          articleAnalysisAttempts: { none: {} },
          topicArticles: {
            some: {
              topic: {
                moderationStatus: 'approved',
                questions: { some: { isActive: true } },
              },
            },
          },
        },
        orderBy: { extractedAt: 'desc' },
        take: context.limits.maxAnalysisArticles,
      });
      const selectedIds = eligibleArticles.map((article) => article.id);
      const allocated = selectedIds.map((id) => ({
        id,
        kind: 'article' as const,
        pool: 'priority' as const,
        score: 0,
      }));
      const provider = selectedIds.length > 0
        ? createProductionLlmProvider(options, context.runId, context.stage)
        : options.llmProvider;
      let stored = 0;
      let skipped = 0;
      const affectedQuestionIds = new Set<string>();

      for (const articleId of selectedIds) {
        const article = await options.db.article.findUnique({
          where: { id: articleId },
          include: {
            topicArticles: { include: { topic: true } },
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
          include: { topic: true },
        });
        const matches = await matchArticleToQuestions(article, questions, {
          minConfidence: PRODUCTION_QUESTION_MATCH_MIN_CONFIDENCE,
        });
        const cappedQuestions = matches
          .slice(0, PRODUCTION_MAX_QUESTIONS_PER_ARTICLE)
          .map((match) => match.question);
        if (!provider || cappedQuestions.length === 0) {
          skipped += 1;
          continue;
        }
        const results = await classifyArticleStances(
          article,
          cappedQuestions,
          provider,
          { minConfidence: PRODUCTION_QUESTION_MATCH_MIN_CONFIDENCE },
        );
        if (results.length === 0) {
          skipped += 1;
        } else {
          stored += results.length;
          for (const result of results) {
            affectedQuestionIds.add(result.questionId);
          }
        }
        await context.heartbeat();
      }

      const metrics = poolMetrics(allocated, selectedIds);
      return {
        kind: 'completed',
        cursor: { affectedQuestionIds: [...affectedQuestionIds] },
        metrics: {
          ...metrics,
          attempted: selectedIds.length,
          stored,
          skipped,
          processed: stored,
          mutated: stored > 0,
          affectedQuestionIds: [...affectedQuestionIds],
          backlogRemaining: eligibleArticles.length === context.limits.maxAnalysisArticles,
        },
        backlogRemaining: eligibleArticles.length === context.limits.maxAnalysisArticles,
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
      const cursor = classification?.cursor as { affectedQuestionIds?: string[] } | null;
      const metrics = classification?.metrics as { affectedQuestionIds?: string[] } | null;
      const questionIds = cursor?.affectedQuestionIds
        ?? metrics?.affectedQuestionIds
        ?? [];
      const verdicts = questionIds.length > 0
        ? await calculateAndStoreVerdicts(questionIds)
        : [];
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

  return adapters;
}
