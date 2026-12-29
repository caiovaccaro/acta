import { weekKey } from '../../../core/src/operations/editorialWeek';
import type { Prisma, PrismaClient } from '@prisma/client';
import { searchLogDay, searchLogMonth, type TavilySearchResult } from '../../../core/src/tavily/client';
import type { NormalizedTrendSignal } from '../../../core/src/tavily/normalize';
import { remainingSearchBudget, TAVILY_QUERY_GROUPS } from '../../../core/src/tavily/queryGroups';
import { prisma } from '../index';

export async function countTavilySearches(
  now: Date,
  db: PrismaClient = prisma,
): Promise<{ usedThisWeek: number }> {
  const firstDay = weekKey(now).slice('weekly/'.length);
  const usedThisWeek = await db.tavilySearchLog.count({
    where: { day: { gte: firstDay, lte: searchLogDay(now) }, status: { notIn: ['weekly_cap', 'missing_key'] } },
  });
  return { usedThisWeek };
}

export async function reserveTavilySearch(
  input: { now: Date; queryGroup: string; query: string; pipelineRunId: string },
  db: PrismaClient,
): Promise<{ id: string; usedThisWeek: number } | null> {
  const day = searchLogDay(input.now);
  const weekStart = weekKey(input.now).slice('weekly/'.length);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        const usedThisWeek = await tx.tavilySearchLog.count({
          where: { day: { gte: weekStart, lte: day }, status: { notIn: ['weekly_cap', 'missing_key'] } },
        });
        if (!remainingSearchBudget({ usedThisWeek }).remaining) return null;
        const row = await tx.tavilySearchLog.create({
          data: { day, month: searchLogMonth(input.now), queryGroup: input.queryGroup,
            query: input.query, pipelineRunId: input.pipelineRunId, status: 'reserved' },
          select: { id: true },
        });
        // The provider call uses the count immediately before this reservation.
        return { id: row.id, usedThisWeek };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      const conflict = error && typeof error === 'object' && 'code' in error && error.code === 'P2034';
      if (!conflict || attempt === 4) throw error;
    }
  }
  return null;
}

export async function recordTavilySearchLog(
  input: {
    now: Date;
    queryGroup: string;
    query: string;
    status: string;
    resultCount: number;
    pipelineRunId?: string | null;
  },
  db: PrismaClient = prisma,
): Promise<void> {
  await db.tavilySearchLog.create({
    data: {
      day: searchLogDay(input.now),
      month: searchLogMonth(input.now),
      queryGroup: input.queryGroup,
      query: input.query,
      status: input.status,
      resultCount: input.resultCount,
      pipelineRunId: input.pipelineRunId ?? null,
    },
  });
}

export async function persistTrendSignals(
  input: {
    pipelineRunId?: string | null;
    signals: NormalizedTrendSignal[];
  },
  db: PrismaClient = prisma,
): Promise<number> {
  let stored = 0;
  for (const signal of input.signals) {
    try {
      await db.trendSignal.create({
        data: {
          query: signal.query,
          title: signal.title,
          url: signal.url,
          domain: signal.domain,
          publishedAt: signal.publishedAt,
          score: signal.score,
          pipelineRunId: input.pipelineRunId ?? null,
          rawResult: {
            title: signal.title,
            url: signal.url,
            domain: signal.domain,
            score: signal.score,
          } as Prisma.InputJsonValue,
        },
      });
      stored += 1;
    } catch {
      // Duplicate normalized URL is ignored so retries stay idempotent.
    }
  }
  return stored;
}

export async function tavilyBudgetRemaining(
  now: Date,
  db: PrismaClient = prisma,
) {
  const used = await countTavilySearches(now, db);
  return remainingSearchBudget(used);
}

export { TAVILY_QUERY_GROUPS };
export type { TavilySearchResult };
