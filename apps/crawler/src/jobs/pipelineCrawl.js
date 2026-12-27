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
        const rssCrawler = new CheerioCrawler({
            requestQueue: await openIsolatedQueue('rss'),
            requestHandler: async (context) => {
                const candidates = [];
                await currentRssBatch.run(candidates, () => cheerioRouter(context));
                successfulBatches.push(candidates);
            },
            maxRequestsPerCrawl: rssRequests.length,
            additionalMimeTypes: ['application/rss+xml', 'application/atom+xml'],
            maxConcurrency: 5,
            requestHandlerTimeoutSecs: 60,
        });
        try {
            await rssCrawler.run(rssRequests);
        } catch (error) {
            console.error(`RSS refresh failed for ${outlet.name}:`, error.message);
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

    try {
        await articleCrawler.run(articleRequests);
    } catch (error) {
        console.error('Claimed article extraction completed partially:', error.message);
    }

    const unfinished = await prisma.crawlRequest.findMany({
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
        await prisma.crawlRequest.updateMany({
            where: { id: { in: exhaustedIds }, status: CrawlStatus.in_progress },
            data: {
                status: CrawlStatus.failed,
                errorMessage: `Extraction failed after ${MAX_RETRY_ATTEMPTS} attempts`,
            },
        });
    }
    if (retryIds.length > 0) {
        await prisma.crawlRequest.updateMany({
            where: { id: { in: retryIds }, status: CrawlStatus.in_progress },
            data: { status: CrawlStatus.pending },
        });
    }

    const grouped = await prisma.crawlRequest.groupBy({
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
