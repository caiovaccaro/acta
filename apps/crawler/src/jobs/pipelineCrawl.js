import { CheerioCrawler, Configuration, RequestQueue } from 'crawlee';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    CrawlStatus,
    MAX_RETRY_ATTEMPTS,
    normalizeUrl,
    prisma,
    resetStuckInProgressRequests,
} from '@acta/db';
import { cheerioRouter } from '../crawlers/articleCrawler.js';
import { currentRssBatch, insertFreshCrawls, validCrawlUrl } from '../rss/currentRssUrls.js';

Configuration.getGlobalConfig().set('persistStorage', false);
Configuration.getGlobalConfig().set('storageClientOptions', {
    localDataDirectory: join(tmpdir(), `acta-pipeline-crawlee-${process.pid}`),
});

function rssFeedsForOutlet(outlet) {
    const raw = outlet.rssFeeds || [];
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw
        .map((feed) => {
            if (typeof feed === 'string') {
                return { name: null, url: feed };
            }
            if (feed && typeof feed === 'object') {
                return { name: feed.name || null, url: feed.url || feed.link || null };
            }
            return null;
        })
        .filter((feed) => Boolean(feed?.url));
}

async function openIsolatedQueue(prefix) {
    return RequestQueue.open(`${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
}

function outletConfigFromRecord(outlet) {
    return {
        name: outlet.name,
        ideology: outlet.ideology,
        rssFeeds: rssFeedsForOutlet(outlet),
        paywallType: 'None',
        requiresAuth: false,
        contentPolicy: 'full-text',
        rateLimit: { maxRPS: 5, jitterMs: 100 },
    };
}

export async function recoverStuckCrawlRequests(staleRequestThresholdMinutes = 60) {
    return resetStuckInProgressRequests(staleRequestThresholdMinutes);
}

export async function refreshDatabaseOutletFeeds() {
    await recoverStuckCrawlRequests();
    const successfulBatches = [];
    const outlets = await prisma.outlet.findMany({
        orderBy: { name: 'asc' },
    });
    let requestedFeeds = 0;
    const failedFeedLabels = [];

    for (const outlet of outlets) {
        const outletConfig = outletConfigFromRecord(outlet);
        const rssRequests = outletConfig.rssFeeds.map((feed) => ({
            url: feed.url,
            label: 'rss',
            userData: {
                pipelineRefresh: true,
                source: outlet.name,
                feedUrl: feed.url,
                feedName: feed.name,
                outletConfig,
            },
        }));
        if (rssRequests.length === 0) {
            continue;
        }
        requestedFeeds += rssRequests.length;
        const finishedFeeds = new Set();
        const rssCrawler = new CheerioCrawler({
            requestQueue: await openIsolatedQueue('rss'),
            requestHandler: async (context) => {
                const candidates = [];
                await currentRssBatch.run(candidates, () => cheerioRouter(context));
                successfulBatches.push(candidates);
                finishedFeeds.add(context.request.url);
            },
            maxRequestsPerCrawl: rssRequests.length,
            additionalMimeTypes: ['application/rss+xml', 'application/atom+xml'],
            maxConcurrency: 5,
            requestHandlerTimeoutSecs: 60,
        });
        try {
            await rssCrawler.run(rssRequests);
        } catch (error) {
            console.error('RSS refresh failed for one outlet');
        }
        for (const request of rssRequests) {
            if (!finishedFeeds.has(request.url)) failedFeedLabels.push(
                outlet.name + (request.userData.feedName ? ' · ' + request.userData.feedName : ''),
            );
        }
    }

    const feedsProcessed = successfulBatches.length;
    const feedsFailed = requestedFeeds - feedsProcessed;
    // Preserve successful outlets during a partial outage, but surface total failure.
    if (feedsFailed && !feedsProcessed) throw new Error(`RSS refresh failed for ${feedsFailed} feed(s)`);
    if (feedsFailed) console.warn(`RSS refresh completed with ${feedsFailed} failed feed(s) of ${requestedFeeds}`);
    const currentCrawlIds = await insertFreshCrawls(prisma, successfulBatches.flat(), normalizeUrl);
    return {
        outlets: outlets.length,
        feedsProcessed,
        feedsFailed,
        failedFeedLabels,
        discovered: currentCrawlIds.length,
        currentCrawlIds,
    };
}

export async function extractClaimedCrawlRequests(claimedIds, currentIds) {
    if (claimedIds.some((id) => !currentIds.has(id))) {
        throw new Error('Extraction claim outside current fetch');
    }
    if (claimedIds.length === 0) {
        return { extracted: 0, failed: 0, unfinished: 0 };
    }

    let summary;
    try {
        await fetchClaimedArticles(claimedIds);
    } finally {
        // Queue initialization and fetch failures must also release this batch.
        // Never rerun the network work when retrying database reconciliation.
        summary = await reconcileClaims(claimedIds);
    }
    return summary;
}

async function fetchClaimedArticles(claimedIds) {
    const claimed = await prisma.crawlRequest.findMany({
        where: { id: { in: claimedIds }, status: CrawlStatus.in_progress },
        include: { outlet: true },
    });
    if (claimed.length !== claimedIds.length || claimed.some(({ url }) => !validCrawlUrl(url))) {
        throw new Error('Invalid or inactive extraction claim');
    }
    const articleRequests = claimed.map((request) => ({
        url: request.url,
        label: 'article',
        userData: {
            crawlRequestId: request.id,
            outletId: request.outletId,
            source: request.outlet?.name || 'unknown',
            outletConfig: request.outlet
                ? outletConfigFromRecord(request.outlet)
                : null,
        },
    }));

    const articleCrawler = new CheerioCrawler({
        requestQueue: await openIsolatedQueue('articles'),
        requestHandler: cheerioRouter,
        maxRequestsPerCrawl: articleRequests.length,
        maxConcurrency: Math.min(articleRequests.length, 5),
        requestHandlerTimeoutSecs: 60,
    });

    await articleCrawler.run(articleRequests);
}

async function reconcileClaims(claimedIds) {
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            return await prisma.$transaction((tx) => releaseUnfinished(tx, claimedIds));
        } catch {
            if (attempt === 3) throw new Error('Extraction claim cleanup failed after three attempts');
            await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
        }
    }
}

async function releaseUnfinished(tx, claimedIds) {
    const unfinished = await tx.crawlRequest.findMany({
        where: {
            id: { in: claimedIds },
            status: CrawlStatus.in_progress,
        },
        select: { id: true, attempts: true },
    });
    const exhaustedIds = unfinished
        .filter((request) => request.attempts >= MAX_RETRY_ATTEMPTS)
        .map((request) => request.id);
    const retryIds = unfinished
        .filter((request) => request.attempts < MAX_RETRY_ATTEMPTS)
        .map((request) => request.id);
    if (exhaustedIds.length > 0) {
        await tx.crawlRequest.updateMany({
            where: { id: { in: exhaustedIds }, status: CrawlStatus.in_progress },
            data: {
                status: CrawlStatus.failed,
                errorMessage: `Extraction failed after ${MAX_RETRY_ATTEMPTS} attempts`,
            },
        });
    }
    if (retryIds.length > 0) {
        await tx.crawlRequest.updateMany({
            where: { id: { in: retryIds }, status: CrawlStatus.in_progress },
            data: { status: CrawlStatus.pending },
        });
    }

    return readClaimSummary(tx, claimedIds);
}

async function readClaimSummary(tx, claimedIds) {
    const grouped = await tx.crawlRequest.groupBy({
        by: ['status'],
        where: { id: { in: claimedIds } },
        _count: true,
    });
    return summarizeExtractionClaims(grouped, claimedIds.length);
}

export function summarizeExtractionClaims(grouped, expectedCount) {
    const countByStatus = Object.fromEntries(
        grouped.map(({ status, _count }) => [status, _count]),
    );
    const accounted = grouped.reduce((sum, row) => sum + row._count, 0);
    if (countByStatus[CrawlStatus.in_progress] || accounted !== expectedCount) {
        throw new Error('Could not reconcile all extraction claims');
    }
    return {
        extracted: countByStatus[CrawlStatus.done] ?? 0,
        failed: countByStatus[CrawlStatus.failed] ?? 0,
        unfinished: countByStatus[CrawlStatus.pending] ?? 0,
    };
}
